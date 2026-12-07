'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

function endpoint(address, suffix) {
  const url = new URL(String(address || ''));
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password)
    throw new Error('Enter the OctoPrint server URL, starting with http:// or https://');
  url.search = ''; url.hash = '';
  url.pathname = url.pathname.replace(/\/+$/, '') + suffix;
  return url.toString();
}
async function connect(address, apiKey, request = fetch) {
  if (!String(apiKey || '').trim()) throw new Error('Enter your OctoPrint API key');
  const response = await request(endpoint(address, '/api/version'), {
    headers: { 'X-Api-Key': String(apiKey).trim() }, signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`OctoPrint connection failed (HTTP ${response.status})`);
  const data = await response.json();
  return { server: data.server || data.text || 'OctoPrint' };
}
async function uploadGcode({ address, apiKey, file, start = false }, request = fetch) {
  if (!/\.(gcode|gco|g)$/i.test(String(file || ''))) throw new Error('Choose sliced G-code, not an STL model');
  if (!String(apiKey || '').trim()) throw new Error('Enter your OctoPrint API key');
  const info = await fs.stat(file);
  if (!info.isFile() || !info.size || info.size > 100 * 1024 * 1024) throw new Error('G-code must be a file under 100 MiB');
  const data = await fs.readFile(file);
  const form = new FormData();
  form.set('file', new Blob([data], { type: 'application/octet-stream' }), path.basename(file));
  form.set('select', 'true');
  form.set('print', start ? 'true' : 'false');
  const response = await request(endpoint(address, '/api/files/local'), {
    method: 'POST', headers: { 'X-Api-Key': String(apiKey).trim() }, body: form,
    signal: AbortSignal.timeout(120000)
  });
  if (!response.ok) throw new Error(`OctoPrint upload failed (HTTP ${response.status})`);
  const result = await response.json();
  return { name: path.basename(file), uploaded: true, started: !!result.effectivePrint,
    selected: !!result.effectiveSelect, processing: result.done === false };
}
module.exports = { endpoint, connect, uploadGcode };
