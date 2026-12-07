'use strict';
const assert = require('node:assert/strict');
const enclosure = require('../renderer/enclosure');

const layout = { board: { w: 50, h: 40 }, holes: [
  { x: 5, y: 5, d: 3.2 }, { x: 45, y: 35, d: 3.2 }
] };
const result = enclosure.generate(layout, { height: 20 });
assert.equal(result.dimensions.width, 57);
assert.equal(result.dimensions.depth, 47);
assert.match(result.baseStl, /^solid ElectriCAD_case_base/m);
assert.match(result.lidStl, /^solid ElectriCAD_case_lid/m);
assert.ok((result.baseStl.match(/facet normal/g) || []).length > 100);
assert.ok((result.lidStl.match(/facet normal/g) || []).length >= 12);
assert.ok(!/NaN|Infinity/.test(result.baseStl + result.lidStl));
assert.equal((enclosure.dxfOutline(layout).match(/\nCIRCLE\n/g) || []).length, 2);
assert.equal((enclosure.dxfOutline(layout).match(/\nLINE\n/g) || []).length, 4);
assert.throws(() => enclosure.generate(layout, { wall: 0.2 }), /1 to 10 mm/);
assert.throws(() => enclosure.generate(layout, { height: 5, standoff: 20 }), /clear the PCB/);
console.log('Enclosure STL and DXF checks passed');
