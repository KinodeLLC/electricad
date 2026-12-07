'use strict';
const assert = require('node:assert/strict');
const { validate } = require('../renderer/schematic-validation.js');

const board = { pins: [{ label: 'D2' }, { label: 'GND', power: 'gnd' }, { label: 'ICSP', extra: true }] };
const defs = [{ type: 'led', name: 'LED', ports: [
  { id: 'anode', label: 'anode', required: true }, { id: 'cathode', label: 'cathode', required: true }
] }];

{
  const model = { parts: [{ uid: 7, type: 'led', ref: 'D1' }], wires: [
    { from: 'board:0', to: 'part:7:anode' },
    { from: 'board:1', to: 'part:7:cathode' }
  ] };
  const result = validate(model, board, defs);
  assert.deepEqual(result.issues, []);
  assert.equal(result.nets.length, 2);
  assert.equal(result.byPort['board:0'], result.byPort['part:7:anode']);
  assert.equal(result.byPart[7].length, 2);
  assert.equal(result.nets.find((n) => n.boardPins.includes(0)).partUids[0], 7);
}

{
  const model = { parts: [
    { uid: 7, type: 'led', ref: 'D1' }, { uid: 8, type: 'led', ref: 'd1' }
  ], wires: [
    { from: 'board:2', to: 'part:7:anode' },
    { from: 'board:0', to: 'part:7:missing' },
    { from: 'part:8:cathode', to: 'part:8:cathode' }
  ] };
  const result = validate(model, board, defs);
  const codes = result.issues.map((issue) => issue.code);
  assert(codes.includes('duplicate-ref'));
  assert(codes.includes('invalid-wire-end'));
  assert(codes.includes('self-wire'));
  assert(codes.includes('unconnected-pin'));
  assert(!result.nets.some((net) => net.ports.includes('board:2')));
}

{
  const model = { parts: [{ uid: 1, type: 'led' }, { uid: 1, type: 'led' }], wires: [
    { from: 'board:0', to: 'part:1:anode' },
    { from: 'part:1:anode', to: 'board:0' }
  ] };
  const codes = validate(model, board, defs).issues.map((issue) => issue.code);
  assert(codes.includes('duplicate-uid'));
  assert(codes.includes('duplicate-wire'));
}

console.log('Schematic validation passed');
