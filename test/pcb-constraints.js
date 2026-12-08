'use strict';
const assert = require('node:assert/strict');
const PCB = require('../renderer/pcb');

const board = { w: 50, h: 40 };
const layout = {
  board, place: {}, stack: { count: 2, planes: {} }, rules: { clearance: 0.2, minTrace: 0.2 },
  netRules: { SIG: { clearance: 0.6, minTrace: 0.4, maxLength: 15, maxVias: 0 } },
  traces: [
    { net: 'SIG', layer: 'F', w: 0.25, pts: [[10, 10], [30, 10]] },
    { net: 'GND', layer: 'F', w: 0.4, pts: [[10, 10.8], [30, 10.8]] }
  ],
  vias: [{ net: 'SIG', x: 30, y: 10, dia: 0.8, drill: 0.4 }], holes: [], pours: []
};
const net = { comps: [], nets: [{ name: 'SIG', nodes: [] }, { name: 'GND', nodes: [] }] };
const custom = PCB.constraintsForNet(layout, 'SIG');
assert.equal(custom.minTrace, 0.4);
assert.equal(custom.clearance, 0.6);
assert.equal(PCB.constraintsForNet(layout, 'GND').clearance, 0.2);
assert.equal(PCB.constraintsForNet(layout, 'SIG', { minTrace: 0.5 }).minTrace, 0.5);
const messages = PCB.drc(layout, net).map((issue) => issue.message);
assert.ok(messages.some((m) => /needs 0.6 mm/.test(m)), 'the stricter net clearance must be enforced');
assert.ok(messages.some((m) => /thinner than 0.4 mm for SIG/.test(m)));
assert.ok(messages.some((m) => /total routed trace length 20.00 mm exceeds 15 mm/.test(m)));
assert.ok(messages.some((m) => /1 vias exceed the limit of 0/.test(m)));
const lengthRules = { ...layout, rules: { ...layout.rules, minLength: 25, maxVias: 0 }, netRules: {} };
assert.equal(PCB.constraintsForNet(lengthRules, 'SIG').minLength, 25);
assert.ok(PCB.drc(lengthRules, net).some((issue) => /SIG: total routed trace length 20.00 mm is below 25 mm/.test(issue.message)));
assert.ok(PCB.drc(lengthRules, net).some((issue) => /SIG: 1 vias exceed the limit of 0/.test(issue.message)));
lengthRules.netRules = { SIG: { minLength: 10, maxVias: 2 } };
assert.ok(!PCB.drc(lengthRules, net).some((issue) => /SIG: total routed trace length.*below|SIG: 1 vias exceed/.test(issue.message)));
const unused = { ...lengthRules, traces: [], vias: [] };
assert.ok(!PCB.drc(unused, { comps: [], nets: [{ name: 'UNUSED', nodes: [] }] })
  .some((issue) => /UNUSED: total routed trace length.*below/.test(issue.message)));

const routeLayout = { ...layout, board: { w: 20, h: 20 },
  place: { J1: { x: 4, y: 10, rot: 0, side: 'F' }, J2: { x: 16, y: 10, rot: 0, side: 'F' } },
  traces: [], vias: [], netRules: { SIG: { minTrace: 0.7 } } };
const routeNet = { comps: [{ ref: 'J1', fp: 'H1', type: 'connector' }, { ref: 'J2', fp: 'H1', type: 'connector' }],
  nets: [{ name: 'SIG', nodes: [{ ref: 'J1', pad: '1' }, { ref: 'J2', pad: '1' }] }] };
const route = PCB.autoRoute(routeLayout, routeNet, { width: 0.25 });
assert.equal(route.traces.length, 1);
assert.equal(route.traces[0].w, 0.7);

const base = (traces = [], vias = [], pours = []) => ({
  board: { w: 40, h: 30 }, place: {}, stack: { count: 2, planes: {} },
  rules: { clearance: 0.2, minTrace: 0.2 }, netRules: {},
  traces, vias, holes: [], pours
});
const blankNet = { comps: [], nets: [] };
const trace = (name, y, x1 = 5, x2 = 25) => ({ net: name, layer: 'F', w: 0.2, pts: [[x1, y], [x2, y]] });
const via = (name, x, y) => ({ net: name, x, y, dia: 0.8, drill: 0.4 });
const pour = (name, x1, x2) => ({ net: name, layer: 'F', pts: [[x1, 5], [x2, 5], [x2, 20], [x1, 20]] });
const issues = (L) => PCB.drc(L, blankNet).map((issue) => issue.message);
const setBoard = base([trace('A', 10), trace('B', 10.7)]);
setBoard.constraintSets = { FAST: { minTrace: 0.55, spacing: { lineLine: 0.7 }, maxVias: 0 } };
setBoard.netConstraintSets = { A: 'FAST' };
assert.equal(PCB.constraintsForNet(setBoard, 'A').minTrace, 0.55);
assert.equal(PCB.constraintsForNet(setBoard, 'B').minTrace, 0.2);
assert.ok(issues(setBoard).some((message) => /needs 0.7 mm/.test(message)), 'assigned set changes DRC spacing');
setBoard.netConstraintSets = {};
assert.ok(!issues(setBoard).some((message) => /needs 0.7 mm/.test(message)), 'unassigned set has no effect');
setBoard.netConstraintSets = { A: 'FAST' };
setBoard.netRules = { A: { minTrace: 0.65 } };
assert.equal(PCB.constraintsForNet(setBoard, 'A').minTrace, 0.65, 'net override wins over its assigned set');
setBoard.netRules = { A: { minTrace: 0.1 } };
assert.equal(PCB.constraintsForNet(setBoard, 'A').minTrace, 0.55, 'net override cannot weaken set width');
const sameSet = base([trace('A', 10), trace('A', 10.7)]);
sameSet.constraintSets = { FAST: { sameNetSpacing: { lineLine: 0.7 } } };
sameSet.netConstraintSets = { A: 'FAST' };
assert.ok(issues(sameSet).some((message) => /Same-net spacing.*needs 0.7 mm/.test(message)));
const assignedRoute = { ...routeLayout, constraintSets: { FAST: { minTrace: 0.9 } }, netConstraintSets: { SIG: 'FAST' }, netRules: {} };
assert.equal(PCB.autoRoute(assignedRoute, routeNet, { width: 0.25 }).traces[0].w, 0.9);
const assignedLimits = { ...base([trace('A', 10)], [via('A', 25, 10)]),
  constraintSets: { FAST: { maxLength: 10, maxVias: 0 } }, netConstraintSets: { A: 'FAST' } };
const assignedLimitNet = { comps: [], nets: [{ name: 'A', nodes: [] }] };
assert.ok(PCB.drc(assignedLimits, assignedLimitNet).some((issue) => /total routed trace length.*exceeds 10 mm/.test(issue.message)));
assert.ok(PCB.drc(assignedLimits, assignedLimitNet).some((issue) => /1 vias exceed the limit of 0/.test(issue.message)));
const expectSpacing = (L, key, same = false) => {
  const group = same ? 'sameNetSpacing' : 'spacing';
  const before = issues(L).filter((m) => /spacing|Clearance/.test(m));
  L.rules[group] = { [key]: 0.6 };
  const after = issues(L).filter((m) => /spacing|Clearance/.test(m));
  assert.equal(before.length, 0, `${key} fixture must satisfy default clearance`);
  assert.ok(after.length > 0, `${group}.${key} must affect DRC`);
};
expectSpacing(base([trace('A', 10), trace('B', 10.6)]), 'lineLine');
expectSpacing(base([trace('A', 10)], [via('B', 15, 11)]), 'padLine');
expectSpacing(base([], [via('A', 10, 10), via('B', 11.3, 10)]), 'padPad');
expectSpacing(base([trace('A', 10), trace('A', 10.6)]), 'lineLine', true);
expectSpacing(base([trace('A', 10)], [via('A', 15, 11)]), 'padLine', true);
expectSpacing(base([], [via('A', 10, 10), via('A', 11.3, 10)]), 'padPad', true);

const zoneLayout = base([], [], [pour('A', 5, 15), pour('B', 15.5, 25)]);
const zoneBefore = issues(zoneLayout).filter((m) => /copper areas overlap/.test(m));
zoneLayout.rules.spacing = { shapeShape: 0.6 };
const zoneAfter = issues(zoneLayout).filter((m) => /copper areas overlap/.test(m));
assert.equal(zoneBefore.length, 0, 'shape fixture must satisfy default spacing');
assert.ok(zoneAfter.length > 0, 'spacing.shapeShape must affect DRC');

for (const [key, item] of [
  ['lineShape', base([trace('B', 10)])],
  ['padShape', base([], [via('B', 15, 10)])]
]) {
  item.pours = [pour('A', 5, 25)];
  const defaultZone = PCB.analyze(item, blankNet, item.rules).zones[0];
  const defaultClear = defaultZone.ops.clear[0];
  item.rules.spacing = { [key]: 0.6 };
  const customZone = PCB.analyze(item, blankNet, item.rules).zones[0];
  const customClear = customZone.ops.clear[0];
  assert.ok(customClear.r > defaultClear.r, `spacing.${key} must increase the actual pour clearance`);
  const filled = (zone) => zone.fill.grid.reduce((sum, cell) => sum + cell, 0);
  assert.ok(filled(customZone) < filled(defaultZone), `spacing.${key} must reduce the copper fill around the obstacle`);
}
const setZone = base([trace('B', 10)], [], [pour('A', 5, 25)]);
const plainClear = PCB.analyze(setZone, blankNet).zones[0].ops.clear[0].r;
setZone.constraintSets = { WIDE: { spacing: { lineShape: 0.8 } } };
setZone.netConstraintSets = { B: 'WIDE' };
const assignedClear = PCB.analyze(setZone, blankNet).zones[0].ops.clear[0].r;
assert.ok(assignedClear > plainClear, 'assigned set changes actual copper pour clearance');
const escapedPour = base([], [], [{ net: 'A', layer: 'F', pts: [[-1, 4], [10, 4], [10, 12], [-1, 12]] }]);
assert.ok(issues(escapedPour).some((message) => /Pour 1 extends outside the board outline/.test(message)));
const curvedBoard = { ...base([], [], [{ net: 'A', layer: 'F', pts: [[1, 1], [15, 1], [15, 12], [1, 12]] }]),
  board: { w: 40, h: 30, shape: 'circle' } };
assert.ok(issues(curvedBoard).some((message) => /Pour 1 extends outside the board outline/.test(message)));
console.log('PCB net constraint checks passed');
