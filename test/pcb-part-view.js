'use strict';
const assert = require('assert');
const PCB = require('../renderer/pcb');
const { measure } = require('../renderer/pcb-part-view');

const header = measure(PCB.footprint('H4'));
assert.strictEqual(header.pads.length, 4);
assert.strictEqual(header.pitchMin, 2.54);
assert.strictEqual(header.pitchMax, 2.54);
assert(header.width > 0 && header.height > 7.62);

const resistor = measure(PCB.footprint('R_Axial'));
assert.strictEqual(resistor.pitchMin, 10.16);
assert.strictEqual(resistor.pads[0].drill, 0.8);

assert.strictEqual(measure({ pads: [], silk: [] }), null);
console.log('PCB part viewer measurements passed');
