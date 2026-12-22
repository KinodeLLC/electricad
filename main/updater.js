// Updates from the public GitHub releases of KinodeLLC/electricad.
// Checking only reads the latest release. Nothing is downloaded until the user
// asks, a download is checked against the release's published SHA-256 before it
// can run, and it is put in place only after the window has closed normally, so
// the unsaved-work prompt always comes first.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { spawn } = require('child_process');

const REPO = 'KinodeLLC/electricad';
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPO}/releases/download/`.toLowerCase();
const MAX_BYTES = 1024 * 1024 * 1024;
const STALL_MS = 60000;

// three plain numbers only: a pre-release or odd tag is never offered
function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
  return m ? m.slice(1).map(Number) : null;
}
function isNewer(candidate, current) {
  const a = parseVersion(candidate), b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// 'setup' = installed by the Setup exe, 'portable' = the single-file exe,
// 'manual' = anything that cannot be replaced safely (source checkout, a copied folder)
function installKind({ platform, packaged, execPath, env, exists = fs.existsSync }) {
  if (platform !== 'win32' || !packaged) return 'manual';
  if (env.PORTABLE_EXECUTABLE_FILE) return 'portable';
  const p = path.win32;
  return exists(p.join(p.dirname(execPath), 'Uninstall ElectriCAD.exe')) ? 'setup' : 'manual';
}

function assetName(kind, version) {
  if (kind === 'setup') return `ElectriCAD-Setup-${version}.exe`;
  if (kind === 'portable') return `ElectriCAD-${version}-portable.exe`;
  return null;
}

// "<sha256>  <file name>" per line, as sha256sum writes it
function checksumFor(text, name) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line);
    if (m && m[2] === name) return m[1].toLowerCase();
  }
  return null;
}

function readRelease(json, kind) {
  const parts = parseVersion(json && json.tag_name);
  if (!parts || json.draft || json.prerelease) throw new Error('GitHub sent a release this version cannot read.');
  const version = parts.join('.');
  const find = (name) => {
    const a = (Array.isArray(json.assets) ? json.assets : []).find((x) => x && x.name === name);
    return a && String(a.browser_download_url || '').toLowerCase().startsWith(DOWNLOADS) ? a : null;
  };
  const name = assetName(kind, version);
  const file = name && find(name);
  const sums = find('SHA256.txt');
  const digest = file && /^sha256:([0-9a-f]{64})$/i.exec(file.digest || '');
  return {
    version,
    notes: String(json.body || '').slice(0, 20000),
    asset: file && sums && file.size > 0 && file.size <= MAX_BYTES
      ? { name, url: file.browser_download_url, size: file.size, sumsUrl: sums.browser_download_url,
        digest: digest ? digest[1].toLowerCase() : null }
      : null
  };
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')));
  });
}

// The installer gets only the standard Windows variables: a very large or odd
// environment has crashed it before.
const WINDOWS_VARS = new Set(['SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'PATH', 'PATHEXT', 'TEMP', 'TMP',
  'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'ALLUSERSPROFILE', 'PUBLIC',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)',
  'COMMONPROGRAMW6432', 'USERNAME', 'USERDOMAIN', 'COMPUTERNAME', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS']);
const installerEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => WINDOWS_VARS.has(k.toUpperCase())));
const portableEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) =>
  !/^PORTABLE_EXECUTABLE_/i.test(k) && k.toUpperCase() !== 'ELECTRON_RUN_AS_NODE'));

const portablePaths = (exe) => ({
  staged: exe + '.new',
  previous: path.join(path.dirname(exe), path.basename(exe, path.extname(exe)) + ' (previous version)' + path.extname(exe))
});

// Paths come in through the environment, never as script text. If the swap fails the
// old exe is put back and opened, and it reports that the update did not finish.
// It is passed inside one pair of double quotes, so it must not contain any.
const SWAP = [
  '$exe = $env:EC_UPDATE_EXE; $new = $env:EC_UPDATE_NEW; $old = $env:EC_UPDATE_OLD;',
  'Remove-Item Env:EC_UPDATE_EXE, Env:EC_UPDATE_NEW, Env:EC_UPDATE_OLD;',
  'for ($i = 0; $i -lt 240; $i++) { try {',
  "[IO.File]::Open($exe, 'Open', 'Read', 'None').Close();",
  'Move-Item -LiteralPath $exe -Destination $old -Force -ErrorAction Stop;',
  'try { [IO.File]::Move($new, $exe) } catch { [IO.File]::Move($old, $exe) };',
  'break } catch { Start-Sleep -Milliseconds 500 } }',
  'if (Test-Path -LiteralPath $new) { Remove-Item -LiteralPath $new -Force };',
  'Start-Process -FilePath $exe'
].join(' ');

class Updater extends EventEmitter {
  constructor(opts) {
    super();
    this.o = { platform: process.platform, env: process.env, execPath: process.execPath, spawn, stallMs: STALL_MS, ...opts };
    this.dir = path.join(this.o.dataDir, 'updates');
    this.pendingFile = path.join(this.dir, 'pending.json');
    this.kind = this.o.kind || installKind(this.o);
    this.release = null;
    this.file = null;       // verified download
    this.sha = null;
    this.installing = false;
    this.lastCheck = 0;
    this.state = { phase: 'idle', current: this.o.version, kind: this.kind, page: RELEASES_PAGE };
  }

  set(patch) {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.state);
    return this.state;
  }

  // Runs once at startup: reports an update that did not take, and clears old downloads.
  startup() {
    let pending = null;
    try { pending = JSON.parse(fs.readFileSync(this.pendingFile, 'utf8')); } catch (e) { /* none */ }
    try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch (e) { /* still in use; next time */ }
    if (this.kind === 'portable') try { fs.unlinkSync(portablePaths(this.o.env.PORTABLE_EXECUTABLE_FILE).staged); } catch (e) { /* none */ }
    if (pending && pending.from === this.o.version && parseVersion(pending.to)) {
      this.set({ failed: `The update to ${pending.to} did not finish, so this is still ${this.o.version}. Nothing was lost. ` +
        'Try again, or download it from the releases page.' });
    }
  }

  async getJson(url) {
    const r = await this.o.fetch(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ElectriCAD' },
      signal: AbortSignal.timeout(20000), cache: 'no-store' });
    if (r.status === 403 || r.status === 429) throw new Error('GitHub is limiting requests from this network. Try again in an hour.');
    if (!r.ok) throw new Error('GitHub answered ' + r.status + '.');
    return r.json();
  }

  check() {
    if (this.checking) return this.checking;
    if (['downloading', 'ready'].includes(this.state.phase)) return Promise.resolve(this.state);
    this.set({ phase: 'checking', error: null });
    this.checking = (async () => {
      try {
        const rel = readRelease(await this.getJson(LATEST), this.kind);
        this.lastCheck = Date.now();
        if (!isNewer(rel.version, this.o.version)) {
          this.release = null;
          return this.set({ phase: 'current', version: rel.version, failed: null });
        }
        this.release = rel;
        return this.set({ phase: 'available', version: rel.version, notes: rel.notes,
          size: rel.asset ? rel.asset.size : 0, canInstall: !!rel.asset });
      } catch (e) {
        const why = e.name === 'TimeoutError' ? 'GitHub did not answer in time.' : e.message;
        // an update that was already found stays on offer
        return this.set({ phase: this.release ? 'available' : 'error', error: why });
      } finally { this.checking = null; }
    })();
    return this.checking;
  }

  async download() {
    if (this.state.phase === 'ready' || this.state.phase === 'downloading') return this.state;
    const a = this.release && this.release.asset;
    if (!a) throw new Error('There is no update to download.');
    const ctl = new AbortController();
    this.abort = ctl;
    let stall = null, stalled = false, fh = null;
    const alive = () => { clearTimeout(stall); stall = setTimeout(() => { stalled = true; ctl.abort(); }, this.o.stallMs); };
    const file = path.join(this.dir, a.name), part = file + '.part';
    this.set({ phase: 'downloading', received: 0, error: null });
    try {
      alive();
      await fs.promises.mkdir(this.dir, { recursive: true });
      const sums = await this.o.fetch(a.sumsUrl, { signal: ctl.signal, cache: 'no-store' });
      if (!sums.ok) throw new Error('The checksum list could not be downloaded (' + sums.status + ').');
      const expected = checksumFor(await sums.text(), a.name);
      if (!expected || (a.digest && a.digest !== expected)) throw new Error('The published checksums for this release do not agree, so it was not downloaded.');
      const r = await this.o.fetch(a.url, { signal: ctl.signal });
      if (!r.ok || !r.body) throw new Error('The download was refused (' + r.status + ').');
      fh = await fs.promises.open(part, 'w');
      const hash = crypto.createHash('sha256'), reader = r.body.getReader();
      let received = 0, told = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        received += value.length;
        if (received > a.size) { ctl.abort(); throw new Error('The download is larger than the published file.'); }
        hash.update(value);
        await fh.writeFile(value);
        if (Date.now() - told > 250) { told = Date.now(); this.set({ received }); }
      }
      await fh.close(); fh = null;
      if (received !== a.size) throw new Error('The download stopped early.');
      if (hash.digest('hex') !== expected) throw new Error('The download does not match its published checksum, so it was deleted.');
      await fs.promises.rename(part, file);
      this.file = file; this.sha = expected;
      return this.set({ phase: 'ready', received });
    } catch (e) {
      if (fh) await fh.close().catch(() => {});
      await fs.promises.unlink(part).catch(() => {});
      if (ctl.signal.aborted && this.canceled) return this.set({ phase: 'available', error: null });
      return this.set({ phase: 'available', error: stalled ? 'The download stalled. Check the connection and try again.' : e.message });
    } finally { clearTimeout(stall); this.abort = null; this.canceled = false; }
  }

  cancelDownload() {
    if (this.abort) { this.canceled = true; this.abort.abort(); }
  }

  // Everything that can fail is tried here, while the app is still open.
  async prepareInstall() {
    if (this.state.phase !== 'ready') throw new Error('The update has not been downloaded.');
    if (await hashFile(this.file).catch(() => null) !== this.sha) {
      await fs.promises.unlink(this.file).catch(() => {});
      this.set({ phase: 'available' });
      throw new Error('The downloaded update has changed on disk. Download it again.');
    }
    if (this.kind === 'portable') {
      const exe = this.o.env.PORTABLE_EXECUTABLE_FILE, { staged } = portablePaths(exe);
      try {
        await fs.promises.access(exe);
        await fs.promises.copyFile(this.file, staged);
        if (await hashFile(staged) !== this.sha) throw new Error('the copy is damaged');
      } catch (e) {
        await fs.promises.unlink(staged).catch(() => {});
        throw new Error(`The new version could not be written next to ${exe} (${e.code || e.message}).`);
      }
    }
    await fs.promises.writeFile(this.pendingFile, JSON.stringify({ from: this.o.version, to: this.state.version }));
    this.installing = true;
  }

  cancelInstall() {
    if (!this.installing) return;
    this.installing = false;
    try { fs.unlinkSync(this.pendingFile); } catch (e) { /* gone */ }
    if (this.kind === 'portable') try { fs.unlinkSync(portablePaths(this.o.env.PORTABLE_EXECUTABLE_FILE).staged); } catch (e) { /* gone */ }
  }

  // Called as the app exits, after every window has closed.
  applyOnQuit() {
    if (!this.installing) return false;
    this.installing = false;
    const run = (file, args, opts) => {
      const child = this.o.spawn(file, args, { detached: true, stdio: 'ignore', ...opts });
      child.on('error', () => {});   // reported on the next start through pending.json
      child.unref();
    };
    if (this.kind === 'setup') {
      // /D names this copy's own folder. It must come last and unquoted, even with spaces.
      const dir = path.win32.dirname(this.o.execPath);
      run(this.file, ['--updated', '/S', '--force-run', '/D=' + dir],
        { windowsVerbatimArguments: true, env: installerEnv(this.o.env), cwd: this.dir });
      return true;
    }
    // The portable exe keeps itself open until it has cleaned up after the app, so a
    // hidden helper waits for that and then swaps the files. The name stays the same
    // so shortcuts and pins keep working, and the old version stays next to it.
    const exe = this.o.env.PORTABLE_EXECUTABLE_FILE, { staged, previous } = portablePaths(exe);
    const env = { ...portableEnv(this.o.env), EC_UPDATE_EXE: exe, EC_UPDATE_NEW: staged, EC_UPDATE_OLD: previous };
    const system = path.win32.join(env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows', 'System32');
    const powershell = path.win32.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // PowerShell quits at once when it is started detached, because it then has no
    // console. "start" gives it one of its own, minimised and then hidden.
    run(path.win32.join(system, 'cmd.exe'), ['/d', '/c', 'start', '""', '/min', `"${powershell}"`,
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `"${SWAP}"`],
    { env, windowsHide: true, windowsVerbatimArguments: true, cwd: path.dirname(exe) });
    return true;
  }
}

module.exports = { Updater, parseVersion, isNewer, installKind, assetName, checksumFor, readRelease,
  installerEnv, portableEnv, portablePaths, LATEST, RELEASES_PAGE };
