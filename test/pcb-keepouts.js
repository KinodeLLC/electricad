'use strict';
const assert = require('node:assert/strict');
const PCB = require('../renderer/pcb');

const emptyNet = { comps: [], nets: [] };
const base = () => ({ board: { w: 20, h: 20 }, place: {}, stack: { count: 2, planes: {} },
  rules: { clearance: 0.2, minTrace: 0.2 }, netRules: {}, traces: [], vias: [], holes: [], pours: [], keepouts: [] });
const box = { rect: [8, 8, 12, 12], layers: ['F'], name: 'Connector gap' };
const line = { net: 'SIG', layer: 'F', w: 0.3, pts: [[4, 10], [16, 10]] };
const messages = (layout, net = emptyNet) => PCB.drc(layout, net).map((issue) => issue.message);

const traceLayout = base();
traceLayout.traces.push(line);
assert.ok(!messages(traceLayout).some((m) => m.includes('Keepout')), 'old layouts have no keepout errors');
traceLayout.keepouts.push(box);
assert.ok(messages(traceLayout).some((m) => /Connector gap overlaps trace/.test(m)));
traceLayout.traces[0] = { ...line, layer: 'B' };
assert.ok(!messages(traceLayout).some((m) => /Connector gap overlaps/.test(m)), 'layer scope must be respected');

const viaLayout = base();
viaLayout.vias.push({ net: 'SIG', x: 10, y: 10, dia: 0.8, drill: 0.4 });
viaLayout.keepouts.push(box);
assert.ok(messages(viaLayout).some((m) => /Connector gap overlaps via/.test(m)), 'a via reaches both copper faces');

const padLayout = base();
padLayout.place.J1 = { x: 10, y: 10, rot: 0, side: 'F' };
padLayout.keepouts.push(box);
const padNet = { comps: [{ ref: 'J1', fp: 'H1', type: 'connector' }],
  nets: [{ name: 'SIG', nodes: [{ ref: 'J1', pad: '1' }] }] };
assert.ok(messages(padLayout, padNet).some((m) => /Connector gap overlaps J1 pad 1/.test(m)));

const polygonLayout = base();
polygonLayout.keepouts.push({ pts: [[8, 8], [12, 8], [10, 13]], layers: ['F'], name: 'Sensor cavity' });
polygonLayout.traces.push({ ...line, pts: [[9, 10], [11, 10]] });
assert.ok(messages(polygonLayout).some((m) => /Sensor cavity overlaps trace/.test(m)), 'drawn polygons must block copper');

const zoneLayout = base();
zoneLayout.pours.push({ net: 'GND', layer: 'F', pts: [[3, 3], [17, 3], [17, 17], [3, 17]] });
zoneLayout.keepouts.push({ ...box, layers: ['F', 'B'], clearance: 0.4 });
const zoneNet = { comps: [], nets: [{ name: 'GND', nodes: [] }] };
const before = PCB.analyze({ ...zoneLayout, keepouts: [] }, zoneNet, zoneLayout.rules).zones[0].fill;
const after = PCB.analyze(zoneLayout, zoneNet, zoneLayout.rules).zones[0].fill;
const cell = (fill, x, y) => fill.grid[Math.floor(y / fill.res) * fill.nx + Math.floor(x / fill.res)];
assert.equal(cell(before, 10, 10), 1);
assert.equal(cell(after, 10, 10), 0, 'the manufacturing fill must omit keepout copper');
assert.equal(cell(after, 6, 10), 1, 'the pour outside the keepout must remain');
assert.ok(messages(zoneLayout, zoneNet).some((m) => /Connector gap clips the pour/.test(m)));
const fab = PCB.fabFiles(zoneLayout, zoneNet);
const frontCopper = PCB.parseGerber(fab['board-F_Cu.gtl']).prims;
const backCopper = PCB.parseGerber(fab['board-B_Cu.gbl']).prims;
assert.ok(frontCopper.some((p) => p.k === 'poly' && !p.dark && p.pts.some(([x, y]) => x === 8 && y === 12)),
  'Gerber front copper must clear the keepout polygon');
assert.ok(frontCopper.some((p) => p.k === 'line' && !p.dark && p.w === 0.8),
  'Gerber keepout must include the configured clearance');
assert.ok(backCopper.some((p) => p.k === 'poly' && !p.dark && p.pts.some(([x, y]) => x === 8 && y === 12)),
  'a keepout spanning both layers must clear both Gerbers');
const multiZone = { ...zoneLayout, pours: zoneLayout.pours.concat({ net: 'GND', layer: 'F',
  pts: [[7, 7], [13, 7], [13, 13], [7, 13]] }) };
const multiCopper = PCB.parseGerber(PCB.fabFiles(multiZone, zoneNet)['board-F_Cu.gtl']).prims;
assert.ok(multiCopper.findIndex((p) => p.k === 'poly' && !p.dark) >
  multiCopper.findLastIndex((p) => p.k === 'poly' && p.dark),
  'keepout clear must follow all overlapping dark copper zones');
const bottomLayout = { ...zoneLayout, pours: [{ ...zoneLayout.pours[0], layer: 'B' }], keepouts: [box] };
const bottom = PCB.analyze(bottomLayout, zoneNet, bottomLayout.rules).zones[0].fill;
assert.equal(cell(bottom, 10, 10), 1, 'a top-only keepout must not clip bottom copper');
assert.ok(!PCB.parseGerber(PCB.fabFiles(bottomLayout, zoneNet)['board-B_Cu.gbl']).prims.some((p) => !p.dark),
  'a top-only keepout must not clear bottom Gerber copper');

const routeLayout = base();
routeLayout.place.J1 = { x: 4, y: 10, rot: 0, side: 'F' };
routeLayout.place.J2 = { x: 16, y: 10, rot: 0, side: 'F' };
routeLayout.keepouts.push({ ...box, layers: ['F', 'B'] });
const routeNet = { comps: [{ ref: 'J1', fp: 'H1', type: 'connector' }, { ref: 'J2', fp: 'H1', type: 'connector' }],
  nets: [{ name: 'SIG', nodes: [{ ref: 'J1', pad: '1' }, { ref: 'J2', pad: '1' }] }] };
const result = PCB.autoRoute(routeLayout, routeNet, { width: 0.3 });
assert.equal(result.traces.length, 1, 'route search should find a way around the keepout');
assert.ok(result.traces[0].pts.length > 2, 'the route must bend around the blocked direct path');
routeLayout.traces.push(...result.traces);
assert.ok(!messages(routeLayout, routeNet).some((m) => /Connector gap overlaps/.test(m)), 'the finished route must pass DRC');

const invalid = base();
invalid.keepouts.push({ pts: [[1, 1], [3, 3], [1, 3], [3, 1]] });
assert.ok(messages(invalid).some((m) => /invalid geometry/.test(m)));
console.log('PCB keepout checks passed');
