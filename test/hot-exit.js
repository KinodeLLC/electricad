'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const historySource = fs.readFileSync(path.join(__dirname, '../main/localhistory.js'), 'utf8');
const src = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
const code = cut('  const pendingTabSaves', '  // auto-save:') +
  cut('  async function closeTab', '  function renderTabs') +
  cut('  // ---- hot exit:', '  // ---- replace in project') +
  cut('  // ---- closing with unsaved work', '  // ---- top bar wiring');
const good = { path: '/project/good.ino', name: 'good.ino', content: 'recovered text' };
const missing = { path: '/external/missing.ino', name: 'missing.ino', content: 'last unsaved text' };

function fixture(test) {
  return async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electricad-hot-'));
    // Fresh storage state per fixture: the other test modules run concurrently.
    const module = { exports: {} };
    vm.runInNewContext(historySource, { require, module });
    const history = module.exports;
    history.setRoot(root);
    function launch(files, choice = true) {
      const writes = [], toasts = [];
      const S = { openTabs: [] };
      const h = { S, writes, toasts, closes: 0, choice };
      const api = {
        file: { hotLoad: async () => history.hotLoad(), hotSave: async b => history.hotSave(b),
          hotClear: async () => history.hotClear(),
          write: async (p, text) => { writes.push([p, text]); if (h.failWrite) throw Error('failed write'); files.set(p, text); } },
        app: { closeAck() {}, confirmClose: () => { h.closes++; } },
        on: (name, f) => { assert.equal(name, 'app:closeRequest'); h.close = f; }
      };
      const cmds = vm.runInNewContext(code + '\n({ offerHotExit, saveTab, closeTab })', {
        S, api, closedTabs: [], autoSaveT: null, autoSavePromise: null,
        pcbInited: false, wiringInited: false, clearTimeout() {},
        scheduleAutoSave() { h.scheduled = (h.scheduled || 0) + 1; },
        window: { ElectriCADCloseSession: require('../renderer/close-session') },
        setInterval: f => { h.tick = f; }, confirmDialog: async () => h.choice,
        toast: s => toasts.push(s), baseName: p => path.basename(p), formatBeforeSave() {}, renderTabs() {}, activateTab() {},
        openFile: async (p, name) => {
          if (!files.has(p)) return null;
          if (S.openTabs.some(t => t.path === p)) return S.openTabs.find(t => t.path === p);
          let text = files.get(p), version = 1, disposed = false;
          const tab = { path: p, name, dirty: false, savedVersion: version,
            model: { getValue: () => text, getAlternativeVersionId: () => version, isDisposed: () => disposed, dispose: () => { disposed = true; } },
            edit(value) { text = value; version++; tab.dirty = true; } };
          S.openTabs.push(tab);
          return tab;
        },
        replaceModelText: (tab, text) => tab.edit(text)
      });
      return Object.assign(h, cmds);
    }
    try {
      await test({ history, launch, path: path.join(root, 'hot-exit.json'),
        buffers: () => history.hotLoad() ? JSON.parse(JSON.stringify(history.hotLoad().buffers)) : [] });
    } finally { fs.rmSync(root, { force: true, recursive: true }); }
  };
}

module.exports = t => {
  t('hot exit: dismiss and clean close keep recovery for the next launch', fixture(async f => {
    f.history.hotSave([missing]);
    const h = f.launch(new Map(), null);
    await h.tick(); // boot has not yet read the snapshot
    await h.offerHotExit();
    await h.tick();
    await h.close();
    assert.equal(h.closes, 1);
    assert.deepEqual(f.buffers(), [missing]);
  }));
  t('hot exit: all failed opens are reported accurately and kept', fixture(async f => {
    f.history.hotSave([missing]);
    const h = f.launch(new Map());
    await h.offerHotExit();
    assert.match(h.toasts.at(-1), /Restored 0 of 1/);
    await h.tick();
    assert.deepEqual(f.buffers(), [missing]);
  }));
  t('hot exit: mixed restore stays durable until a successful file save', fixture(async f => {
    f.history.hotSave([good, missing]);
    const files = new Map([[good.path, 'on disk']]);
    const h = f.launch(files);
    await h.offerHotExit();
    assert.match(h.toasts.at(-1), /Restored 1 of 2/);
    assert.deepEqual(f.buffers(), [good, missing]); // immediate restart before a timer
    const h2 = f.launch(files);
    await h2.offerHotExit();
    const tab = h2.S.openTabs[0];
    assert.equal(tab.model.getValue(), good.content);
    h2.failWrite = true;
    assert.equal(await h2.saveTab(tab, true), false);
    await h2.tick();
    assert.deepEqual(f.buffers().sort((a, b) => a.path.localeCompare(b.path)), [missing, good]);
    h2.failWrite = false;
    assert.equal(await h2.saveTab(tab, true), true);
    assert.deepEqual(f.buffers(), [missing]);
    assert.equal(files.get(good.path), good.content);
  }));
  t('hot exit: explicit discard in prompt clears only the offered copies', fixture(async f => {
    f.history.hotSave([missing]);
    const h = f.launch(new Map(), false);
    await h.offerHotExit();
    assert.deepEqual(f.buffers(), []);
    assert.equal(h.S.openTabs.length, 0);
  }));
  t('hot exit: closing without saving discards the restored tab but keeps unresolved copies', fixture(async f => {
    f.history.hotSave([good, missing]);
    const h = f.launch(new Map([[good.path, 'on disk']]));
    await h.offerHotExit();
    h.choice = 'discard';
    await h.close();
    assert.equal(h.closes, 1);
    assert.deepEqual(f.buffers(), [missing]);
    assert.deepEqual(h.writes, []);
  }));
  t('hot exit: two differing copies for one path survive without replacing a dirty tab', fixture(async f => {
    const second = { ...good, content: 'another unsaved version' };
    f.history.hotSave([good, second]);
    const h = f.launch(new Map([[good.path, 'on disk']]));
    await h.offerHotExit();
    assert.equal(h.S.openTabs[0].model.getValue(), good.content);
    await h.tick();
    assert.deepEqual(f.buffers(), [second, good]);
    h.choice = 'discard';
    await h.closeTab(h.S.openTabs[0]);
    await h.tick();
    assert.deepEqual(f.buffers(), [second]);
  }));
  t('hot exit: corrupt storage is not overwritten by a timer or clean close', fixture(async f => {
    fs.writeFileSync(f.path, 'partial data');
    const h = f.launch(new Map());
    await h.offerHotExit();
    await h.tick();
    await h.close();
    assert.equal(fs.readFileSync(f.path, 'utf8'), 'partial data');
    assert.equal(h.closes, 1);
  }));
};
