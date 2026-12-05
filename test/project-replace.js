'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const helper = require('../main/replace-text');
const source = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const code = source.slice(source.indexOf('  async function replaceInProject()'), source.indexOf('  // full Markdown for documents'));
const helperSource = fs.readFileSync(path.join(__dirname, '../main/replace-text.js'), 'utf8');

function fixture(run) {
  return async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electricad-replace-'));
    const file = path.join(dir, 'Blink.ino');
    fs.writeFileSync(file, 'old name\n');
    const hist = [], messages = [], edits = [];
    const S = { project: { dir }, openTabs: [] };
    const h = { dir, file, hist, messages, edits, S, helper };
    let click;
    const ctl = { checked: true, dataset: { i: '0' } };
    const box = { querySelector: () => ({ prepend() {} }), querySelectorAll: () => [ctl], parentElement: { remove() {} } };
    const api = { file: {
      readForReplace: helper.readForReplace,
      replaceIfUnchanged: (...args) => h.helper.replaceIfUnchanged(...args, (p, text) => hist.push([p, text]))
    } };
    const runPreview = vm.runInNewContext(code + '\nreplaceInProject', {
      S, api, TEXT_EXT: /\.ino$/, activePathRename: null, pendingTabSaves: new WeakMap(),
      document: { createElement: () => ({ addEventListener: (_, f) => { click = f; } }) },
      $: () => ({ value: '' }), selectedText: () => '', infoDialog: () => box, esc: s => s,
      dialog: async () => ({ find: 'old', repl: 'new', mode: 'word' }),
      projectFiles: () => [{ name: 'Blink.ino', path: file }],
      replaceModelText: (tab, value) => { edits.push(value); tab.edit(value); },
      toast: s => messages.push(s), refreshTree() {}
    });
    h.preview = runPreview;
    h.apply = () => click();
    h.open = (start = 'old name\n') => {
      let value = start, version = 1;
      const tab = {
        path: file,
        edit(s) { value = s; version++; },
        model: { getValue: () => value, getAlternativeVersionId: () => version, isDisposed: () => false }
      };
      S.openTabs.push(tab);
      return tab;
    };
    h.overrideFs = patch => {
      const module = { exports: {} };
      vm.runInNewContext(helperSource, { module, Buffer, require: name => name === 'node:fs' ? { ...fs, ...patch } : require(name) });
      h.helper = module.exports;
    };
    try { await run(h); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
}

module.exports = t => {
  t('replace preview: unchanged closed file replaces once and records before/after history', fixture(async h => {
    await h.preview();
    let renames = 0;
    h.overrideFs({ renameSync: (...args) => { renames++; fs.renameSync(...args); } });
    await h.apply();
    assert.equal(renames, 1);
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'new name\n');
    assert.deepEqual(h.hist, [[h.file, 'old name\n'], [h.file, 'new name\n']]);
    assert.deepEqual(fs.readdirSync(h.dir), ['Blink.ino']);
  }));
  t('replace preview: different disk text after preview is left alone', fixture(async h => {
    await h.preview();
    fs.appendFileSync(h.file, 'external change\n');
    await h.apply();
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'old name\nexternal change\n');
    assert.deepEqual(h.hist, []);
    assert.match(h.messages.at(-1), /1 skipped/);
  }));
  t('replace preview: a different file with identical text invalidates the preview', fixture(async h => {
    await h.preview();
    const replacement = path.join(h.dir, 'another.ino');
    fs.writeFileSync(replacement, 'old name\n');
    fs.renameSync(replacement, h.file);
    await h.apply();
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'old name\n');
    assert.deepEqual(h.hist, []);
    assert.match(h.messages.at(-1), /1 skipped/);
  }));
  t('replace preview: a rename failure never falls back to rewriting the sketch', fixture(async h => {
    await h.preview();
    h.overrideFs({ renameSync: () => { throw new Error('simulated rename failure'); } });
    await h.apply();
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'old name\n');
    assert.deepEqual(h.hist, []);
    assert.deepEqual(fs.readdirSync(h.dir), ['Blink.ino']);
    assert.match(h.messages.at(-1), /1 could not be updated/);
  }));
  t('replace preview: a disk edit made while staging wins', fixture(async h => {
    await h.preview();
    h.overrideFs({ writeFileSync: (...args) => {
      fs.writeFileSync(...args);
      fs.appendFileSync(h.file, 'newer data\n');
    } });
    await h.apply();
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'old name\nnewer data\n');
    assert.deepEqual(h.hist, []);
    assert.deepEqual(fs.readdirSync(h.dir), ['Blink.ino']);
  }));
  t('replace preview: open or closed transition makes the preview stale', fixture(async h => {
    await h.preview();
    h.open();
    await h.apply();
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'old name\n');
    assert.deepEqual(h.edits, []);
    await h.preview();
    h.S.openTabs = [];
    await h.apply();
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'old name\n');
    assert.deepEqual(h.edits, []);
  }));
  t('replace preview: changed editor revision is skipped, unchanged editor uses undoable edit', fixture(async h => {
    const tab = h.open();
    await h.preview();
    tab.edit('old name with new edit\n');
    await h.apply();
    assert.deepEqual(h.edits, []);
    await h.preview();
    await h.apply();
    assert.deepEqual(h.edits, ['new name with new edit\n']);
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'old name\n');
  }));
  t('replace preview: project switch leaves the previewed file alone', fixture(async h => {
    await h.preview();
    h.S.project = { dir: '/other' };
    await h.apply();
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'old name\n');
    assert.deepEqual(h.hist, []);
  }));
};
