'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zip = require('../main/zip');
const src = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, '../main/projects.js'), 'utf8');
const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const code = cut('  const sep =', '  const dirName =') + src.match(/^  const dirName = .*$/m)[0] + '\n' +
  cut('  const pendingTabSaves', '  // auto-save:') + cut('  async function archiveProject()', '  async function renameProject()');
const archive = vm.runInNewContext(main.slice(main.indexOf('function archiveProject('), main.indexOf('\n}', main.indexOf('function archiveProject(')) + 2) + '\n(archiveProject)',
  { fs, path, require: id => { assert.equal(id, './zip'); return zip; } });
const turn = () => new Promise(resolve => setImmediate(resolve));

function fixture(run) {
  return async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electricad-archive-'));
    const project = { dir: path.join(root, 'Sketch'), manifest: { name: 'Sketch' } };
    const other = { dir: path.join(root, 'Other'), manifest: { name: 'Other' } };
    const original = path.join(project.dir, 'Sketch.ino');
    const target = path.join(root, 'backup.zip');
    let text = 'first edit', version = 2, choose;
    const tab = { path: original, name: 'Sketch.ino', dirty: true,
      model: { getValue: () => text, getAlternativeVersionId: () => version, isDisposed: () => false } };
    const S = { project, openTabs: [tab], settings: {}, restoring: false };
    const writes = [], archived = [], toasts = [], revealed = [], dialogs = [];
    const api = {
      file: {
        saveDialog: opts => { dialogs.push(opts); return new Promise(resolve => { choose = resolve; }); },
        write: (file, value) => new Promise((resolve, reject) => writes.push({
          file, value, reject, finish() { fs.writeFileSync(file, value); resolve(); }
        })),
        reveal: p => revealed.push(p)
      },
      project: { archive: async (dir, p) => { archived.push(dir); return archive(dir, p); } }
    };
    const cmds = vm.runInNewContext(code + '\n({ archiveProject, saveTab })', {
      S, api, toast: t => toasts.push(t), formatBeforeSave() {}, renderTabs() {}, baseName: p => path.basename(p)
    });
    try {
      fs.mkdirSync(project.dir);
      fs.mkdirSync(other.dir);
      fs.writeFileSync(original, 'old saved text');
      fs.writeFileSync(path.join(project.dir, 'electricad.json'), '{"name":"Sketch"}');
      fs.writeFileSync(path.join(other.dir, 'Other.ino'), 'other project');
      await run({ ...cmds, S, tab, original, target, project, other, writes, archived, toasts, revealed, dialogs,
        select(p = target) { choose(p); },
        edit(s) { text = s; version++; tab.dirty = true; },
        zipEntries() { return Object.fromEntries(zip.read(fs.readFileSync(target)).map(e => [e.name,e.read().toString()])); } });
    } finally { fs.rmSync(root, { force: true, recursive: true }); }
  };
}

module.exports = t => {
  t('project archive: a failed save does not replace an existing ZIP', fixture(async h => {
    fs.writeFileSync(h.target, zip.build([{ name: 'old.txt', data: Buffer.from('existing archive') }]));
    const before = fs.readFileSync(h.target);
    const command = h.archiveProject();
    // Resolve whichever the command starts first so this reproduces on the old code too.
    if (!h.dialogs.length) {
      await turn();
      h.writes[0].reject(new Error('cannot write'));
      await turn();
      h.select();
    } else {
      h.select();
      await turn();
      h.writes[0].reject(new Error('cannot write'));
    }
    await command;
    assert.deepEqual(h.archived, []);
    assert.deepEqual(fs.readFileSync(h.target), before);
    assert.equal(h.tab.dirty, true);
    assert.match(h.toasts.at(-1), /No archive was written/);
    assert.deepEqual(h.revealed, []);
  }));
  t('project archive: includes the latest edit made during the destination dialog', fixture(async h => {
    const command = h.archiveProject();
    assert.equal(h.dialogs.length, 1);
    assert.match(h.dialogs[0].defaultPath, /Sketch-\d{4}-\d{2}-\d{2}\.zip$/);
    h.edit('edit while choosing destination');
    h.select();
    await turn();
    assert.equal(h.writes[0].value, 'edit while choosing destination');
    h.writes[0].finish();
    await command;
    assert.deepEqual(h.archived, [h.project.dir]);
    assert.deepEqual(h.zipEntries(), {
      'Sketch/Sketch.ino': 'edit while choosing destination', 'Sketch/electricad.json': '{"name":"Sketch"}'
    });
    assert.deepEqual(h.revealed, [h.target]);
  }));
  t('project archive: an edit during the last write stops the export', fixture(async h => {
    const command = h.archiveProject();
    h.select();
    await turn();
    h.edit('newer edit');
    h.writes[0].finish();
    await command;
    assert.deepEqual(h.archived, []);
    assert.equal(fs.existsSync(h.target), false);
    assert.equal(h.tab.dirty, true);
  }));
  t('project archive: does not use a different or switching project', fixture(async h => {
    for (const switching of [false, true]) {
      h.S.project = h.project;
      h.S.restoring = false;
      const command = h.archiveProject();
      if (switching) h.S.restoring = true;
      else h.S.project = h.other;
      h.select();
      await command;
    }
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.archived, []);
    assert.equal(fs.existsSync(h.target), false);
  }));
  t('project archive: canceling the destination performs no writes', fixture(async h => {
    const command = h.archiveProject();
    h.select(null);
    await command;
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.archived, []);
    assert.equal(h.tab.dirty, true);
  }));
  t('project archive: a clean-looking tab with a pending write blocks export', fixture(async h => {
    const saving = h.saveTab(h.tab, true);
    await turn();
    h.edit('old saved text');
    h.tab.dirty = false;
    const command = h.archiveProject();
    h.select();
    await command;
    assert.deepEqual(h.archived, []);
    h.writes[0].finish();
    await saving;
    assert.equal(h.tab.dirty, true);
  }));
};
