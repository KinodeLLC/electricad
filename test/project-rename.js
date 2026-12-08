'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const main = fs.readFileSync(path.join(__dirname, '../main/projects.js'), 'utf8');
const renderer = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const cut = (from, to) => renderer.slice(renderer.indexOf(from), renderer.indexOf(to));

function fixture(run) {
  return async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electricad-project-test-'));
    const dir = path.join(root, 'Blink');
    const meta = JSON.stringify({ name: 'Blink', type: 'arduino', fqbn: 'arduino:avr:uno' });
    const put = (name, value) => fs.writeFileSync(path.join(dir, name), value);
    const get = (name, folder = dir) => fs.readFileSync(path.join(folder, name), 'utf8');
    const stored = { projectsDir: root, recentProjects: [dir], pinnedProjects: [dir], lastProject: dir };
    const settings = { get: key => stored[key], set: next => Object.assign(stored, next) };
    const module = { exports: {} };
    const deps = { fs, path, './settings': settings, './examples': { EXAMPLES: [] },
      './project-snapshot': require('../main/project-snapshot') };
    vm.runInNewContext(main, { module, require: name => { assert.ok(name in deps); return deps[name]; } });
    try {
      fs.mkdirSync(dir);
      put('Blink.ino', 'primary code');
      put('Sensors.ino', 'secondary code');
      put('electricad.json', meta);
      await run({ project: module.exports, dir, root, put, get, meta, stored });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

function editor(h, name, rename) {
  const model = text => ({
    text, disposed: false, dispose() { this.disposed = true; },
    getValue() { return this.text; }, getAlternativeVersionId() { return 1; }, onDidChangeContent() {}
  });
  const tab = { path: path.join(h.dir, 'Blink.ino'), model: model('primary code'), dirty: false };
  const S = { project: h.project.open(h.dir), openTabs: [tab], activeTab: tab, editor: { setModel() {} }, restoring: false };
  const toasts = [];
  const code = cut('  const sep =', '  const dirName =') + cut('  const pendingTabSaves =', '  function saveTab(') +
    cut('  function moveTabPath', '  async function renamePath') + cut('  async function renameProject()', '  async function duplicateProject()');
  const run = vm.runInNewContext(code + '\n(renameProject)', {
    S, api: { project: { rename } }, dialog: async () => ({ name }), saveAll: async () => 0,
    loadProject: async () => true, toast: m => toasts.push(m), langFor: () => 'cpp', renderTabs() {}, setDiagnostics() {},
    baseName: p => path.basename(p), monaco: { editor: { createModel: model }, Uri: { file: p => p } }
  });
  return { S, tab, toasts, run };
}

module.exports = t => {
  t('project rename: rejects an exact or case-insensitive collision before touching files', fixture(h => {
    for (const name of ['Sensors', 'sEnSoRs']) {
      assert.throws(() => h.project.renameProject(h.dir, name), /Sensors\.ino already exists/);
      assert.equal(h.get('Blink.ino'), 'primary code');
      assert.equal(h.get('Sensors.ino'), 'secondary code');
      assert.equal(h.get('electricad.json'), h.meta);
      assert.deepEqual(fs.readdirSync(h.root), ['Blink']);
      assert.equal(h.stored.pinnedProjects[0], h.dir);
    }
  }));
  t('project rename: normal and same-file case-only renames keep both sketches', fixture(h => {
    let p = h.project.renameProject(h.dir, 'blink');
    assert.equal(p.dir, path.join(h.root, 'blink'));
    assert.equal(h.get('blink.ino', p.dir), 'primary code');
    assert.equal(h.get('Sensors.ino', p.dir), 'secondary code');
    p = h.project.renameProject(p.dir, 'Panel');
    assert.equal(h.get('Panel.ino', p.dir), 'primary code');
    assert.equal(h.get('Sensors.ino', p.dir), 'secondary code');
    assert.equal(JSON.parse(h.get('electricad.json', p.dir)).name, 'Panel');
    assert.equal(h.stored.pinnedProjects[0], p.dir);
  }));
  t('project duplicate: a filename collision leaves no partial copy', fixture(h => {
    assert.throws(() => h.project.duplicateProject(h.dir, 'SENSORS'), /Sensors\.ino already exists/);
    assert.deepEqual(fs.readdirSync(h.root), ['Blink']);
    assert.equal(h.get('Sensors.ino'), 'secondary code');
    const p = h.project.duplicateProject(h.dir, 'Panel');
    assert.equal(h.get('Panel.ino', p.dir), 'primary code');
    assert.equal(h.get('Sensors.ino', p.dir), 'secondary code');
    assert.equal(h.get('Blink.ino'), 'primary code');
  }));
  t('project duplicate: a mid-copy failure removes its partial folder', fixture(h => {
    const fakeFs = Object.create(fs);
    fakeFs.cpSync = (from, to) => {
      fs.writeFileSync(path.join(to, 'partial.txt'), 'incomplete');
      throw new Error('copy interrupted');
    };
    const module = { exports: {} };
    const settings = { get: key => h.stored[key], set: next => Object.assign(h.stored, next) };
    const deps = { fs: fakeFs, path, './settings': settings, './examples': { EXAMPLES: [] },
      './project-snapshot': require('../main/project-snapshot') };
    vm.runInNewContext(main, { module, require: name => deps[name] });
    assert.throws(() => module.exports.duplicateProject(h.dir, 'Partial'), /copy interrupted/);
    assert.deepEqual(fs.readdirSync(h.root), ['Blink']);
    assert.equal(h.get('Blink.ino'), 'primary code');
  }));
  t('save session as project rolls back an incomplete copy and keeps the original active', fixture(h => {
    assert.throws(() => h.project.saveSessionAsProject({ sourceDir: h.dir, name: 'Session', tabs: [
      { path: path.join(h.dir, 'Blink.ino'), name: 'Blink.ino', content: 'edited code' },
      { path: 'inmemory://bad', name: 'bad.txt', content: null }
    ] }), /too large to copy/);
    assert.deepEqual(fs.readdirSync(h.root), ['Blink']);
    assert.equal(h.get('Blink.ino'), 'primary code');
    assert.equal(h.stored.lastProject, h.dir);
    assert.deepEqual(h.stored.recentProjects, [h.dir]);
  }));
  t('library example copy: skips a generated suffix already used by another sketch file', fixture(h => {
    h.put('blink_2.INO', 'third sketch tab');
    const p = h.project.create({ fromDir: h.dir, name: 'Blink' });
    assert.equal(p.dir, path.join(h.root, 'Blink_3'));
    assert.equal(h.get('Blink_3.ino', p.dir), 'primary code');
    assert.equal(h.get('blink_2.INO', p.dir), 'third sketch tab');
    assert.equal(h.get('Sensors.ino', p.dir), 'secondary code');
    assert.equal(h.get('electricad.json'), h.meta);
  }));
  t('project rename UI: rejection keeps the current editor tabs and models', fixture(async h => {
    const e = editor(h, 'Sensors', async (...args) => h.project.renameProject(...args));
    const oldTab = e.tab, oldModel = e.tab.model, oldProject = e.S.project;
    await e.run();
    assert.equal(e.S.project, oldProject);
    assert.equal(e.S.activeTab, oldTab);
    assert.equal(e.tab.model, oldModel);
    assert.equal(oldModel.disposed, false);
    assert.equal(e.S.restoring, false);
    assert.match(e.toasts.at(-1), /Sensors\.ino already exists/);
  }));
  t('project rename UI: retargets rather than discarding edits made during a successful move', fixture(async h => {
    let complete;
    const e = editor(h, 'Panel', (...args) => new Promise(resolve => { complete = () => resolve(h.project.renameProject(...args)); }));
    const renaming = e.run();
    await new Promise(resolve => setImmediate(resolve));
    e.tab.dirty = true;
    e.tab.model.text = 'newer unsaved text';
    complete();
    await renaming;
    assert.equal(e.tab.path, path.join(h.root, 'Panel', 'Panel.ino'));
    assert.equal(e.S.activeTab, e.tab);
    assert.equal(e.tab.dirty, true);
    assert.equal(e.tab.model.getValue(), 'newer unsaved text');
    assert.equal(h.get('Panel.ino', e.S.project.dir), 'primary code');
  }));
};
