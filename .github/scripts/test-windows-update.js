// Runs main/updater.js for real on a disposable Windows runner: 0.11.0 is
// installed (into a folder with spaces) and unpacked as a portable exe, both are
// updated to the build under test, and both must come back up as the new version.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { Readable } = require('stream');
const { Updater, LATEST } = require('../../main/updater.js');

if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted') throw new Error('Run this only on disposable GitHub-hosted runners.');
const [files, version] = [path.resolve(process.argv[2]), process.argv[3]];
const OLD = '0.11.0';
const OLD_FILES = {
  [`ElectriCAD-Setup-${OLD}.exe`]: '2a13914ac86b474fbc261c5246df5160ae4ed91a4d68fc6c86c2a974a14da76e',
  [`ElectriCAD-${OLD}-portable.exe`]: '3cf0ca5eece66699866978dbbc909839bd9a7d95ccc5626ef641ec549bd46589'
};
const temp = process.env.RUNNER_TEMP || os.tmpdir();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();
const quoted = (s) => "'" + s.replace(/'/g, "''") + "'";
const fileVersion = (exe) => ps(`(Get-Item -LiteralPath ${quoted(exe)}).VersionInfo.ProductVersion`).replace(/^(\d+\.\d+\.\d+)\.0$/, '$1');
const running = () => { const out = ps("@(Get-Process ElectriCAD -ErrorAction SilentlyContinue | ForEach-Object Path) -join '|'"); return out ? out.split('|') : []; };
const windows = () => Number(ps('@(Get-Process ElectriCAD -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count'));
async function until(what, ok, seconds = 180) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1500)) if (await ok()) { console.log('ok: ' + what); return; }
  throw new Error('Timed out waiting: ' + what);
}
async function closeAll() {
  spawnSync('taskkill', ['/IM', 'ElectriCAD.exe', '/F', '/T']);
  await until('every ElectriCAD process is gone', () => running().length === 0, 60);
}

// the release under test, served the way GitHub serves one
function feed() {
  const base = `https://github.com/KinodeLLC/electricad/releases/download/v${version}/`;
  const assets = fs.readdirSync(files).map((name) => ({ name, size: fs.statSync(path.join(files, name)).size, browser_download_url: base + name }));
  return async (url) => {
    if (url === LATEST) return Response.json({ tag_name: 'v' + version, body: '', assets });
    const file = path.join(files, path.basename(new URL(url).pathname));
    return new Response(Readable.toWeb(fs.createReadStream(file)));
  };
}
async function update(env, execPath, kind) {
  const up = new Updater({ version: OLD, packaged: true, execPath, env, fetch: feed(), dataDir: fs.mkdtempSync(path.join(temp, 'update data ')) });
  if (up.kind !== kind) throw new Error(`Recognised as ${up.kind}, not ${kind}`);
  await up.check();
  const s = await up.download();
  if (s.phase !== 'ready') throw new Error('Download: ' + JSON.stringify(s));
  await up.prepareInstall();
  return up;
}

(async () => {
  for (const [name, sha] of Object.entries(OLD_FILES)) {
    const r = await fetch(`https://github.com/KinodeLLC/electricad/releases/download/v${OLD}/${name}`);
    const data = Buffer.from(await r.arrayBuffer());
    if (crypto.createHash('sha256').update(data).digest('hex') !== sha) throw new Error('Baseline checksum: ' + name);
    fs.writeFileSync(path.join(temp, name), data);
  }

  // installed copy, with an oversized environment like the one that crashed an installer
  const dir = path.join(temp, 'My Apps', 'ElectriCAD'), app = path.join(dir, 'ElectriCAD.exe');
  const first = spawnSync(path.join(temp, `ElectriCAD-Setup-${OLD}.exe`), ['/S', '/D=' + dir], { windowsVerbatimArguments: true });
  if (first.status !== 0 || fileVersion(app) !== OLD) throw new Error('Baseline install failed: ' + first.status);
  const big = { ...process.env };
  for (let i = 0; i < 6; i++) big['ELECTRICAD_TEST_' + i] = 'x'.repeat(4000);
  const setup = await update(big, app, 'setup');
  if (!setup.applyOnQuit()) throw new Error('The installer was not started');
  await until('the installed copy is ' + version, () => fs.existsSync(app) && fileVersion(app) === version);
  await until('the updated copy opened its window', () => running().includes(app) && windows() > 0);
  await closeAll();

  // portable copy: replaced while its own exe is still running
  const home = path.join(temp, 'USB stick'), exe = path.join(home, 'ElectriCAD.exe');
  fs.mkdirSync(home);
  fs.copyFileSync(path.join(temp, `ElectriCAD-${OLD}-portable.exe`), exe);
  spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
  await until('the old portable copy opened its window', () => windows() > 0);
  const portable = await update({ ...process.env, PORTABLE_EXECUTABLE_FILE: exe }, path.join(temp, 'x', 'ElectriCAD.exe'), 'portable');
  // the app itself is gone by the time applyOnQuit finishes; its unpacking stub may not be
  const inner = running().filter((p) => p !== exe);
  if (!running().includes(exe) || !inner.length) throw new Error('Expected the stub and the app to be running: ' + running());
  ps(`Get-Process ElectriCAD | Where-Object { $_.Path -ne ${quoted(exe)} } | Stop-Process -Force`);
  if (!portable.applyOnQuit()) throw new Error('The swap was not started');
  await until('the portable exe is ' + version, () => fs.existsSync(exe) && fileVersion(exe) === version);
  if (fileVersion(path.join(home, 'ElectriCAD (previous version).exe')) !== OLD) throw new Error('The previous portable exe was not kept');
  await until('the new portable copy opened its window', () => {
    const p = running().find((x) => x !== exe && !inner.includes(x));
    return !!p && fileVersion(p) === version && windows() > 0;
  });
  await closeAll();
  console.log('update checks passed');
})().catch((e) => { console.error(e); process.exitCode = 1; });
