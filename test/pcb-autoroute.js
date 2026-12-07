const assert = require('node:assert/strict');
const PCB = require('../renderer/pcb.js');

function fixture(obstacle, holes = []) {
  const comps = [
    { ref: 'J1', fp: 'H1', type: 'connector' },
    { ref: 'J2', fp: 'H1', type: 'connector' }
  ];
  const nets = [{ name: 'SIG', nodes: [{ ref: 'J1', pad: '1' }, { ref: 'J2', pad: '1' }] }];
  const place = { J1: { x: 4, y: 10, rot: 0, side: 'F' }, J2: { x: 16, y: 10, rot: 0, side: 'F' } };
  if (obstacle) {
    comps.push({ ref: 'J3', fp: 'H1', type: 'connector' });
    nets.push({ name: 'GND', nodes: [{ ref: 'J3', pad: '1' }] });
    place.J3 = { x: 10, y: 10, rot: 0, side: 'F' };
  }
  return { net: { comps, nets }, layout: {
    board: { w: 20, h: 20 }, place, traces: [], vias: [], holes, pours: [],
    stack: { count: 2, planes: {} }, rules: {}, defaults: { traceW: 0.4 }
  } };
}

{
  const { layout, net } = fixture(false);
  const before = JSON.stringify(layout);
  const result = PCB.autoRoute(layout, net, { width: 0.4 });
  assert.equal(result.unresolved, 0);
  assert.equal(result.traces.length, 1);
  assert.deepEqual(result.traces[0].pts, [[4, 10], [16, 10]]);
  assert.equal(JSON.stringify(layout), before, 'routing must not mutate the saved board');
  assert.equal(PCB.ratsnest({ ...layout, traces: result.traces }, net).length, 0);
}

{
  const { layout, net } = fixture(true);
  const result = PCB.autoRoute(layout, net, { width: 0.4 });
  assert.equal(result.unresolved, 0, 'a route should go around the other-net pad');
  assert.ok(result.traces[0].pts.length > 2);
  const routed = { ...layout, traces: result.traces };
  assert.equal(PCB.ratsnest(routed, net).length, 0);
  assert.equal(PCB.drc(routed, net).filter((x) => x.severity === 'error').length, 0);
}

{
  const holes = Array.from({ length: 10 }, (_, i) => ({ x: 10, y: 1 + i * 2, d: 2.1 }));
  const { layout, net } = fixture(false, holes);
  const result = PCB.autoRoute(layout, net, { width: 0.4 });
  assert.equal(result.traces.length, 0, 'a solid hole barrier must stay unrouted');
  assert.equal(result.unresolved, 1);
}

{
  const { layout, net } = fixture(false);
  layout.board.shape = 'custom';
  layout.board.points = [[0, 0], [20, 0], [20, 20], [12, 20], [12, 8], [8, 8], [8, 20], [0, 20]];
  const result = PCB.autoRoute(layout, net, { width: 0.4 });
  assert.equal(result.unresolved, 0, 'route should go around the cut-out');
  assert.ok(result.traces[0].pts.some((p) => p[1] < 8));
  assert.equal(PCB.drc({ ...layout, traces: result.traces }, net).filter((x) => x.severity === 'error').length, 0);
}

console.log('PCB auto-route checks passed');
