'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const slice = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const fixture = Buffer.from([0x4d, 0x06, 0x00, 0xff]);
const main = '/fixture/main.py';

function setup(type, { failSave = false, editWhileReading = false, drives = [{ root: 'D:' }] } = {}) {
  const events = [];
  let disk = 'old copy';
  let version = 2;
  const edited = 'print("café")';
  const tab = { path: main, name: 'main.py', dirty: true, savedVersion: 1,
    model: { isDisposed: () => false, getValue: () => edited, getAlternativeVersionId: () => version } };
  const S = { project: { dir: '/fixture', manifest: { type }, tree: [
    { name: 'main.py', path: main }, { name: 'mod.MPY', path: '/fixture/mod.MPY' }
  ] }, port: 'COM2', openTabs: [tab], settings: {} };
  const api = {
    file: {
      write: async (p, content) => { if (failSave) throw new Error('disk full'); disk = content; },
      read: async (p) => p === main ? disk : fixture.toString('utf8'),
      readBase64: async () => {
        if (editWhileReading) { version++; tab.dirty = true; }
        return fixture.toString('base64');
      }
    },
    serial: { open: async ({ path }) => events.push(['serial', path]) },
    upy: {
      drives: async () => { events.push(['drives']); return drives; },
      syntax: async (port, name, text) => { events.push(['syntax', name, text]); return { ok: true }; },
      upload: async (port, name, payload) => { events.push(['write', name, payload]); return { bytes: payload.length }; },
      copyToDrive: async (root, name, payload) => events.push(['write', name, payload]),
      softReset: async () => events.push(['reset'])
    }
  };
  const upload = vm.runInNewContext(
    slice('  const pendingTabSaves =', '  async function saveActive(') +
    slice('  function projectBuildTabs(', '  async function verify(') +
    slice('  async function upload(opts', '  async function reopenPort(') +
    slice('  const PY_TYPES =', '  function pyMainFile(') +
    slice('  async function upyUpload()', '  async function upyFiles()') + '\nupload',
    { S, api, atob, formatBeforeSave() {}, renderTabs() {}, logTo() {}, toast() {},
      saveAll: async () => { try { await api.file.write(main, edited); } catch {} },
      dialog: async () => null, setBuilding: (label) => { S.building = !!label; } });
  return { events, upload, S, edited, allowSave: () => { failSave = false; } };
}

module.exports = (t) => {
  for (const type of ['micropython', 'circuitpython']) {
    t(type + ' project upload preserves compiled bytes and saved UTF-8 text', async () => {
      const h = setup(type);
      await h.upload();
      const writes = h.events.filter(([op]) => op === 'write');
      assert.equal(writes.length, 2);
      assert.equal(writes[0][2], h.edited);
      assert.deepEqual(Buffer.from(writes[1][2]), fixture);
      assert.equal(h.S.building, false);
    });
    t(type + ' project upload blocks all device access on save error and retries', async () => {
      const h = setup(type, { failSave: true });
      await h.upload();
      assert.deepEqual(h.events, []);
      assert.equal(h.S.building, false);
      h.allowSave();
      await h.upload();
      assert.equal(h.events.find(([op]) => op === 'write')[2], h.edited);
    });
    t(type + ' project upload stops if edits change during preparation', async () => {
      const h = setup(type, { editWhileReading: true });
      await h.upload();
      assert.deepEqual(h.events, []);
      assert.equal(h.S.building, false);
    });
  }
  t('circuitpython project upload can cancel drive selection without getting stuck', async () => {
    const h = setup('circuitpython', { drives: [{ root: 'D:' }, { root: 'E:' }] });
    await h.upload();
    assert.deepEqual(h.events, [['drives']]);
    assert.equal(h.S.building, false);
  });
};
