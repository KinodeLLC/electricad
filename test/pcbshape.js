'use strict';
const assert = require('node:assert/strict');
const shape = require('../renderer/pcbshape');
const PCB = require('../renderer/pcb');
const rect = { w: 50, h: 40, shape: 'rect' };
assert.equal(shape.outlinePoints(rect).length, 4);
assert.equal(shape.outlinePoints({ ...rect, shape: 'chamfer', radius: 3 }).length, 8);
assert.equal(shape.outlinePoints({ ...rect, shape: 'rounded', radius: 3 }).length, 36);
assert.equal(shape.outlinePoints({ ...rect, shape: 'circle' }).length, 72);
assert.equal(shape.validate(rect), '');
assert.equal(shape.validate({ ...rect, shape: 'custom', points: [[0, 0], [50, 40], [0, 40], [50, 0]] }), 'Board outline crosses itself');
const chamfer = shape.outlinePoints({ ...rect, shape: 'chamfer', radius: 5 });
assert.equal(shape.pointInside(chamfer, 2, 2), false);
assert.equal(shape.pointInside(chamfer, 25, 20), true);
assert.ok(shape.distanceToEdge(chamfer, 25, 20) > 10);
const layout = { board: { w: 50, h: 40, shape: 'chamfer', radius: 5 },
  place: {}, traces: [], vias: [], holes: [{ x: 2, y: 2, d: 3.2 }], pours: [],
  stack: { count: 2, planes: {} }, rules: {} };
const net = { comps: [], nets: [] };
assert.ok(PCB.drc(layout, net).some((issue) => /Mounting hole too close to the edge/.test(issue.message)));
const files = PCB.fabFiles(layout, net, { name: 'shape' });
assert.equal((files['shape-Edge_Cuts.gm1'].match(/D01\*/g) || []).length, 8);
console.log('PCB outline shape checks passed');
