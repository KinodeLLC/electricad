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
  const writes = [], board = [];
  let value = 'first edit', version = 2, disposed = false;
  const tab = { path: 'fixture.ino', name: 'fixture', dirty: true, savedVersion: 1,
    model: { getValue: () => value, getAlternativeVersionId: () => version, isDisposed: () => disposed, dispose: () => { disposed = true; } } };
  const state = { openTabs: [tab] };
  const api = {
    file: { write: (name, text) => new Promise((resolve, reject) => writes.push({ name, text, resolve, reject })) },
    upy: { syntax: async (port, name, text) => { board.push(['syntax', text]); return { ok: true }; },
      upload: async (port, name, text) => { board.push(['upload', text]); return { bytes: text.length }; } }
  };
  const commands = vm.runInNewContext(save + close + '\n({ saveTab, closeTab });',
    { api, S: state, closedTabs: [], formatBeforeSave() {}, renderTabs() {}, toast() {}, confirmDialog: async () => 'save' });
  return { ...commands, tab, state, writes, board, edit(text) { value = text; version++; tab.dirty = true; } };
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
};
