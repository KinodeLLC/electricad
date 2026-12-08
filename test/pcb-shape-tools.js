'use strict';
const assert = require('node:assert/strict');
const S = require('../renderer/pcb-shape-tools');

assert.deepEqual(S.rectangle([9, 8], [3, 2]), [[3, 2], [9, 2], [9, 8], [3, 8]]);
assert.equal(S.rectangle([1, 1], [1.02, 2]), null);
const pts = S.circle([10, 10], [12, 10], 32);
assert.equal(pts.length, 32);
for (const [x, y] of pts) assert.ok(Math.abs(Math.hypot(x - 10, y - 10) - 2) < 1e-10);
assert.equal(S.circle([0, 0], [0, 0]), null);
assert.throws(() => S.circle([0, 0], [1, 0], 3), /16/);
console.log('PCB shape tool checks passed');
