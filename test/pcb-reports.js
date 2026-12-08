'use strict';
const assert = require('node:assert/strict');
const PCB = require('../renderer/pcb');
const Reports = require('../renderer/pcb-reports');

const net = { comps: [], nets: [{ name: 'GND', nodes: [] }] };
const layout = {
  board: { w: 20, h: 20 }, place: {}, stack: { count: 2, planes: {} },
  traces: [{ net: 'GND', layer: 'F', w: 0.4, pts: [[2, 2], [4, 2], [6, 2]] }],
  vias: [{ net: 'GND', x: 8, y: 8, dia: 0.8, drill: 0.4 }], holes: [],
  pours: [
    { net: 'GND', layer: 'F', pts: [[11, 11], [17, 11], [17, 17], [11, 17]] },
    { net: '', layer: 'B', pts: [[1, 11], [5, 11], [5, 15], [1, 15]] }
  ]
};
const report = Reports.inspect(layout, net, PCB);
assert.equal(report.shapeIslands.length, 1, 'an unconnected named pour is reported');
assert.equal(report.unassignedShapes.length, 1, 'a pour without a net is reported');
assert.equal(report.danglingTraces.length, 2, 'only the outside endpoints of a multi-segment trace are free');
assert.equal(report.danglingVias.length, 1, 'an isolated via is reported');
assert.ok(report.shapeIslands[0].x >= 11 && report.shapeIslands[0].x <= 17);

const connected = {
  ...layout,
  traces: [
    { net: 'GND', layer: 'F', w: 0.4, pts: [[2, 2], [4, 2]] },
    { net: 'GND', layer: 'F', w: 0.4, pts: [[4, 2], [6, 2]] }
  ],
  vias: [{ net: 'GND', x: 4, y: 2, dia: 0.8, drill: 0.4 }], pours: []
};
const joined = Reports.inspect(connected, net, PCB);
assert.equal(joined.danglingTraces.length, 2, 'a junction between traces is connected');
assert.equal(joined.danglingVias.length, 0, 'a via touching trace copper is connected');

const populatedNet = {
  comps: [
    { ref: 'J1', fp: 'H2', value: 'Input' },
    { ref: 'J2', fp: 'H1', value: 'Output' },
    { ref: 'J3', fp: 'H1', value: 'Unplaced' }
  ],
  nets: [
    { name: 'SIGNAL', nodes: [{ ref: 'J1', pad: '1' }, { ref: 'J2', pad: '1' }] },
    { name: 'SPARE', nodes: [{ ref: 'J1', pad: '2' }] },
    { name: 'EMPTY', nodes: [] }
  ]
};
const populatedLayout = {
  board: { w: 40, h: 30 }, place: { J1: { x: 5, y: 5, rot: 0, side: 'F' }, J2: { x: 25, y: 5, rot: 0, side: 'F' } },
  stack: { count: 2, planes: {} }, traces: [], pours: [],
  vias: [{ net: 'SIGNAL', x: 10, y: 10, dia: 0.8, drill: 0.4 }, { net: 'SIGNAL', x: 12, y: 10, dia: 0.8, drill: 0.4 }],
  holes: [{ x: 35, y: 20, d: 3.2 }]
};
const manufacturing = Reports.inspect(populatedLayout, populatedNet, PCB);
assert.equal(manufacturing.unplacedParts.length, 1);
assert.match(manufacturing.unplacedParts[0].message, /J3.*not placed/);
assert.deepEqual(manufacturing.singlePinNets.map((r) => r.message), ['SPARE: only J1.2 is connected']);
assert.deepEqual(manufacturing.noPinNets.map((r) => r.message), ['EMPTY: net has no pins']);
assert.deepEqual(manufacturing.drillSummary.map((r) => r.message), [
  'Plated pad: 3 × 1.000 mm drill',
  'Unplated hole: 1 × 3.200 mm drill',
  'Via: 2 × 0.400 mm drill'
]);
assert.deepEqual(manufacturing.viasByNet.map((r) => r.message), ['SIGNAL: 2 vias']);
assert.equal(manufacturing.unroutedNets.length, 1);
assert.match(manufacturing.unroutedNets[0].message, /SIGNAL: 1 open connection; 20\.00 mm minimum straight-line span/);
assert.equal(manufacturing.unroutedNets[0].x, 5);

const routedLayout = { ...populatedLayout, traces: [{ net: 'SIGNAL', layer: 'F', w: 0.4, pts: [[5, 5], [25, 5]] }] };
assert.equal(Reports.inspect(routedLayout, populatedNet, PCB).unroutedNets.length, 0, 'fully routed pads have no open span');

console.log('PCB manufacturing report checks passed');
