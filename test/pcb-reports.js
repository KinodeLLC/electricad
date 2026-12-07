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

console.log('PCB manufacturing report checks passed');
