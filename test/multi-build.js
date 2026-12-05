'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');
const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const code = cut('  const pendingTabSaves', '  // auto-save:') +
  cut('  function projectBuildTabs', '  async function verify') +
  cut('  const COMMON_FQBNS', '  async function buildFlags');
const plain = x => JSON.parse(JSON.stringify(x));

function fixture() {
  const dir = 'C:/Projects/Blink', project = { dir, manifest: { name: 'Blink', buildFlags: '-O2', defines: [{name: 'TRACE', value: '1'}] } };
  const other = { dir: 'C:/Projects/Other', manifest: { name: 'Other' } };
  let editor = 'original', disk = editor, version = 1, click;
  const tab = { path: 'c:\\Projects\\Blink\\Blink.ino', name: 'Blink.ino', dirty: false,
    model: { getValue: () => editor, getAlternativeVersionId: () => version, isDisposed: () => false } };
  const S = { project, openTabs: [tab], fqbn: 'arduino:avr:uno', settings: {} };
  const boards = ['arduino:avr:uno', 'arduino:avr:nano'];
  const cells = boards.map(() => ({}));
  const rows = boards.map((f, i) => ({ dataset: { f }, querySelector: s => s === 'input' ? { checked: true } : cells[i] }));
  const button = { addEventListener: (event, f) => { assert.equal(event, 'click'); click = f; } };
  const writes = [], updates = [], builds = [], toasts = [];
  const h = { S, project, other, tab, button, writes, updates, builds, toasts, cells, progress: false,
    click: () => click(), edit(text) { editor = text; version++; tab.dirty = true; } };
  const api = {
    file: { write: async (p, contents) => { writes.push([p, contents]); await h.onWrite?.(); disk = contents; } },
    project: { update: async (p, patch) => { updates.push([p, plain(patch)]); await h.onUpdate?.(); } },
    toolchain: { compile: async opts => {
      builds.push({ ...plain(opts), disk });
      return await h.onCompile?.() || { ok: true, seconds: 1 };
    } }
  };
  h.open = vm.runInNewContext(code + '\n(multiBuild)', {
    S, api, esc: s => String(s ?? ''), isPyBoard: () => false, projType: () => 'arduino',
    toast: s => toasts.push(s), logTo() {}, formatBeforeSave() {}, renderTabs() {},
    setBuilding: label => { S.building = Boolean(label); }, buildProgress: on => { h.progress = on; },
    document: { createElement: () => button },
    infoDialog: () => ({ classList: { add() {} }, querySelector: () => ({ prepend() {} }), querySelectorAll: () => rows })
  });
  h.clean = () => { assert.equal(S.building, false); assert.equal(h.progress, false); assert.equal(button.disabled, false); };
  return h;
}

module.exports = t => {
  t('batch build: failed save does not write targets or compile', async () => {
    const h = fixture();
    h.edit('needs saving');
    h.onWrite = () => { throw new Error('disk write failed'); };
    await h.open();
    assert.deepEqual(h.writes, []);
    await h.click();
    assert.equal(h.writes.length, 1);
    assert.deepEqual(h.updates, []);
    assert.deepEqual(h.builds, []);
    assert.equal(h.tab.dirty, true);
    assert.match(h.toasts.at(-1), /Batch build stopped/);
    h.clean();
  });
  t('batch build: saves edits and snapshots compiler options when Build is clicked', async () => {
    const h = fixture();
    await h.open();
    h.edit('latest edit');
    h.project.manifest.buildFlags = '-O3';
    h.onCompile = () => { h.project.manifest.defines[0].value = '2'; };
    await h.click();
    assert.deepEqual(h.updates, [[h.project.dir, { buildTargets: ['arduino:avr:uno', 'arduino:avr:nano'] }]]);
    assert.equal(h.builds.length, 2);
    for (const b of h.builds) {
      assert.equal(b.sketchDir, h.project.dir);
      assert.equal(b.disk, 'latest edit');
      assert.equal(b.extraFlags, '-O3');
      assert.deepEqual(b.defines, [{ name: 'TRACE', value: '1' }]);
    }
    assert.match(h.toasts.at(-1), /2 of 2 boards built/);
    h.clean();
  });
  t('batch build: switches before Build do not save the other project', async () => {
    const h = fixture();
    await h.open();
    h.S.project = h.other;
    await h.click();
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.updates, []);
    assert.deepEqual(h.builds, []);
    assert.match(h.toasts.at(-1), /project changed/);
  });
  t('batch build: switches while compiling prevent remaining compiles', async () => {
    const h = fixture();
    await h.open();
    h.onCompile = () => { h.S.project = h.other; };
    await h.click();
    assert.equal(h.builds.length, 1);
    assert.equal(h.builds[0].sketchDir, h.project.dir);
    assert.match(h.toasts.at(-1), /project changed/);
    h.clean();
  });
  t('batch build: edits during the save stop the batch', async () => {
    const h = fixture();
    await h.open();
    h.edit('first edit');
    h.onWrite = () => { h.edit('newer edit'); };
    await h.click();
    assert.deepEqual(h.updates, []);
    assert.deepEqual(h.builds, []);
    h.clean();
  });
  t('batch build: edits while saving board selections stop compilation', async () => {
    const h = fixture();
    await h.open();
    h.onUpdate = () => { h.edit('newer edit'); };
    await h.click();
    assert.deepEqual(h.builds, []);
    h.clean();
  });
  t('batch build: cancellation does not start another board and releases build state', async () => {
    const h = fixture();
    await h.open();
    h.onCompile = () => ({ cancelled: true });
    await h.click();
    assert.equal(h.builds.length, 1);
    assert.equal(h.cells[0].textContent, 'cancelled');
    h.clean();
  });
  t('batch build: the picker cannot start a second concurrent build', async () => {
    const h = fixture();
    await h.open();
    h.S.building = true;
    await h.click();
    assert.deepEqual(h.updates, []);
    assert.deepEqual(h.builds, []);
    assert.equal(h.S.building, true);
  });
};
