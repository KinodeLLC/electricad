'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const printer = require('../main/printer');

(async () => {
  assert.equal(printer.endpoint('http://octopi.local/', '/api/version'), 'http://octopi.local/api/version');
  assert.throws(() => printer.endpoint('file:///etc/passwd', '/api/version'), /server URL/);
  assert.throws(() => printer.endpoint('http://user:pass@host', '/api/version'), /server URL/);
  const requests = [];
  const request = async (url, opts) => {
    requests.push({ url, opts });
    return { ok: true, json: async () => url.endsWith('/api/version') ? { server: '1.11.0' } : { effectivePrint: false, effectiveSelect: true, done: true } };
  };
  assert.deepEqual(await printer.connect('http://octopi.local', 'abc', request), { server: '1.11.0' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electricad-printer-'));
  try {
    const file = path.join(dir, 'case.gcode');
    fs.writeFileSync(file, 'G28\nG1 X10 Y10\n');
    const result = await printer.uploadGcode({ address: 'http://octopi.local', apiKey: 'abc', file }, request);
    assert.deepEqual(result, { name: 'case.gcode', uploaded: true, started: false, selected: true, processing: false });
    assert.equal(requests[1].url, 'http://octopi.local/api/files/local');
    assert.equal(requests[1].opts.body.get('print'), 'false');
    assert.equal(requests[1].opts.body.get('file').name, 'case.gcode');
    await assert.rejects(printer.uploadGcode({ address: 'http://octopi.local', apiKey: 'abc', file: file.replace('.gcode', '.stl') }, request), /sliced G-code/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('OctoPrint connection and upload checks passed');
})().catch((e) => { console.error(e); process.exitCode = 1; });
