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

const routeLayout = { ...layout, board: { w: 20, h: 20 },
  place: { J1: { x: 4, y: 10, rot: 0, side: 'F' }, J2: { x: 16, y: 10, rot: 0, side: 'F' } },
  traces: [], vias: [], netRules: { SIG: { minTrace: 0.7 } } };
const routeNet = { comps: [{ ref: 'J1', fp: 'H1', type: 'connector' }, { ref: 'J2', fp: 'H1', type: 'connector' }],
  nets: [{ name: 'SIG', nodes: [{ ref: 'J1', pad: '1' }, { ref: 'J2', pad: '1' }] }] };
const route = PCB.autoRoute(routeLayout, routeNet, { width: 0.25 });
assert.equal(route.traces.length, 1);
assert.equal(route.traces[0].w, 0.7);
console.log('PCB net constraint checks passed');
