'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const renderer = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, '../main/main.js'), 'utf8');
const projects = fs.readFileSync(path.join(__dirname, '../main/projects.js'), 'utf8');
const cut = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end));
const handlers = cut(main, "ipcMain.handle('file:write',", "ipcMain.handle('file:create',") +
  cut(main, "ipcMain.handle('file:rename',", "ipcMain.handle('file:trash',");
const rendererCode = cut(renderer, '  const sep =', '  const dirName =') +
  renderer.match(/^  const dirName = .*$/m)[0] + '\n' +
  cut(renderer, '  const pendingTabSaves', '  async function closeTab') +
  cut(renderer, '  async function renamePath', '  async function trashPath');
const turn = () => new Promise(resolve => setImmediate(resolve));

function harness({ folder = false, windows = false, name, renameBlocked = false } = {}) {
  const root = windows ? 'C:\\Sketch' : '/sketch';
  const from = windows ? root + '\\Src' : root + '/src';
  const initial = windows ? 'c:/sketch/src/a.cpp' : from + '/a.cpp';
  const final = windows ? root + '\\Updated/a.cpp' : folder ? root + '/Updated/a.cpp' : from + '/Updated';
  const sibling = windows ? 'c:/sketch/src-other/b.cpp' : root + '/src-other/b.cpp';
  const nodePath = folder ? from : initial;
  const actions = [], writes = [], toasts = [];
  const normalize = p => windows ? p.replace(/\\/g, '/').toLowerCase() : p;
  const disk = new Map([[normalize(initial), 'old text'], [normalize(sibling), 'sibling']]);
  let releaseRename;
  const renameGate = renameBlocked ? new Promise(resolve => { releaseRename = resolve; }) : Promise.resolve();
  const f = {
    existsSync: p => disk.has(normalize(p)),
    renameSync: (a, b) => {
      a = normalize(a); b = normalize(b);
      const rows = Array.from(disk).filter(([key]) => key === a || key.startsWith(a + '/'));
      if (!rows.length) throw new Error('Source does not exist');
      for (const [key, value] of rows) { disk.delete(key); disk.set(b + key.slice(a.length), value); }
    },
    promises: {
      async writeFile(p, text) {
        disk.set(normalize(p), text);
        if (p.endsWith('.electricad-tmp')) await new Promise(resolve => writes.push({ p, text, resolve }));
      },
      async rename(a, b) { f.renameSync(a, b); },
      async unlink(p) { disk.delete(normalize(p)); }
    }
  };
  const renamePath = vm.runInNewContext(cut(projects, 'function renamePath(', 'function examples(') + '\n(renamePath)', { fs: f, path });
  const ipc = {};
  vm.runInNewContext(handlers, { ipcMain: { handle: (n, fn) => { ipc[n] = fn; } },
    fs: f, projects: { renamePath }, localhistory: { snapshot() {} } });
  function model(text) {
    let version = 1, disposed = false, change;
    return { getValue: () => text, getAlternativeVersionId: () => version, isDisposed: () => disposed,
      dispose() { disposed = true; }, onDidChangeContent(fn) { change = fn; },
      edit(s) { text = s; version++; change?.(); } };
  }
  const tab = { path: initial, name: 'a.cpp', dirty: true, model: model('first edit') };
  const other = { path: sibling, name: 'b.cpp', dirty: false, model: model('sibling') };
  const S = { openTabs: [tab, other], activeTab: tab, project: { dir: root }, settings: { editor: {} }, editor: { setModel() {} } };
  let autosave;
  const commands = vm.runInNewContext(rendererCode + '\n({ saveTab, renamePath, scheduleAutoSave })', {
    S, api: { file: {
      write: (p, text) => ipc['file:write'](null, p, text),
      rename: async (a, b) => { actions.push([a, b]); await renameGate; ipc['file:rename'](null, a, b); }
    } },
    formatBeforeSave() {}, renderTabs() {}, toast: m => toasts.push(m),
    setTimeout: fn => { autosave = fn; }, clearTimeout() {},
    dialog: async () => ({ name: name || 'Updated' }), baseName: p => p.split(/[\\/]/).at(-1),
    langFor: () => 'cpp', monaco: { editor: { createModel: model }, Uri: { file: p => p } },
    refreshTree: async () => {}
  });
  return { tab, other, initial, final, disk, normalize, writes, actions, toasts, releaseRename,
    save: () => commands.saveTab(tab, true), rename: () => commands.renamePath({ path: nodePath, name: folder ? 'src' : 'a.cpp' }),
    edit(text) { tab.model.edit(text); tab.dirty = true; }, auto() { commands.scheduleAutoSave(); return autosave(); } };
}

module.exports = t => {
  t('rename: a paused atomic save finishes before a file moves', async () => {
    const h = harness();
    const saving = h.save();
    await turn();
    const renaming = h.rename();
    await turn();
    const renameBeforeWrite = h.actions.length;
    h.writes[0].resolve();
    await Promise.all([saving, renaming]);
    assert.equal(renameBeforeWrite, 0);
    assert.equal(h.disk.has(h.initial), false);
    assert.equal(h.disk.get(h.final), 'first edit');
    assert.equal(h.tab.path, h.final);
    assert.equal(h.tab.dirty, false);
  });
  t('rename: autosave during a move waits for the new filename', async () => {
    const h = harness({ renameBlocked: true });
    const renaming = h.rename();
    await turn();
    h.edit('new edit during rename');
    const saving = h.auto();
    await turn();
    assert.equal(h.writes.length, 0);
    h.releaseRename();
    await turn();
    assert.equal(h.writes[0].p, h.final + '.electricad-tmp');
    h.writes[0].resolve();
    await Promise.all([saving, renaming]);
    assert.equal(h.disk.has(h.initial), false);
    assert.equal(h.disk.get(h.final), 'new edit during rename');
  });
  t('rename: a folder waits for saves on Windows-style descendant paths', async () => {
    const h = harness({ folder: true, windows: true });
    const saving = h.save();
    await turn();
    const renaming = h.rename();
    await turn();
    assert.equal(h.actions.length, 0);
    h.edit('unsaved newer descendant');
    h.writes[0].resolve();
    await Promise.all([saving, renaming]);
    assert.equal(h.disk.has(h.normalize(h.initial)), false);
    assert.equal(h.disk.get(h.normalize(h.final)), 'first edit');
    assert.equal(h.normalize(h.tab.path), h.normalize(h.final));
    assert.equal(h.tab.dirty, true);
    assert.equal(h.tab.model.getValue(), 'unsaved newer descendant');
    assert.equal(h.other.path, 'c:/sketch/src-other/b.cpp');
  });
  t('rename: a collision leaves the old tab and releases queued autosave', async () => {
    const h = harness({ renameBlocked: true });
    h.disk.set(h.final, 'existing text');
    const renaming = h.rename();
    await turn();
    const oldModel = h.tab.model;
    const saving = h.auto();
    await turn();
    assert.equal(h.writes.length, 0);
    h.releaseRename();
    await turn();
    assert.equal(h.writes[0].p, h.initial + '.electricad-tmp');
    h.writes[0].resolve();
    await Promise.all([saving, renaming]);
    assert.equal(h.disk.get(h.final), 'existing text');
    assert.equal(h.disk.get(h.initial), 'first edit');
    assert.equal(h.tab.path, h.initial);
    assert.equal(h.tab.model, oldModel);
    assert.match(h.toasts[0], /Rename failed: Already exists/);
  });
};
