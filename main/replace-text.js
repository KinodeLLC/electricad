// Read a preview revision, then replace it only if that exact file is still
// present. The project-wide operation must never rewrite the preview bytes.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

function revision(s) {
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
}

function readForReplace(file) {
  const s = fs.lstatSync(file, { bigint: true });
  if (!s.isFile() || s.nlink !== 1n) return null;
  const stamp = revision(s);
  const bytes = fs.readFileSync(file);
  if (revision(fs.lstatSync(file, { bigint: true })) !== stamp) return null;
  const text = bytes.toString('utf8');
  if (!bytes.equals(Buffer.from(text, 'utf8'))) return null;
  return { stamp, text, mode: Number(s.mode & 0o777n) };
}

function replaceIfUnchanged(file, expected, text, next, snapshot) {
  const initial = readForReplace(file);
  if (!initial || initial.stamp !== expected || initial.text !== text) return false;
  const tmp = file + '.' + randomUUID() + '.electricad-tmp';
  const fd = fs.openSync(tmp, 'wx', initial.mode);
  try {
    try { fs.writeFileSync(fd, next, 'utf8'); }
    finally { fs.closeSync(fd); }
    fs.chmodSync(tmp, initial.mode);
    const latest = readForReplace(file);
    if (!latest || latest.stamp !== expected || latest.text !== text) return false;
    // No fallback to a direct write if atomic replacement fails.
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* it has already been renamed or removed */ }
  }
  try {
    snapshot(file, text);
    snapshot(file, next);
  } catch { /* history remains best-effort, as for an ordinary save */ }
  return true;
}

module.exports = { readForReplace, replaceIfUnchanged };
