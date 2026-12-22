// Real solids: cases that fit, tricky steps, files out and back in.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const R = path.join(__dirname, '../renderer');
const M = require('../renderer/cad/model'), B = require('../renderer/cad/build'), C = require('../renderer/cad/board'), X = require('../renderer/cad/mesh'), E = require('../renderer/cad/export'), P = require('../renderer/pcb');
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, expected ${b}`);
(async () => {
  const K = await import('../renderer/cad/kernel-occ.js');
  await K.init();
  const b = B.create(K, M, { textStrokes: P.textStrokes });
  const make = (change) => { const r = M.applyChange(M.empty('Test'), change); assert.deepEqual(r.errors, []); return r.doc; };
  const one = (steps) => b.placed(make({ parts: [{ id: 'p', name: 'P', steps }] }), 'p');

  near(K.volume(one([{ op: 'box', size: [10, 20, 5] }])), 1000, 1e-6, 'box');
  near(K.volume(one([{ op: 'cylinder', d: 10, h: 10 }])), Math.PI * 250, 1e-3, 'cylinder');
  near(K.volume(one([{ op: 'box', size: [20, 20, 5] }, { op: 'cylinder', d: 10, h: 7, at: [0, 0, -1], mode: 'cut' }])), 2000 - Math.PI * 125, 1e-3, 'hole');
  near(K.volume(one([{ op: 'box', size: [20, 20, 20] }, { op: 'shell', wall: 2, open: ['top'] }])), 8000 - 16 * 16 * 18, 1e-3, 'hollow box');
  // hollowing still works when the roundings are smaller than the wall
  const rounded = one([{ op: 'box', size: [60, 40, 20] }, { op: 'hole', screw: 'M5', at: [0, 0, 20] }, { op: 'fillet', r: 1, edges: 'all' }, { op: 'shell', wall: 2, open: ['top'] }]);
  assert.equal(K.solidCount(rounded), 1);
  assert.ok(K.volume(rounded) < 14000);
  assert.throws(() => one([{ op: 'box', size: [10, 10, 10] }, { op: 'fillet', r: 30, edges: 'all' }]), /does not fit/);

  const w = {}, box = vm.createContext({ window: w, document: {}, console });
  for (const f of ['boards.js', 'boardparts.js']) vm.runInContext(fs.readFileSync(path.join(R, f), 'utf8'), box);
  const uno = C.fromDef(w.ELECTRICAD_BOARDS.uno, w.ELECTRICAD_BOARD_PARTS['uno/r3'], {});
  const cases = ['snap', 'screw', 'slide', 'friction'];
  for (const lid of cases) {
    const doc = make(C.caseFor(uno, { lid })), shapes = doc.parts.map((p) => b.placed(doc, p.id)), z = doc.params.floor_t.value + doc.params.standoff.value;
    shapes.forEach((s, i) => { assert.equal(K.solidCount(s), 1, `${lid}: ${doc.parts[i].name} is one piece`); assert.ok(E.watertight(K.mesh(s)), `${lid}: ${doc.parts[i].name} is closed`); });
    for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) assert.ok(K.volume(K.common(shapes[i], shapes[j])) < 0.01, `${lid}: parts do not overlap`);
    const inside = [K.translate(K.box(uno.w, uno.h, uno.t), [uno.w / 2, uno.h / 2, z]), ...uno.parts.filter((p) => p.side !== 'bottom').map((p) => K.translate(K.box(p.box[2] - p.box[0], p.box[3] - p.box[1], p.h), [(p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2, z + uno.t]))];
    for (const s of shapes) for (const i of inside) assert.ok(K.volume(K.common(s, i)) < 0.01, `${lid}: the board fits`);
  }

  // the ESP32 board: real outline, module past the end, pins down both sides, socket on the end wall
  const esp = C.extraBoards().esp32devkitc;
  for (const lid of cases) {
    const doc = make(C.caseFor(esp, { lid })), shapes = doc.parts.map((p) => b.placed(doc, p.id)), z = doc.params.floor_t.value + doc.params.standoff.value;
    const block = (x1, y1, x2, y2, h, at) => K.translate(K.box(x2 - x1, y2 - y1, h), [(x1 + x2) / 2, (y1 + y2) / 2, at]);
    const board = block(0, 0, 48.26, 27.94, esp.t, z), inside = [board, ...esp.parts.filter((p) => p.side !== 'bottom').map((p) => block(...p.box, p.h, z + esp.t)), ...[1.295, 26.695].map((y) => block(0.4, y - 1, 47.9, y + 1, 8.5, z - 8.5))];
    shapes.forEach((s, i) => { assert.equal(K.solidCount(s), 1, `esp32 ${lid}: ${doc.parts[i].name} is one piece`); for (const [k, t] of inside.entries()) assert.ok(K.volume(K.common(s, t)) < 0.01, `esp32 ${lid}: ${doc.parts[i].name} clears item ${k}`); });
    assert.ok(K.volume(K.common(shapes[0], K.translate(board, [0, 0, -0.5]))) > 5, 'the ledges carry the board');
    assert.ok(K.volume(K.common(shapes[0], K.translate(board, [0.6, 0, 0]))) > 1, 'the end stop holds it');
  }

  // files: the same solid comes back from STEP and STL
  const s = one([{ op: 'box', size: [30, 20, 10] }, { op: 'hole', screw: 'M3', at: [0, 0, 10] }]), v = K.volume(s), m = K.mesh(s);
  near(K.volume(await K.readStep(new TextEncoder().encode(await K.writeStep([{ shape: s, name: 'P', color: '#3aa0c8' }])))), v, 0.01, 'STEP round trip');
  near(X.volume(m), v, v * 0.002, 'mesh volume');
  const two = await K.readStl(new Uint8Array(E.stl([m, K.mesh(K.translate(s, [50, 0, 0]))])));
  assert.equal(K.solidCount(two), 2);
  near(K.volume(two), 2 * X.volume(m), 0.5, 'STL round trip');
  const room = await K.readStl(new Uint8Array(E.stl([K.mesh(K.cut(K.box(20, 20, 20), K.translate(K.box(10, 10, 10), [0, 0, 5])))])));
  near(K.volume(room), 7000, 0.01, 'STL with a closed room inside');
  await assert.rejects(K.readStl(new Uint8Array(100)));
  console.log('3D solids checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
