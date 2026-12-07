'use strict';
const assert = require('assert');
const PCB = require('../renderer/pcb');
const Variants = require('../renderer/pcb-variants');

const layout = { board: { w: 40, h: 30, shape: 'rect' }, place: {
  R1: { x: 10, y: 10, rot: 0, side: 'F' },
  R2: { x: 20, y: 10, rot: 0, side: 'F' },
  J1: { x: 10, y: 20, rot: 0, side: 'F' }
} };
const net = { comps: [
  { ref: 'R1', type: 'resistor', name: 'Resistor', value: '10k', fp: 'R_Axial', lcsc: 'C1' },
  { ref: 'R2', type: 'resistor', name: 'Resistor', value: '10k', fp: 'R_Axial', lcsc: 'C1' },
  { ref: 'J1', type: 'connector', name: 'Header', value: '2 pin', fp: 'H2' }
], nets: [
  { name: 'VCC', nodes: [{ ref: 'R1', pad: 1 }, { ref: 'R2', pad: 1 }, { ref: 'J1', pad: 1 }] },
  { name: 'GND', nodes: [{ ref: 'R1', pad: 2 }, { ref: 'J1', pad: 2 }] }
] };

assert.strictEqual(Variants.ensure(layout).active, 'base');
assert.strictEqual(Variants.project(layout, net).net.comps.length, 3);
const lowPower = Variants.add(layout, 'Low power');
assert.strictEqual(lowPower.id, 'low-power');
Variants.setPart(layout, lowPower.id, 'R2', { populate: false }, net);
Variants.setPart(layout, lowPower.id, 'R1', { value: '22k', lcsc: 'C22', note: 'Check gain' }, net);
Variants.setTests(layout, lowPower.id, [{ name: 'Idle current', expected: 'Under 10 mA', required: true }]);

const projected = Variants.project(layout, net, lowPower.id);
assert.deepStrictEqual(projected.excluded, ['R2']);
assert.strictEqual(projected.net.comps.length, 2);
assert.strictEqual(projected.net.comps[0].value, '22k');
assert.strictEqual(net.comps[0].value, '10k');
assert.strictEqual(projected.net.nets[0].nodes.length, 2);

const files = Variants.exportFiles(layout, net, PCB, lowPower.id);
assert(files['bom.csv'].includes('22k'));
assert(!files['bom.csv'].includes('R2'));
assert(!files['cpl-jlcpcb.csv'].includes('R2'));
assert(files['cpl-jlcpcb.csv'].includes('R1'));
assert(files['tests.csv'].includes('Idle current'));
const manifest = JSON.parse(files['assembly.json']);
assert.deepStrictEqual(manifest.unpopulated, ['R2']);
assert.strictEqual(manifest.overrides.R1.note, 'Check gain');

const clone = Variants.add(layout, 'Low power', lowPower.id);
assert.strictEqual(clone.id, 'low-power-2');
Variants.setPart(layout, clone.id, 'R2', { populate: true }, net);
assert.strictEqual(Variants.get(layout, lowPower.id).overrides.R2.populate, false);
assert.throws(() => Variants.setPart(layout, clone.id, 'R1', { fp: 'H2' }, net), /footprint changes/);
assert.throws(() => Variants.setPart(layout, clone.id, 'X9', { populate: false }, net), /Unknown component/);
Variants.setPart(layout, clone.id, 'R3', { populate: false }, { comps: [{ ref: 'R3' }] });
assert.strictEqual(Variants.audit(layout, net, clone.id)[0].severity, 'error');
assert.throws(() => Variants.exportFiles(layout, net, PCB, clone.id), /not on the current board/);
Variants.remove(layout, clone.id);
assert.strictEqual(layout.variants.active, 'base');
assert.throws(() => Variants.remove(layout, 'base'), /cannot be removed/);

console.log('PCB variant population and export checks passed');
