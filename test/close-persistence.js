'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pcbSource = fs.readFileSync(path.join(__dirname, '../renderer/pcbview.js'), 'utf8');
const boardCode = pcbSource.slice(pcbSource.indexOf('  function save() {'), pcbSource.indexOf('  const hist ='));
assert.ok(boardCode.includes('async function flushSave()'));
const wiringSource = fs.readFileSync(path.join(__dirname, '../renderer/wiring.js'), 'utf8');
const wiringCode = wiringSource.slice(wiringSource.indexOf('  let pendingWiringWrite ='), wiringSource.indexOf('  // ---- viewport:'));
assert.ok(wiringCode.includes('function flushSave()'));

async function main() {
  const writes = [];
  const timers = new Map();
  let nextTimer = 1, dir = 'old', layout = { board: { w: 50 } };
  const pcb = new Function('ctx', 'fileFor', 'setTimeout', 'clearTimeout', `
    let L = ${JSON.stringify(layout)}, saveT = null, pendingBoardWrite = Promise.resolve(), pendingSnapshot = null;
    ${boardCode}
    return { save, flushSave, setLayout(value) { L = value; } };
  `)({ getProjectDir: () => dir, api: { file: { write: async (file, text) => writes.push([file, text]) } }, toast() {} },
  (project) => project + '/pcb.json', (fn) => { const id = nextTimer++; timers.set(id, fn); return id; },
  (id) => timers.delete(id));
  pcb.save();
  assert.equal(writes.length, 0, 'board write is delayed until close flush');
  await pcb.flushSave();
  assert.deepEqual(writes.map(([file]) => file), ['old/pcb.json']);
  pcb.setLayout({ board: { w: 60 } }); dir = 'new'; pcb.save();
  await pcb.flushSave();
  assert.equal(JSON.parse(writes[1][1]).board.w, 60);
  assert.equal(writes[1][0], 'new/pcb.json');

  const wiringWrites = [];
  let wiringDir = 'old', model = { parts: [1] }, releaseFirst;
  const wiring = new Function('ctx', 'fileFor', `
    let model = { parts: [1] };
    ${wiringCode}
    return { save, flushSave, setModel(value) { model = value; } };
  `)({ getProjectDir: () => wiringDir, api: { file: { write: (file, text) => {
    wiringWrites.push([file, text]);
    return wiringWrites.length === 1 ? new Promise((resolve) => { releaseFirst = resolve; }) : Promise.resolve();
  } } }, toast() {} }, (project) => project + '/wiring.json');
  const first = wiring.save();
  wiring.setModel({ parts: [2] }); wiringDir = 'new';
  const second = wiring.save();
  for (let i = 0; i < 5 && !wiringWrites.length; i++) await Promise.resolve();
  assert.equal(wiringWrites.length, 1, 'later write waits for the earlier one');
  releaseFirst();
  await Promise.all([first, second, wiring.flushSave()]);
  assert.deepEqual(wiringWrites.map(([file]) => file), ['old/wiring.json', 'new/wiring.json']);
  assert.deepEqual(wiringWrites.map(([, text]) => JSON.parse(text).parts), [[1], [2]]);
  console.log('PCB and wiring close flush checks passed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
