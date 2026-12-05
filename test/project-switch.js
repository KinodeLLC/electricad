'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const cut = (start, end) => src.slice(src.indexOf(start), src.indexOf(end));
const code = cut('  const pendingTabSaves', '  // auto-save:') +
  cut('  async function chooseProject', '  async function newProject') +
  cut('  async function loadProject(', '  function setFqbn') +
  cut('  async function duplicateProject', '  async function datasheet') +
  cut('  // ---- hot exit:', '  async function offerHotExit');

function harness({ decision = 'save', name = { name: 'copy' }, copyWait } = {}) {
  const project = n => ({ dir: '/projects/' + n, tree: [], manifest: { name: n } });
  const original = project('original'), target = project('target'), copy = project('copy');
  const events = [], toasts = [], writes = [];
  let value = 'first edit', version = 2, disposed = false, disk = 'old disk text';
  let recover, recovery = disk, items;
  const tab = { path: original.dir + '/original.ino', name: 'original.ino', dirty: true,
    model: { getValue: () => value, getAlternativeVersionId: () => version,
      isDisposed: () => disposed, dispose: () => { disposed = true; } } };
  const S = { project: original, settings: {}, restoring: false, openTabs: [tab], activeTab: tab, hotHad: true };
  const api = {
    file: {
      write: (_path, text) => new Promise((resolve, reject) => writes.push({
        text, accept() { disk = text; resolve(); }, reject
      })),
      hotSave: async buffers => { recovery = buffers[0]?.content; }
    },
    project: {
      list: async () => [{ ...target, name: 'target' }],
      pickFolder: async () => target.dir, open: async () => target,
      duplicate: async (dir, name) => { events.push(['duplicate', dir, name, disk]); if (copyWait) await copyWait; return copy; }
    }
  };
  const commands = vm.runInNewContext(code + '\n({ chooseProject, openFolder, duplicateProject, saveTab })', {
    S, api, toast: m => toasts.push(m), formatBeforeSave() {}, renderTabs() {}, saveSession() {},
    setInterval: f => { recover = f; }, confirmDialog: async () => decision, dialog: async () => name,
    palette: entries => { items = entries; }, typeIcon: () => '', chooseExample() {},
    $: () => ({ classList: { contains: () => false } }), setDiagnostics() {}, updateTitle() {},
    renderTree() {}, activateTab() {}, baseName: p => p.split('/').pop(), PY_TYPES: {},
    restoreSession: async () => {}, PinodeWiring: { isActive: () => false }
  });
  S.hotReady = true; // Fixture starts after startup recovery has loaded.
  return { ...commands, S, original, target, copy, tab, events, writes, toasts,
    async pickProject() { await commands.chooseProject(); return items.at(-1).run(); },
    tickRecovery() { recover(); return recovery; },
    edit(text) { value = text; version++; tab.dirty = true; }, disk: () => disk };
}
const turn = () => new Promise(resolve => setImmediate(resolve));
function originalIsIntact(h, text) {
  assert.equal(h.S.project, h.original);
  assert.equal(h.S.activeTab, h.tab);
  assert.equal(h.tab.model.isDisposed(), false);
  assert.equal(h.tab.dirty, true);
  assert.equal(h.tickRecovery(), text);
  assert.equal(h.S.restoring, false);
}

module.exports = t => {
  t('open project: failed Save all keeps the original and its recovery text', async () => {
    const h = harness();
    const switching = h.pickProject();
    await turn();
    h.writes[0].reject(new Error('write denied'));
    assert.equal(await switching, false);
    originalIsIntact(h, 'first edit');
    assert.equal(h.disk(), 'old disk text');
  });
  t('open folder: a newer edit during Save all keeps the original', async () => {
    const h = harness();
    const switching = h.openFolder();
    await turn();
    h.edit('newer edit');
    h.writes[0].accept();
    assert.equal(await switching, false);
    originalIsIntact(h, 'newer edit');
    assert.equal(h.disk(), 'first edit');
  });
  t('open folder: successful Save all switches; Cancel and Don’t save still work', async () => {
    for (const decision of ['save', null, 'discard']) {
      const h = harness({ decision });
      const switching = h.openFolder();
      await turn();
      if (decision === 'save') h.writes[0].accept();
      assert.equal(await switching, decision !== null);
      if (decision === null) originalIsIntact(h, 'first edit');
      else { assert.equal(h.S.project, h.target); assert.equal(h.tab.model.isDisposed(), true); }
      assert.equal(h.disk(), decision === 'save' ? 'first edit' : 'old disk text');
    }
  });
  t('open folder: does not dispose a clean-looking tab during a pending write', async () => {
    const h = harness();
    const writing = h.saveTab(h.tab, true);
    await turn();
    h.edit('old disk text');
    h.tab.dirty = false; // editor undid to the last saved version
    assert.equal(await h.openFolder(), false);
    assert.equal(h.S.project, h.original);
    h.writes[0].accept();
    await writing;
    originalIsIntact(h, 'old disk text');
  });
  t('duplicate: canceling the name saves and copies nothing', async () => {
    const h = harness({ name: null });
    await h.duplicateProject();
    assert.equal(h.writes.length, 0);
    assert.deepEqual(h.events, []);
    originalIsIntact(h, 'first edit');
  });
  t('duplicate: failed or superseded save creates no copy', async () => {
    for (const failed of [true, false]) {
      const h = harness();
      const duplicating = h.duplicateProject();
      await turn();
      if (failed) h.writes[0].reject(new Error('write denied'));
      else { h.edit('newer edit'); h.writes[0].accept(); }
      await duplicating;
      assert.deepEqual(h.events, []);
      originalIsIntact(h, failed ? 'first edit' : 'newer edit');
    }
  });
  t('duplicate: copies saved contents and only reports opening the active copy', async () => {
    const h = harness();
    const duplicating = h.duplicateProject();
    await turn();
    h.writes[0].accept();
    await duplicating;
    assert.deepEqual(h.events, [['duplicate', h.original.dir, 'copy', 'first edit']]);
    assert.equal(h.S.project, h.copy);
    assert.match(h.toasts.at(-1), /^Opened the copy/);
  });
  t('duplicate: editing during disk copy keeps the source open', async () => {
    let finish;
    const copyWait = new Promise(resolve => { finish = resolve; });
    const h = harness({ copyWait });
    const duplicating = h.duplicateProject();
    await turn();
    h.writes[0].accept();
    await turn();
    assert.equal(h.events.length, 1);
    h.edit('edit during copy');
    finish();
    await duplicating;
    originalIsIntact(h, 'edit during copy');
    assert.match(h.toasts.at(-1), /without switching projects/);
  });
};
