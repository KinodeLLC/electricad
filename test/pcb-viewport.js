'use strict';
const assert = require('node:assert/strict');
const V = require('../renderer/pcb-viewport');

const initial = { x: 10, y: 20, z: 10 };
const next = V.windowView(initial, { x1: 110, y1: 120, x2: 310, y2: 320 }, { width: 800, height: 600 });
assert.ok(next.z > initial.z);
const centerX = next.x + 20 * next.z, centerY = next.y + 20 * next.z;
assert.ok(Math.abs(centerX - 400) < 1e-8);
assert.ok(Math.abs(centerY - 300) < 1e-8);
assert.equal(V.windowView(initial, { x1: 1, y1: 1, x2: 4, y2: 4 }, { width: 800, height: 600 }), null);
const h = V.history(2);
h.push(initial); h.push(initial); assert.equal(h.length, 1);
h.push(next); assert.equal(h.length, 2);
assert.deepEqual(h.previous({ x: 99, y: 99, z: 99 }), next);
assert.deepEqual(h.previous(next), initial);
const zoom = V.history(); zoom.push(initial);
assert.deepEqual(zoom.previous(next), initial, 'Previous restores the exact view before zoom');
console.log('PCB viewport checks passed');
