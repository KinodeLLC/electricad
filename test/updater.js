// Updates: what is offered, what is refused, and how each kind of copy is replaced.
'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const U = require('../main/updater.js');

const BASE = 'https://github.com/KinodeLLC/electricad/releases/download/v2.0.0/';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const DATA = Buffer.from('MZ new version '.repeat(5000));
const NAMES = ['ElectriCAD-Setup-2.0.0.exe', 'ElectriCAD-2.0.0-portable.exe'];

function release(over = {}) {
  return { tag_name: 'v2.0.0', body: '### New\n- Things', draft: false, prerelease: false,
    assets: [...NAMES.map((name) => ({ name, size: DATA.length, browser_download_url: BASE + name, digest: 'sha256:' + sha(DATA) })),
      { name: 'SHA256.txt', size: 200, browser_download_url: BASE + 'SHA256.txt' }], ...over };
}
function server({ json = release(), data = DATA, sums = NAMES.map((n) => sha(DATA) + '  ' + n).join('\r\n') + '\r\n', status = 200 } = {}) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    if (url === U.LATEST) return new Response(JSON.stringify(json), { status });
    if (url.endsWith('SHA256.txt')) return new Response(sums);
    return new Response(data);
  };
  return { fetch, asked };
}
const temps = [];
function make(opts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ec-update-')); temps.push(dataDir);
  const spawned = [];
  const web = opts.web || server();
  const up = new U.Updater({ version: '1.9.0', dataDir, kind: 'setup', fetch: web.fetch, env: {},
    execPath: 'C:\\My Apps\\ElectriCAD\\ElectriCAD.exe',
    spawn: (file, args, o) => { spawned.push({ file, args, o }); return { on() {}, unref() {} }; }, ...opts });
  return { up, spawned, dataDir, web };
}

const tests = {
  'versions compare as numbers, and odd tags are never newer': () => {
    assert.ok(U.isNewer('v0.10.0', '0.9.22'));
    assert.ok(!U.isNewer('0.9.18', '0.11.0'));
    assert.ok(!U.isNewer('1.0.0', '1.0.0'));
    assert.ok(!U.isNewer('v1.0.0-beta', '0.1.0'));
  },
  'each kind of copy is recognised': () => {
    const base = { platform: 'win32', packaged: true, execPath: 'C:\\A B\\ElectriCAD.exe', env: {}, exists: (f) => f === 'C:\\A B\\Uninstall ElectriCAD.exe' };
    assert.equal(U.installKind(base), 'setup');
    assert.equal(U.installKind({ ...base, env: { PORTABLE_EXECUTABLE_FILE: 'D:\\e.exe' } }), 'portable');
    assert.equal(U.installKind({ ...base, exists: () => false }), 'manual');
    assert.equal(U.installKind({ ...base, packaged: false }), 'manual');
  },
  'a check offers the right file and downloads nothing': async () => {
    const { up, web } = make({ kind: 'portable' });
    const s = await up.check();
    assert.equal(s.phase, 'available'); assert.equal(s.version, '2.0.0'); assert.equal(s.canInstall, true);
    assert.equal(up.release.asset.name, NAMES[1]);
    assert.deepEqual(web.asked, [U.LATEST]);
  },
  'the same or an older release is not offered': async () => {
    const { up } = make({ version: '2.0.0' });
    assert.equal((await up.check()).phase, 'current');
    await assert.rejects(up.download(), /no update/);
  },
  'offline and rate-limited checks report an error': async () => {
    const off = make({ fetch: async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); } });
    assert.equal((await off.up.check()).phase, 'error');
    const limited = make({ web: server({ status: 403 }) });
    assert.match((await limited.up.check()).error, /limiting/);
  },
  'files from outside the ElectriCAD releases are not offered': async () => {
    const json = release(); json.assets[0].browser_download_url = 'https://example.com/ElectriCAD-Setup-2.0.0.exe';
    const s = await make({ web: server({ json }) }).up.check();
    assert.equal(s.phase, 'available'); assert.equal(s.canInstall, false);
  },
  'a copied folder is told about the release but cannot install it': async () => {
    const { up } = make({ kind: 'manual' });
    assert.equal((await up.check()).canInstall, false);
    await assert.rejects(up.download(), /no update/);
  },
  'a changed, short or mismatched download is deleted': async () => {
    const bad = Buffer.from(DATA); bad[100] ^= 1;
    const zeros = NAMES.map((n) => '0'.repeat(64) + '  ' + n).join('\n');
    for (const [web, why] of [[server({ data: bad }), /checksum/], [server({ data: DATA.subarray(0, 500) }), /early/],
      [server({ data: Buffer.concat([DATA, DATA]) }), /larger/], [server({ sums: zeros }), /do not agree/], [server({ sums: '' }), /do not agree/]]) {
      const { up, dataDir, spawned } = make({ web });
      await up.check();
      const s = await up.download();
      assert.equal(s.phase, 'available'); assert.match(s.error, why);
      assert.deepEqual(fs.readdirSync(path.join(dataDir, 'updates')), []);
      await assert.rejects(up.prepareInstall());
      assert.equal(up.applyOnQuit(), false); assert.equal(spawned.length, 0);
    }
  },
  'a stalled download gives up, and a stopped one stays on offer': async () => {
    const hang = (web) => async (url, o) => {
      if (!url.endsWith('.exe')) return web.fetch(url);
      return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); o.signal.addEventListener('abort', () => c.error(new Error('aborted'))); } }));
    };
    const a = make({ stallMs: 40, fetch: hang(server()) });
    await a.up.check();
    assert.match((await a.up.download()).error, /stalled/);
    const b = make({ fetch: hang(server()) });
    await b.up.check();
    const d = b.up.download();
    setTimeout(() => b.up.cancelDownload(), 30);
    const s = await d;
    assert.equal(s.phase, 'available'); assert.equal(s.error, null);
  },
  'an installed copy is updated in its own folder, only on request and only once': async () => {
    const { up, spawned } = make({ env: { SystemRoot: 'C:\\Windows', Path: 'C:\\x', AI_TOKEN: 'secret' } });
    await up.check(); await up.download();
    assert.equal(up.applyOnQuit(), false, 'an ordinary close installs nothing');
    await up.prepareInstall();
    assert.equal(up.applyOnQuit(), true); assert.equal(up.applyOnQuit(), false);
    assert.equal(spawned.length, 1);
    assert.deepEqual(spawned[0].args, ['--updated', '/S', '--force-run', '/D=C:\\My Apps\\ElectriCAD']);
    assert.equal(spawned[0].o.windowsVerbatimArguments, true);
    assert.deepEqual(Object.keys(spawned[0].o.env), ['SystemRoot', 'Path']);
  },
  'staying open calls the install off': async () => {
    const { up, spawned } = make();
    await up.check(); await up.download(); await up.prepareInstall();
    up.cancelInstall();
    assert.equal(up.applyOnQuit(), false); assert.equal(spawned.length, 0);
    assert.equal(up.state.phase, 'ready', 'it can be started again');
    assert.ok(!fs.existsSync(up.pendingFile));
  },
  'a download changed on disk is not run': async () => {
    const { up, spawned } = make();
    await up.check(); await up.download();
    fs.appendFileSync(up.file, 'x');
    await assert.rejects(up.prepareInstall(), /changed on disk/);
    assert.equal(up.applyOnQuit(), false); assert.equal(spawned.length, 0);
  },
  'a portable copy is handed to the swap helper only after the app has closed': async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ec portable ')); temps.push(home);
    const exe = path.join(home, 'My ElectriCAD.exe'); fs.writeFileSync(exe, 'old');
    const { up, spawned } = make({ kind: 'portable', env: { PORTABLE_EXECUTABLE_FILE: exe, PORTABLE_EXECUTABLE_DIR: home, KEEP: '1' } });
    await up.check(); await up.download(); await up.prepareInstall();
    assert.equal(fs.readFileSync(exe, 'utf8'), 'old', 'nothing is replaced while the app is open');
    const staged = exe + '.new';
    assert.equal(sha(fs.readFileSync(staged)), sha(DATA)); assert.equal(spawned.length, 0);
    up.applyOnQuit();
    const [{ file, args, o }] = spawned;
    assert.match(file, /^C:\\Windows\\System32\\cmd\.exe$/);
    assert.equal(o.windowsVerbatimArguments, true);
    assert.doesNotMatch(args.at(-1).slice(1, -1), /["%\r\n]/, 'the quoted script cannot end early');
    assert.ok(!args.join(' ').includes(home), 'paths are never part of the script');
    assert.deepEqual(o.env, { KEEP: '1', EC_UPDATE_EXE: exe, EC_UPDATE_NEW: staged,
      EC_UPDATE_OLD: path.join(home, 'My ElectriCAD (previous version).exe') });
  },
  'a portable copy that has been moved is reported before closing': async () => {
    const { up } = make({ kind: 'portable', env: { PORTABLE_EXECUTABLE_FILE: path.join(os.tmpdir(), 'no-such-folder', 'a.exe') } });
    await up.check(); await up.download();
    await assert.rejects(up.prepareInstall(), /could not be written/);
    assert.equal(up.installing, false);
  },
  'an update that did not take is reported on the next start, a good one is not': async () => {
    const { up, dataDir } = make();
    await up.check(); await up.download(); await up.prepareInstall(); up.applyOnQuit();
    const record = fs.readFileSync(up.pendingFile);
    const same = make({ dataDir }).up; same.startup();
    assert.match(same.state.failed, /2\.0\.0 did not finish/);
    fs.mkdirSync(path.dirname(up.pendingFile), { recursive: true }); fs.writeFileSync(up.pendingFile, record);
    const next = make({ dataDir, version: '2.0.0' }).up; next.startup();
    assert.equal(next.state.failed, undefined);
    assert.ok(!fs.existsSync(path.join(dataDir, 'updates')), 'old downloads are cleared');
  }
};

(async () => {
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); console.log('  ok  ' + name); } catch (e) { failed++; console.error('FAIL  ' + name + ': ' + e.stack); }
  }
  for (const t of temps) fs.rmSync(t, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'updater checks passed');
  process.exitCode = failed ? 1 : 0;
})();
