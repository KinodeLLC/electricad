'use strict';
const assert = require('node:assert/strict');
const library = require('../renderer/pcb-library');
const PCB = require('../renderer/pcb');
const layout = {};
const net = { comps: [{ ref: 'R1', type: 'resistor', fp: 'R_Axial', value: '1k', pads: [{ key: 'A', pad: '1' }, { key: 'B', pad: '2' }] },
  { ref: 'U1', type: 'chip', fp: 'R_Axial', pads: [{ pad: '3' }] }], nets: [] };
assert.equal(library.audit(layout, net, PCB).filter((x) => x.severity === 'error').length, 1);
library.set(layout, 'R1', { approved: true, signature: library.signature(net.comps[0], PCB), revision: 'A', source: 'https://example.com/datasheet.pdf' });
assert.ok(!library.audit(layout, net, PCB).some((x) => x.ref === 'R1'));
assert.equal(library.manifest(layout, net, PCB).parts[0].revision, 'A');
net.comps[0].pads[0].pad = '2';
assert.ok(library.audit(layout, net, PCB).some((x) => x.ref === 'R1' && x.severity === 'warning'));
net.comps[0].pads[0].pad = '1';
net.comps[0].pads[0].key = 'B';
assert.ok(library.audit(layout, net, PCB).some((x) => x.ref === 'R1' && x.severity === 'warning'));
assert.throws(() => library.set(layout, 'R1', { source: 'file:///bad' }));
console.log('PCB library record checks passed');
