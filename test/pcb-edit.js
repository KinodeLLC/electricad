const assert = require('node:assert/strict');
const Edit = require('../renderer/pcb-edit.js');

const board = () => ({ board: { w: 30, h: 20 }, traces: [], vias: [], holes: [], texts: [], pours: [] });
const cases = [
  ['trace', 'traces', { net: 'GND', layer: 'F', w: 0.4, pts: [[5, 5], [10, 5]] }],
  ['via', 'vias', { net: 'GND', x: 5, y: 5, dia: 0.8, drill: 0.4 }],
  ['hole', 'holes', { x: 5, y: 5, d: 3.2 }],
  ['text', 'texts', { x: 5, y: 5, text: 'J1', layer: 'F', h: 1.5 }],
  ['pour', 'pours', { net: 'GND', layer: 'B', pts: [[5, 5], [10, 5], [10, 10]] }]
];
for (const [kind, key, item] of cases) {
  const L = board(); L[key].push(item);
  const clip = Edit.copy(L, { kind, i: 0 });
  assert.deepEqual(clip.data, item);
  const where = Edit.offset(L, clip, 0.5, 1);
  assert.deepEqual(where, [2, 2]);
  const sel = Edit.paste(L, clip, ...where);
  assert.deepEqual(sel, { kind, i: 1 });
  assert.equal(L[key].length, 2);
  assert.deepEqual(Edit.bounds(clip), kind === 'trace' ? { x1: 5, y1: 5, x2: 10, y2: 5 } :
    kind === 'pour' ? { x1: 5, y1: 5, x2: 10, y2: 10 } : { x1: 5, y1: 5, x2: 5, y2: 5 });
  if (item.pts) {
    assert.deepEqual(L[key][1].pts, item.pts.map(([x, y]) => [x + 2, y + 2]));
    L[key][1].pts[0][0] = 99;
    assert.equal(L[key][0].pts[0][0], 5, kind + ' original geometry remains separate');
  } else {
    assert.equal(L[key][1].x, 7);
    assert.equal(L[key][1].y, 7);
    L[key][1].x = 99;
    assert.equal(L[key][0].x, 5, kind + ' original position remains separate');
  }
}
const edge = board(); edge.vias.push({ x: 29, y: 19, dia: 0.8, drill: 0.4 });
assert.deepEqual(Edit.offset(edge, Edit.copy(edge, { kind: 'via', i: 0 }), 0.5, 1), [-2, -2]);
assert.equal(Edit.copy(edge, { kind: 'comp', ref: 'U1' }), null, 'schematic parts cannot be copied as board geometry');
assert.equal(Edit.paste(edge, { kind: 'via', data: { x: 2, y: 2 } }, NaN, 1), null);
for (const keepout of [
  { name: 'Connector clearance', rect: [5, 5, 10, 10], layers: ['F'] },
  { name: 'Notch', pts: [[5, 5], [10, 5], [9, 10]], clearance: 0.2 }
]) {
  const L = board(); L.keepouts = [keepout];
  const clip = Edit.copy(L, { kind: 'keepout', i: 0 });
  assert.deepEqual(Edit.bounds(clip), { x1: 5, y1: 5, x2: 10, y2: 10 });
  const offset = Edit.offset(L, clip, 0.5, 1);
  assert.deepEqual(offset, [2, 2]);
  assert.deepEqual(Edit.paste(L, clip, ...offset), { kind: 'keepout', i: 1 });
  assert.deepEqual(L.keepouts[1].rect || L.keepouts[1].pts,
    keepout.rect ? [7, 7, 12, 12] : [[7, 7], [12, 7], [11, 12]]);
  assert.deepEqual(L.keepouts[0], keepout, 'copying a keepout must not change the original');
}
console.log('PCB copy and duplicate geometry checks passed');
