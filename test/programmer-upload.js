'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const code = src.slice(src.indexOf('  function projectBuildTabs('), src.indexOf('  function showMemory(')) +
  src.slice(src.indexOf('  async function uploadProgrammer()'), src.indexOf('  async function burnBootloader()'));

function harness(stage, mutate = () => {}, selection = 'fixture-isp', port = 'COM3') {
  const S = { project: { dir: '/project/a', manifest: { name: 'A' } }, fqbn: 'test:avr:a',
    port, settings: {}, openTabs: [], building: false };
  const calls = [], toasts = [], progress = [];
  const after = async (at) => { if (at === stage) mutate(S); };
  const api = {
    toolchain: {
      compile: async (o) => { calls.push(['compile', o.sketchDir, o.fqbn]); await after('compile'); return { ok: true, seconds: 0.1 }; },
      uploadProgrammer: async (o) => { calls.push(['programmer', o.sketchDir, o.fqbn, o.port, o.programmer]); return { ok: true }; }
    },
    serial: { close: async (p) => { calls.push(['close', p]); await after('close'); } }
  };
  const run = vm.runInNewContext(code + '\n(uploadProgrammer)', {
    S, api, toast: t => toasts.push(t), setBuilding: t => { S.building = !!t; },
    buildProgress: t => progress.push(t), isPyBoard: () => false,
    pickProgrammer: async () => { await after('pick'); return selection; },
    logTo() {}, setDiagnostics() {}, showMemory() {}, pinCheckReport: async () => [],
    reopenPort: p => calls.push(['reopen', p])
  });
  return { run, S, calls, toasts, progress };
}

module.exports = t => {
  const compile = ['compile', '/project/a', 'test:avr:a'];
  const close = ['close', 'COM3'], reopen = ['reopen', 'COM3'];
  t('programmer upload keeps the verified target and releases its UI state', async () => {
    const h = harness();
    await h.run();
    assert.deepEqual(h.calls, [compile, close, ['programmer', '/project/a', 'test:avr:a', 'COM3', 'fixture-isp'], reopen]);
    assert.equal(h.S.building, false);
    assert.equal(h.S.uploading, false);
  });
  t('programmer upload stops when the board changes in the picker', async () => {
    const h = harness('pick', S => { S.fqbn = 'test:avr:b'; });
    await h.run();
    assert.deepEqual(h.calls, []);
    assert.match(h.toasts.at(-1), /Upload stopped/);
    assert.equal(h.S.building, false);
  });
  t('programmer upload stops before closing a port changed during verification', async () => {
    const h = harness('compile', S => { S.port = 'COM4'; });
    await h.run();
    assert.deepEqual(h.calls, [compile]);
    assert.equal(h.S.building, false);
    assert.equal(h.progress.at(-1), false);
  });
  t('programmer upload stops after a target switch during close and recovers the closed port', async () => {
    const h = harness('close', S => {
      S.project = { dir: '/project/b', manifest: { name: 'B' } }; S.fqbn = 'test:avr:b'; S.port = 'COM4';
    });
    await h.run();
    assert.deepEqual(h.calls, [compile, close, reopen]);
    assert.equal(h.S.building, false);
    assert.equal(h.S.uploading, false);
    assert.equal(h.progress.at(-1), false);
  });
  t('programmer upload can be cancelled before verification', async () => {
    const h = harness(undefined, () => {}, null);
    await h.run();
    assert.deepEqual(h.calls, []);
    assert.equal(h.S.building, false);
  });
  t('the programmer dialog cancels without changing preferences', async () => {
    const picker = src.slice(src.indexOf('  async function pickProgrammer('), src.indexOf('  async function uploadProgrammer('));
    let dialogs = 0;
    const pick = vm.runInNewContext(picker + '\n(pickProgrammer)', {
      S: { fqbn: 'test:avr:a', settings: {} },
      fqbnBase: x => x,
      api: {
        toolchain: { boardDetails: async () => ({ programmers: [{ id: 'isp', name: 'ISP' }] }) },
        settings: { set: () => { throw new Error('cancel must not write preferences'); } }
      },
      dialog: async () => { dialogs++; return null; }
    });
    assert.equal(await pick({ cancelable: true }), null);
    assert.equal(dialogs, 1);
  });
  t('a programmer without a serial port can still upload', async () => {
    const h = harness(undefined, () => {}, 'fixture-isp', null);
    await h.run();
    assert.deepEqual(h.calls, [compile, ['programmer', '/project/a', 'test:avr:a', null, 'fixture-isp']]);
    assert.equal(h.S.building, false);
  });
};
