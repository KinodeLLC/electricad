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

const stubBoard = base([
  trace('BRANCH', 10, 5, 15), trace('BRANCH', 10, 15, 25),
  { net: 'BRANCH', layer: 'F', w: 0.2, pts: [[15, 10], [15, 14]] }
], [via('BRANCH', 5, 10), via('BRANCH', 25, 10)]);
stubBoard.rules.maxStubLength = 3;
const branchNet = { comps: [], nets: [{ name: 'BRANCH', nodes: [] }] };
assert.ok(PCB.drc(stubBoard, branchNet).some((issue) => /routed stub 4.00 mm exceeds 3 mm/.test(issue.message)));
stubBoard.rules.maxStubLength = 5;
assert.ok(!PCB.drc(stubBoard, branchNet).some((issue) => /routed stub/.test(issue.message)));

const neckBoard = base([{ net: 'NARROW', layer: 'F', w: 0.25, pts: [[5, 10], [8, 10]] }]);
neckBoard.constraintSets = { NECK: { minTrace: 0.4, neckWidth: 0.25, maxNeckLength: 4 } };
neckBoard.netConstraintSets = { NARROW: 'NECK' };
const neckNet = { comps: [], nets: [{ name: 'NARROW', nodes: [] }] };
assert.ok(!PCB.drc(neckBoard, neckNet).some((issue) => /thinner than/.test(issue.message)));
neckBoard.traces[0].pts[1] = [10, 10];
assert.ok(PCB.drc(neckBoard, neckNet).some((issue) => /thinner than 0.4 mm/.test(issue.message)));

const pairBoard = base([trace('DATA_P', 10, 5, 15), trace('DATA_N', 11, 5, 15)]);
pairBoard.rules.diffPairGap = 0.9;
pairBoard.rules.maxDiffPairLength = 9;
const pairNet = { comps: [], nets: [{ name: 'DATA_P', nodes: [] }, { name: 'DATA_N', nodes: [] }] };
const pairIssues = PCB.drc(pairBoard, pairNet).map((issue) => issue.message);
assert.ok(pairIssues.some((message) => /DATA: differential-pair gap 0.80 mm is below 0.9 mm/.test(message)));
assert.ok(pairIssues.some((message) => /DATA_P: differential-pair routed length 10.00 mm exceeds 9 mm/.test(message)));
pairBoard.rules.diffPairGap = 0.7;
pairBoard.rules.maxDiffPairLength = 11;
assert.ok(!PCB.drc(pairBoard, pairNet).some((issue) => /differential-pair (gap|routed length)/.test(issue.message)));
pairBoard.rules.maxUncoupledLength = 2;
pairBoard.traces[1].pts = [[5, 13], [15, 13]];
assert.ok(PCB.drc(pairBoard, pairNet).some((issue) => /uncoupled differential-pair length 10.00 mm exceeds 2 mm/.test(issue.message)));
const asymmetricPair = base([trace('DATA_P', 10, 5, 15), trace('DATA_N', 11, 5, 15)]);
asymmetricPair.rules.diffPairGap = 0.7;
asymmetricPair.netRules = { DATA_N: { diffPairGap: 0.9 } };
assert.ok(PCB.drc(asymmetricPair, pairNet).some((issue) =>
  /differential-pair gap 0.80 mm is below 0.9 mm/.test(issue.message)),
  'the stricter minimum gap on either pair member must apply');
const uncoupledWithoutGap = base([trace('DATA_P', 10, 5, 15), { net: 'DATA_N', layer: 'F', w: 0.2, pts: [[5, 15], [5, 25]] }]);
uncoupledWithoutGap.rules.maxUncoupledLength = 2;
assert.ok(PCB.drc(uncoupledWithoutGap, pairNet).some((issue) =>
  /uncoupled differential-pair length 10.00 mm exceeds 2 mm/.test(issue.message)),
  'uncoupled length applies without a gap rule');
uncoupledWithoutGap.traces[1].pts = [[5, 11.8], [15, 11.8]];
assert.ok(!PCB.drc(uncoupledWithoutGap, pairNet).some((issue) =>
  /uncoupled differential-pair length/.test(issue.message)),
  'parallel routes remain coupled at a modest gap above the board minimum');
uncoupledWithoutGap.traces[1].pts = [[14, 11.8], [24, 11.8]];
assert.ok(PCB.drc(uncoupledWithoutGap, pairNet).some((issue) =>
  /uncoupled differential-pair length 9.00 mm exceeds 2 mm/.test(issue.message)),
  'a short parallel overlap cannot hide the rest of a long uncoupled segment');

const toggled = { ...assignedLimits, rules: { ...assignedLimits.rules, checks: { electrical: false } },
  constraintSets: {}, netConstraintSets: {} };
assert.ok(!PCB.drc(toggled, assignedLimitNet).some((issue) => /total routed trace length|vias exceed/.test(issue.message)));
const scoped = base([{ net: 'A', layer: 'In1', w: 0.1, pts: [[5, 10], [15, 10]] }]);
scoped.stack = { count: 4, planes: {} };
scoped.rules = { ...scoped.rules, layerScope: { physical: 'external' } };
assert.ok(!issues(scoped).some((message) => /thinner than/.test(message)), 'external-only width check skips inner copper');
scoped.rules.layerScope.physical = 'internal';
assert.ok(issues(scoped).some((message) => /thinner than/.test(message)), 'internal width check covers inner copper');
scoped.rules.checks = { physical: false };
assert.ok(!issues(scoped).some((message) => /thinner than/.test(message)), 'physical check switch suppresses width DRC');
const spacingToggle = base([trace('A', 10), trace('B', 10.3)]);
spacingToggle.rules.checks = { spacing: false };
assert.ok(!issues(spacingToggle).some((message) => /Clearance/.test(message)), 'spacing switch suppresses clearance DRC');
spacingToggle.traces[1].pts = [[5, 10], [25, 10]];
assert.ok(issues(spacingToggle).some((message) => /Short:/.test(message)), 'a disabled spacing check never hides a short');
const sameToggle = base([trace('A', 10), trace('A', 10.3)]);
sameToggle.rules.sameNetSpacing = { lineLine: 0.4 };
sameToggle.rules.checks = { sameNet: false };
assert.ok(!issues(sameToggle).some((message) => /Same-net spacing/.test(message)));
assert.equal(PCB.constraintsForNet({ ...base(), constraintSets: { X: { checks: { physical: false }, layerScope: { spacing: 'internal' } } },
  netConstraintSets: { A: 'X' } }, 'A').checks.physical, false);
console.log('PCB net constraint checks passed');
