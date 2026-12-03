'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Run the real renderer commands, substituting only Monaco, UI, and IPC.
function harness() {
  const src = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
  const save = src.slice(src.indexOf('  const pendingTabSaves ='), src.indexOf('  async function saveActive('));
  const close = src.slice(src.indexOf('  async function closeTab('), src.indexOf('  function renderTabs('));
  const verify = src.slice(src.indexOf('  function projectBuildTabs('), src.indexOf('  function showMemory('));
  const upload = src.slice(src.indexOf('  async function upload(opts'), src.indexOf('  async function reopenPort('));
  const writes = [], board = [], actions = [], toasts = [];
  let value = 'first edit', version = 2, disposed = false;
  const tab = { path: 'C:\\projects\\fixture\\fixture.ino', name: 'fixture', dirty: true, savedVersion: 1,
    model: { getValue: () => value, getAlternativeVersionId: () => version, isDisposed: () => disposed, dispose: () => { disposed = true; } } };
  const state = { openTabs: [tab], project: { dir: 'c:/Projects/Fixture', manifest: { name: 'fixture' } },
    fqbn: 'arduino:avr:uno', port: 'COM1', settings: {} };
  let disk = 'previous disk text';
  let compile = async () => ({ ok: true, seconds: 0.1, buildPath: 'fixture-build' });
  const api = {
    file: { write: (name, text) => new Promise((resolve, reject) => writes.push({ name, text, resolve: () => { disk = text; resolve(); }, reject })) },
    serial: { close: async (port) => actions.push(['close', port]) },
    toolchain: { compile: async () => { actions.push(['compile', disk]); return compile(); },
      upload: async (opts) => { actions.push(['upload', opts.port, opts.inputDir]); return { ok: true }; } },
    upy: { syntax: async (port, name, text) => { board.push(['syntax', text]); return { ok: true }; },
      upload: async (port, name, text) => { board.push(['upload', text]); return { bytes: text.length }; } }
  };
  const commands = vm.runInNewContext(save + close + verify + upload + '\n({ saveTab, closeTab, verify, upload });',
    { api, S: state, closedTabs: [], formatBeforeSave() {}, renderTabs() {},
      toast: (text) => toasts.push(text), confirmDialog: async () => 'save', isPyBoard: () => false,
      setBuilding: (label) => { state.building = !!label; }, buildProgress() {}, setDiagnostics() {},
      showMemory() {}, pinCheckReport: async () => [], logTo() {}, notifyDone() {}, uploadLeds() {}, reopenPort() {} });
  return { ...commands, tab, state, writes, board, actions, toasts, setCompile(fn) { compile = fn; },
    edit(text) { value = text; version++; tab.dirty = true; } };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

module.exports = (t) => {
  t('editor: an edit during an in-flight save stays dirty and close keeps the tab', async () => {
    const h = harness();
    const closing = h.closeTab(h.tab);
    await tick();
    assert.equal(h.writes[0].text, 'first edit');
    h.edit('second edit');
    h.writes[0].resolve();
    await closing;
    assert.equal(h.tab.savedVersion, 2);
    assert.equal(h.tab.dirty, true);
    assert.equal(h.state.openTabs[0], h.tab);
    assert.equal(h.tab.model.isDisposed(), false);
  });

  t('editor: overlapping saves take turns and the later snapshot wins', async () => {
    const h = harness();
    const first = h.saveTab(h.tab, true);
    await tick();
    h.edit('second edit');
    const second = h.saveTab(h.tab, true);
    await tick();
    assert.equal(h.writes.length, 1);
    h.writes[0].resolve();
    assert.equal(await first, false);
    await tick();
    assert.equal(h.writes[1].text, 'second edit');
    h.writes[1].resolve();
    assert.equal(await second, true);
    assert.equal(h.tab.savedVersion, 3);
    assert.equal(h.tab.dirty, false);
  });

  t('editor: a failed write leaves the tab dirty and does not block the next save', async () => {
    const h = harness();
    const first = h.saveTab(h.tab, true);
    const retry = h.saveTab(h.tab, true);
    await tick();
    h.writes[0].reject(new Error('simulated disk failure'));
    assert.equal(await first, false);
    assert.equal(h.tab.savedVersion, 1);
    assert.equal(h.tab.dirty, true);
    await tick();
    h.writes[1].resolve();
    assert.equal(await retry, true);
    assert.equal(h.tab.dirty, false);
  });

  t('editor: a board save validates and uploads exactly the disk snapshot', async () => {
    const h = harness();
    h.tab.boardFile = { name: 'fixture.py', port: 'mock' };
    const save = h.saveTab(h.tab, true);
    await tick();
    h.edit('not written yet');
    h.writes[0].resolve();
    assert.equal(await save, false);
    assert.deepEqual(h.board, [['syntax', 'first edit'], ['upload', 'first edit']]);
    assert.equal(h.tab.dirty, true);
  });
  t('Arduino upload: failed save blocks compilation and port close; retry uses saved text', async () => {
    const h = harness();
    const first = h.upload();
    await tick();
    h.writes[0].reject(new Error('simulated disk failure'));
    await first;
    assert.deepEqual(h.actions, []);
    assert.equal(h.tab.dirty, true);
    assert.equal(h.state.building, false);
    assert.match(h.toasts.at(-1), /Build stopped: save/);
    const retry = h.upload();
    await tick();
    h.writes[1].resolve();
    await retry;
    assert.deepEqual(h.actions, [['compile', 'first edit'], ['close', 'COM1'], ['upload', 'COM1', null]]);
  });

  t('Arduino upload: a newer edit while saving blocks the old sketch', async () => {
    const h = harness();
    const uploading = h.upload();
    await tick();
    h.edit('newer work');
    h.writes[0].resolve();
    await uploading;
    assert.deepEqual(h.actions, []);
    assert.equal(h.tab.dirty, true);
  });

  t('Arduino verify: ignores other projects and board tabs, and reserves one command while saving', async () => {
    const h = harness();
    h.state.openTabs.push({ path: 'C:/Projects/Fixture-other/other.ino', dirty: true },
      { path: 'C:/Projects/Fixture/board.py', dirty: true, boardFile: { port: 'COM2' } });
    const verifying = h.verify();
    assert.equal(await h.verify(), false);
    await tick();
    assert.equal(h.writes.length, 1);
    h.writes[0].resolve();
    assert.equal(await verifying, true);
    assert.deepEqual(h.actions, [['compile', 'first edit']]);
  });

  t('Arduino upload: project switch while saving stops before compile', async () => {
    const h = harness();
    const uploading = h.upload();
    await tick();
    h.state.project = { dir: 'C:/Projects/another', manifest: { name: 'another' } };
    h.writes[0].resolve();
    await uploading;
    assert.deepEqual(h.actions, []);
    assert.equal(h.state.building, false);
  });

  t('Arduino upload: newly saved edits during compile stop upload', async () => {
    const h = harness();
    let finishCompile;
    h.setCompile(() => new Promise(resolve => { finishCompile = resolve; }));
    const uploading = h.upload();
    await tick();
    h.writes[0].resolve();
    await tick();
    h.edit('changed during compilation');
    const autosave = h.saveTab(h.tab, true);
    await tick();
    h.writes[1].resolve();
    await autosave;
    finishCompile({ ok: true, seconds: 0.1, buildPath: 'fixture-build' });
    await uploading;
    assert.deepEqual(h.actions, [['compile', 'first edit']]);
    assert.match(h.toasts.at(-1), /Upload stopped/);
  });

  t('Arduino upload last build: still allows deliberate upload with an unsaved sketch', async () => {
    const h = harness();
    h.state.lastBuild = { dir: h.state.project.dir, fqbn: h.state.fqbn, buildPath: 'previous-build' };
    await h.upload({ lastBuild: true });
    assert.equal(h.writes.length, 0);
    assert.deepEqual(h.actions, [['close', 'COM1'], ['upload', 'COM1', 'previous-build']]);
    assert.match(h.toasts[0], /Unsaved edits/);
  });

};
