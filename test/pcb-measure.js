'use strict';
const assert = require('node:assert/strict');
const M = require('../renderer/pcb-measure');

const right = M.measure([1, 2], [4, 6]);
assert.equal(right.distance, 5);
assert.equal(right.dx, 3);
assert.equal(right.dy, 4);
assert.match(M.format(right), /^5\.000 mm · ΔX 3\.000 · ΔY 4\.000 · 53\.1°$/);
assert.match(M.format(M.measure([0, 0], [25.4, 0]), 'mil'), /^1000\.00 mil/);
assert.equal(M.measure([5, 5], [5, 5]).distance, 0);
assert.throws(() => M.measure([0, NaN], [1, 2]), /finite/);
assert.throws(() => M.format(right, 'inch'), /Unit/);
console.log('PCB measurement checks passed');
