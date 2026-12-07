const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const inspector = require('../main/inspector');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electricad-inspector-'));
try {
  const hex = path.join(dir, 'sample.hex');
  fs.writeFileSync(hex, ':0401000001020304F1\n:00000001FF\n');
  const result = inspector.firmware(hex);
  assert.strictEqual(result.format, 'Intel HEX');
  assert.strictEqual(result.hex.valid, true);
  assert.strictEqual(result.hex.startAddress, 0x100);
  assert.strictEqual(result.hex.endAddress, 0x104);
  assert.strictEqual(result.hex.dataBytes, 4);
  assert.strictEqual(result.hex.gapCount, 0);

  const bad = path.join(dir, 'bad.hex');
  fs.writeFileSync(bad, ':0401000001020304F0\n:00000001FF\n');
  assert.strictEqual(inspector.firmware(bad).hex.badChecksums, 1);

  const copy = path.join(dir, 'copy.hex');
  fs.copyFileSync(hex, copy);
  assert.strictEqual(inspector.compare(hex, copy).identical, true);
  fs.appendFileSync(copy, '\n');
  assert.strictEqual(inspector.compare(hex, copy).firstDifference, fs.statSync(hex).size);

  const project = path.join(dir, 'project');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'electricad.json'), JSON.stringify({ name: 'Example', type: 'arduino' }));
  fs.writeFileSync(path.join(project, 'Example.ino'), 'void setup() {}\n');
  const health = inspector.project(project);
  assert.strictEqual(health.fileCount, 2);
  assert(health.issues.some((x) => x.includes('No Arduino board')));
  console.log('Firmware and project inspection passed');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
