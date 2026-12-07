// Read-only firmware and project inspection. Input paths come from file/folder pickers.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_IMAGE = 64 * 1024 * 1024;
const SKIP = new Set(['.git', 'node_modules', 'build', '.electricad-build', 'dist', '__pycache__']);

function imageBuffer(file) {
  const p = path.resolve(String(file || ''));
  const stat = fs.statSync(p);
  if (!stat.isFile()) throw new Error('Choose a firmware file.');
  if (stat.size > MAX_IMAGE) throw new Error('Image is larger than the 64 MiB inspection limit.');
  return { path: p, bytes: fs.readFileSync(p), size: stat.size };
}

function formatOf(file, bytes) {
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes.toString('ascii', 1, 4) === 'ELF') return 'ELF';
  if (bytes.length >= 512 && bytes.length % 512 === 0 && bytes.readUInt32LE(0) === 0x0a324655) return 'UF2';
  const sample = bytes.subarray(0, Math.min(bytes.length, 4096)).toString('ascii').trimStart();
  if (sample.startsWith(':') && /^:[0-9A-Fa-f]{10,}/m.test(sample)) return 'Intel HEX';
  const ext = path.extname(file).toLowerCase();
  if (ext === '.hex' || ext === '.ihex') return 'Intel HEX';
  return 'raw binary';
}

function parseHex(bytes) {
  const lines = bytes.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  let base = 0, eof = false, dataBytes = 0, startAddress = null, endAddress = null;
  let records = 0, badChecksums = 0, invalidRecords = 0, afterEof = 0;
  const ranges = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    records++;
    if (eof) { afterEof++; continue; }
    if (!/^:[0-9A-Fa-f]+$/.test(line) || line.length < 11 || line.length % 2 !== 1) { invalidRecords++; continue; }
    const record = Buffer.from(line.slice(1), 'hex');
    const len = record[0];
    if (record.length !== len + 5) { invalidRecords++; continue; }
    if (record.reduce((sum, b) => (sum + b) & 255, 0) !== 0) badChecksums++;
    const offset = record.readUInt16BE(1), kind = record[3];
    if (kind === 0) {
      const begin = base + offset, end = begin + len;
      if (end > 0x100000000) { invalidRecords++; continue; }
      if (len) {
        ranges.push({ start: begin, end });
        startAddress = startAddress === null ? begin : Math.min(startAddress, begin);
        endAddress = endAddress === null ? end : Math.max(endAddress, end);
        dataBytes += len;
      }
    } else if (kind === 1) {
      if (len !== 0) invalidRecords++;
      eof = true;
    } else if (kind === 2 && len === 2) {
      base = record.readUInt16BE(4) << 4;
    } else if (kind === 4 && len === 2) {
      base = record.readUInt16BE(4) * 0x10000;
    } else if (kind === 3 && len === 4) {
      // Start segment address is metadata, not image data.
    } else if (kind === 5 && len === 4) {
      // Start linear address is metadata, not image data.
    } else invalidRecords++;
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const gaps = [];
  let cursor = null, overlaps = 0;
  for (const range of ranges) {
    if (cursor !== null && range.start > cursor) gaps.push({ start: cursor, end: range.start, bytes: range.start - cursor });
    if (cursor !== null && range.start < cursor) overlaps++;
    cursor = cursor === null ? range.end : Math.max(cursor, range.end);
  }
  return { valid: invalidRecords === 0 && badChecksums === 0 && afterEof === 0 && eof,
    records, dataBytes, startAddress, endAddress, badChecksums, invalidRecords,
    afterEof, eof, overlaps, gaps: gaps.slice(0, 100), gapCount: gaps.length };
}

function uf2Info(bytes) {
  let blocks = 0, payloadBytes = 0, startAddress = null, endAddress = null, invalidBlocks = 0;
  for (let i = 0; i < bytes.length; i += 512) {
    if (bytes.readUInt32LE(i) !== 0x0a324655 || bytes.readUInt32LE(i + 4) !== 0x9e5d5157 ||
        bytes.readUInt32LE(i + 508) !== 0x0ab16f30) { invalidBlocks++; continue; }
    const address = bytes.readUInt32LE(i + 12), size = bytes.readUInt32LE(i + 16);
    if (size > 476) { invalidBlocks++; continue; }
    blocks++; payloadBytes += size;
    startAddress = startAddress === null ? address : Math.min(startAddress, address);
    endAddress = endAddress === null ? address + size : Math.max(endAddress, address + size);
  }
  return { valid: invalidBlocks === 0, blocks, payloadBytes, startAddress, endAddress, invalidBlocks };
}

function elfInfo(bytes) {
  const bits = bytes[4] === 1 ? 32 : bytes[4] === 2 ? 64 : null;
  const endian = bytes[5] === 1 ? 'little' : bytes[5] === 2 ? 'big' : null;
  return { bits, endian, machine: bytes.length >= 20 ? (endian === 'big' ? bytes.readUInt16BE(18) : bytes.readUInt16LE(18)) : null };
}

function firmware(file) {
  const image = imageBuffer(file);
  const format = formatOf(image.path, image.bytes);
  const result = { file: image.path, format, size: image.size,
    sha256: crypto.createHash('sha256').update(image.bytes).digest('hex') };
  if (format === 'Intel HEX') result.hex = parseHex(image.bytes);
  else if (format === 'UF2') result.uf2 = uf2Info(image.bytes);
  else if (format === 'ELF') result.elf = elfInfo(image.bytes);
  return result;
}

function compare(fileA, fileB) {
  const a = imageBuffer(fileA), b = imageBuffer(fileB);
  const common = Math.min(a.size, b.size);
  let changedBytes = Math.abs(a.size - b.size), firstDifference = null;
  for (let i = 0; i < common; i++) {
    if (a.bytes[i] !== b.bytes[i]) {
      changedBytes++;
      if (firstDifference === null) firstDifference = i;
    }
  }
  if (firstDifference === null && a.size !== b.size) firstDifference = common;
  return { fileA: a.path, fileB: b.path, identical: changedBytes === 0,
    sizeA: a.size, sizeB: b.size, changedBytes, firstDifference,
    sha256A: crypto.createHash('sha256').update(a.bytes).digest('hex'),
    sha256B: crypto.createHash('sha256').update(b.bytes).digest('hex') };
}

function project(dir) {
  const root = path.resolve(String(dir || ''));
  if (!fs.statSync(root).isDirectory()) throw new Error('Choose a project folder.');
  const manifestPath = ['electricad.json', 'pinode.json'].map((n) => path.join(root, n)).find(fs.existsSync);
  let manifest = null;
  if (manifestPath) {
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
    catch (_) { throw new Error('The project manifest is not valid JSON.'); }
  }
  const counts = {}, issues = [], files = [];
  let totalBytes = 0, truncated = false;
  const walk = (folder) => {
    if (files.length >= 5000) { truncated = true; return; }
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const stat = fs.statSync(full), ext = path.extname(entry.name).toLowerCase() || '(none)';
        counts[ext] = (counts[ext] || 0) + 1;
        totalBytes += stat.size;
        files.push(path.relative(root, full));
      }
      if (files.length >= 5000) { truncated = true; return; }
    }
  };
  walk(root);
  if (!manifestPath) issues.push('No electricad.json manifest; opening the folder in ElectriCAD can create one.');
  if (!files.some((f) => /\.(ino|py|cpp|c|h)$/i.test(f))) issues.push('No source code file found.');
  if (manifest && manifest.type === 'arduino' && !manifest.fqbn) issues.push('No Arduino board is selected in the manifest.');
  if (truncated) issues.push('File inventory stopped at 5,000 files.');
  return { dir: root, manifest: manifestPath ? path.basename(manifestPath) : null,
    name: manifest && manifest.name || path.basename(root), type: manifest && manifest.type || null,
    fqbn: manifest && manifest.fqbn || null, fileCount: files.length, totalBytes,
    extensions: counts, issues, truncated };
}

module.exports = { firmware, compare, project, parseHex, formatOf };
