// The 3D design model: sizes and sums, changes, checks, cases, text for the copilot.
const assert = require('assert');
const M = require('../renderer/cad/model'), C = require('../renderer/cad/board');
const doc = () => M.applyChange(M.empty('Test'), {
  params: { wall: { value: 2, label: 'Wall' }, len: { value: 'wall*10+5' } },
  parts: [{ id: 'a', name: 'Plate', steps: [{ id: 's1', op: 'box', size: ['len', 20, 'wall'] }] }]
}).doc;

// sizes
assert.equal(M.calc('2+3*4', {}), 14);
assert.equal(M.calc('max(corner-wall, 0.3)', { corner: 4, wall: 2.4 }).toFixed(2), '1.60');
assert.throws(() => M.calc('constructor', {}));
assert.throws(() => M.calc('alert(1)', {}));
assert.equal(M.paramValues(doc().params).len, 25);
assert.throws(() => M.paramValues({ a: { value: 'b' }, b: { value: 'a' } }));

// a change never touches the design it was given, and says what is wrong
const before = doc(), text = JSON.stringify(before);
const good = M.applyChange(before, { addSteps: [{ part: 'a', steps: [{ op: 'hole', screw: 'M3', at: [0, 0, 'wall'] }] }] });
assert.deepEqual(good.errors, []);
assert.equal(good.doc.parts[0].steps.length, 2);
assert.equal(JSON.stringify(before), text);
assert.ok(M.applyChange(before, { addSteps: [{ part: 'nope', steps: [] }] }).errors.length);
assert.ok(M.applyChange(before, 'text').errors.length);
const locked = M.clone(before); locked.parts[0].locked = true;
assert.match(M.applyChange(locked, { parts: [{ id: 'a', steps: [] }] }).errors[0], /locked/);
assert.ok(M.applyChange(before, { parts: [{ id: 'b', name: 'B', steps: [{ op: 'explode' }] }] }).errors.length, 'unknown steps are refused');

// what the copilot reads
const ctx = M.contextText(before, { measures: { a: { volume: 1000, area: 600, bounds: { min: [0, 0, 0], max: [25, 20, 2] }, solids: 1 } }, selection: '', problems: [], stress: '' });
assert.match(ctx, /25 × 20 × 2/);
assert.match(ctx, /wall/);
assert.match(M.INSTRUCTIONS, /electricad-3d/);

// cases use the maker's holes and sockets, and follow the lid that was asked for
const w = {}, vm = require('vm'), fs = require('fs'), path = require('path'), box = vm.createContext({ window: w, document: {}, console });
for (const f of ['boards.js', 'boardparts.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../renderer', f), 'utf8'), box);
const uno = C.fromDef(w.ELECTRICAD_BOARDS.uno, w.ELECTRICAD_BOARD_PARTS['uno/r3'], {});
assert.deepEqual([uno.w, uno.h, uno.holes.length], [68.58, 53.34, 4]);
assert.deepEqual(C.openings(uno).map((o) => o.part.plug).sort(), ['jack', 'usb-b']);
for (const lid of ['snap', 'screw', 'slide', 'friction']) {
  const r = M.applyChange(M.empty(), C.caseFor(uno, { lid }));
  assert.deepEqual(r.errors, [], lid);
  assert.ok(r.doc.parts.length >= 2, lid);
}
const esp = C.extraBoards().esp32devkitc, espCase = M.applyChange(M.empty(), C.caseFor(esp, {}));
assert.deepEqual(espCase.errors, []);
assert.deepEqual(C.openings(esp).map((o) => [o.part.plug, o.side]), [['usb-micro', 'left']]);
for (const id of ['esp32', 'nodemcu']) assert.ok(!w.ELECTRICAD_BOARDS[id] || !C.fromDef(w.ELECTRICAD_BOARDS[id], null, {}), 'no case is offered for a board without sourced sizes: ' + id);
for (const [id, t] of Object.entries(C.TEMPLATES)) assert.deepEqual(M.applyChange(M.empty(), t.make()).errors, [], id);
console.log('3D design model checks passed');
