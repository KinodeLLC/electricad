// Copy open editor buffers into a newly created project without changing their sources.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function safeFileName(name) {
  return path.basename(String(name || 'untitled.txt'))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'untitled.txt';
}

function inside(root, file) {
  if (!root || !path.isAbsolute(String(file || ''))) return null;
  const rel = path.relative(root, file);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  if (rel.split(path.sep).some((part) => ['.git', 'node_modules', 'build', '.electricad-build'].includes(part))) return null;
  return rel;
}

function uniqueFile(dir, name) {
  const parsed = path.parse(safeFileName(name));
  let out = path.join(dir, parsed.base), number = 2;
  while (entryExists(out)) out = path.join(dir, `${parsed.name}-${number++}${parsed.ext}`);
  return out;
}

function entryExists(target) {
  try { fs.lstatSync(target); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

function safeWrite(root, target, content) {
  const relative = path.relative(root, target);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw new Error('A session file points outside the new project.');
  const realRoot = fs.realpathSync(root);
  let parent = root;
  for (const part of path.dirname(relative).split(path.sep).filter((part) => part && part !== '.')) {
    parent = path.join(parent, part);
    if (!entryExists(parent)) fs.mkdirSync(parent);
    const stat = fs.lstatSync(parent);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error('A session file points through a link outside the new project.');
    const resolved = fs.realpathSync(parent), relParent = path.relative(realRoot, resolved);
    if (relParent === '..' || relParent.startsWith('..' + path.sep) || path.isAbsolute(relParent))
      throw new Error('A session file points through a link outside the new project.');
  }
  if (entryExists(target) && fs.lstatSync(target).isSymbolicLink())
    throw new Error('A session file points to a link.');
  const temporary = path.join(parent, `.electricad-session-${crypto.randomBytes(12).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temporary, target);
  } finally {
    if (entryExists(temporary)) fs.unlinkSync(temporary);
  }
}

function overlaySnapshots(sourceDir, targetDir, tabs) {
  if (!Array.isArray(tabs) || tabs.length > 200) throw new Error('Too many open files to save as one project.');
  const saved = [];
  const sourceName = sourceDir ? path.basename(sourceDir) + '.ino' : '';
  const targetName = path.basename(targetDir) + '.ino';
  for (const tab of tabs) {
    if (!tab || typeof tab.content !== 'string' || tab.content.length > 32 * 1024 * 1024)
      throw new Error('An open file is too large to copy into a project.');
    let relative = !tab.boardRead && inside(sourceDir, tab.path);
    if (relative && relative.toLowerCase() === sourceName.toLowerCase()) relative = targetName;
    let target = relative ? path.join(targetDir, relative) : uniqueFile(targetDir, tab.name);
    let content = tab.content;
    // Keep the new project loadable when a draft manifest is invalid JSON.
    if (relative && relative.toLowerCase() === 'electricad.json') {
      try { const m = JSON.parse(content); m.name = path.basename(targetDir); content = JSON.stringify(m, null, 2); }
      catch { target = uniqueFile(targetDir, 'electricad-draft.json'); }
    }
    safeWrite(targetDir, target, content);
    saved.push(path.relative(targetDir, target));
    if (tab.boardRead && tab.rawHex && /\.asm$/i.test(tab.name || '')) {
      const hex = uniqueFile(targetDir, tab.hexName || tab.name.replace(/\.asm$/i, '.hex'));
      safeWrite(targetDir, hex, tab.rawHex);
      saved.push(path.relative(targetDir, hex));
    }
  }
  return saved;
}

module.exports = { overlaySnapshots, safeFileName, inside };
