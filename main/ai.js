// Native AI: bring your own key or point at local Ollama.
// The differentiator is context — the model sees the code AND the hardware:
// live pin snapshot, serial tail, last build diagnostics, board identity.
// Streaming via the provider's SSE, re-emitted to the renderer in chunks.
const settings = require('./settings');
const { INSTRUCTIONS: CHANGE_FORMAT } = require('../renderer/copilot.js');
const { INSTRUCTIONS: DESIGN_FORMAT } = require('../renderer/cad/model.js');
const { spawn } = require('child_process');

let inflight = null;

// These services expose the same chat-completions shape. The user supplies
// their own key; a consumer chat subscription is not an API credential.
const API_ENDPOINTS = Object.freeze({
  openai: { url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  xai: { url: 'https://api.x.ai/v1', model: 'grok-4' },
  mistral: { url: 'https://api.mistral.ai/v1', model: 'mistral-small-latest' },
  groq: { url: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  openrouter: { url: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  ollama: { url: 'http://127.0.0.1:11434/v1', model: 'llama3.1' }
});

const SYSTEM = `You are ElectriCAD's built-in hardware copilot, embedded in an IDE for Arduino and Raspberry Pi.
You can see the user's code, their board, LIVE pin states sampled from the physical hardware, recent serial output, and compiler diagnostics.
Ground every answer in that telemetry when it is present — it is the actual state of the physical board, more trustworthy than assumptions from code.
Pin state legend: mode in/out/pwm, level 0/1, pwm 0-255 duty. Analog values are raw ADC counts.
Be concrete and terse. When writing code, write complete working sketches or complete functions, not fragments. When diagnosing, name the exact pin and the exact line.
You can also see the wiring canvas: every part with its values and ports, every wire, and when the simulator runs, real currents, warnings and any parts that overheated or failed (with the numbers). Use those numbers.

${CHANGE_FORMAT}`;

function contextBlock(ctx) {
  const parts = [];
  if (ctx.design3d) parts.push(`${DESIGN_FORMAT}\n\nTHE 3D DESIGN NOW:\n${String(ctx.design3d).slice(0, 30000)}`);
  if (ctx.board) parts.push(`Board: ${ctx.board}`);
  if (ctx.fileName) parts.push(`Open file: ${ctx.fileName}\n\`\`\`\n${(ctx.code || '').slice(0, 24000)}\n\`\`\``);
  if (ctx.pins && ctx.pins.length) {
    const live = ctx.pins.map((p) =>
      `pin ${p.label || p.pin}: ${p.mode}${p.mode === 'pwm' ? ' duty=' + p.pwm : ''} level=${p.level}`).join('; ');
    parts.push(`LIVE pin states (right now, from hardware): ${live}`);
  }
  if (ctx.analog && ctx.analog.length) parts.push(`Analog reads: ${ctx.analog.map((v, i) => 'A' + i + '=' + v).join(' ')}`);
  if (ctx.serialTail) parts.push(`Recent serial output:\n${ctx.serialTail.slice(-4000)}`);
  if (ctx.diagnostics && ctx.diagnostics.length) {
    parts.push('Compiler diagnostics:\n' + ctx.diagnostics.map((d) =>
      `${d.severity} ${d.file}:${d.line}:${d.col} ${d.message}`).join('\n'));
  }
  if (ctx.selection) parts.push(`Selected code:\n${String(ctx.selection).slice(0, 4000)}`);
  if (ctx.memory) parts.push(`Compile memory usage: ${JSON.stringify(ctx.memory).slice(0, 1000)}`);
  if (ctx.i2c && ctx.i2c.length) parts.push(`I2C devices: ${ctx.i2c.join(', ')}`);
  if (ctx.debug) parts.push(`Debugger state:\n${JSON.stringify(ctx.debug).slice(0, 6000)}`);
  if (ctx.circuit) parts.push(`WIRING CANVAS AND SIMULATOR:\n${String(ctx.circuit).slice(0, 14000)}`);
  if (ctx.pinCheck && (ctx.pinCheck.inCodeNotWired.length || ctx.pinCheck.wiredNotInCode.length)) {
    parts.push(`Pin cross-check: used in code but not wired: ${ctx.pinCheck.inCodeNotWired.join(', ') || 'none'}; wired but unused in code: ${ctx.pinCheck.wiredNotInCode.join(', ') || 'none'}`);
  }
  if (ctx.pcb) parts.push(`PCB: ${ctx.pcb.parts} parts, ${ctx.pcb.nets} nets, ${ctx.pcb.unrouted} unrouted connections.\nDesign-rule results:\n${(ctx.pcb.drc || []).join('\n') || 'none'}`);
  // keep the whole workspace under a size every provider accepts
  let out = parts.join('\n\n');
  if (out.length > MAX_CONTEXT) out = out.slice(0, MAX_CONTEXT) + '\n… (workspace context truncated to fit)';
  return out;
}

// long chats would resend everything forever; keep the recent turns (the
// live workspace context is re-attached fresh on every request anyway)
const MAX_TURNS = 24;
// ~25k tokens of workspace: plenty for a sketch plus the canvas, and small
// enough for local models and the cheaper hosted ones
const MAX_CONTEXT = 100000;
function trimHistory(messages) {
  const clean = (messages || []).filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content);
  let out = clean.slice(-MAX_TURNS);
  while (out.length && out[0].role !== 'user') out = out.slice(1);
  return out;
}

async function chat({ messages, context, images }, onChunk) {
  const cfg = settings.get('ai') || {};
  messages = trimHistory(messages);
  if (!messages.length) return { ok: false, error: 'Nothing to send.' };
  if (cfg.provider === 'anthropic' && !cfg.apiKey) {
    return { ok: false, error: 'No Anthropic API key yet — add one in Settings (⚙) → AI API key, or switch the provider to Ollama for a local model.' };
  }
  if (cfg.provider === 'gemini' && !cfg.apiKey)
    return { ok: false, error: 'Add a Gemini API key in Settings → AI.' };
  if (API_ENDPOINTS[cfg.provider] && cfg.provider !== 'ollama' && !cfg.apiKey)
    return { ok: false, error: 'Add a ' + cfg.provider + ' API key in Settings → AI.' };
  // pictures go with the last question only; they are never stored in the chat
  const pics = (Array.isArray(images) ? images : []).map((u) => /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(String(u))).filter(Boolean).slice(0, 4).map((m) => ({ type: m[1], data: m[2] }));
  if (pics.length && cfg.provider === 'codex') return { ok: false, error: 'The ChatGPT sign-in cannot look at pictures here. Choose another provider in Settings → AI, or describe it in words.' };
  if (pics.length) messages = messages.map((m, i) => (i === messages.length - 1 ? { ...m, pics } : m));
  const ctl = new AbortController();
  inflight = ctl;

  const sys = SYSTEM + (context ? '\n\n=== CURRENT WORKSPACE ===\n' + contextBlock(context) : '');
  try {
    if (cfg.provider === 'anthropic') return await anthropic(cfg, sys, messages, onChunk, ctl);
    if (cfg.provider === 'gemini') return await gemini(cfg, sys, messages, onChunk, ctl);
    if (cfg.provider === 'codex') return await codexSubscription(cfg, sys, messages, onChunk, ctl);
    return await openaiCompatible(cfg, sys, messages, onChunk, ctl); // openai | ollama | custom
  } catch (e) {
    if (e.name === 'AbortError') return { ok: false, aborted: true };
    return { ok: false, error: e.message };
  } finally {
    if (inflight === ctl) inflight = null;
  }
}

async function anthropic(cfg, system, messages, onChunk, ctl) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: ctl.signal,
    headers: {
      'content-type': 'application/json',
      'x-api-key': cfg.apiKey || '',
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: cfg.model || 'claude-opus-5-5',
      max_tokens: Number(cfg.maxTokens) || 16000,
      system,
      stream: true,
      messages: messages.map((m) => ({ role: m.role, content: m.pics ? [...m.pics.map((p) => ({ type: 'image', source: { type: 'base64', media_type: p.type, data: p.data } })), { type: 'text', text: m.content }] : m.content }))
    })
  });
  if (!res.ok) throw new Error('Anthropic API ' + res.status + ': ' + (await res.text()).slice(0, 300));
  let full = '', stop = null, streamErr = null;
  await readSse(res, (data) => {
    try {
      const j = JSON.parse(data);
      if (j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta' && j.delta.text) {
        full += j.delta.text;
        onChunk({ text: j.delta.text });
      } else if (j.type === 'message_delta' && j.delta && j.delta.stop_reason) {
        stop = j.delta.stop_reason;
      } else if (j.type === 'error') {
        streamErr = (j.error && j.error.message) || 'stream error';
      }
    } catch (e) {}
  }, ctl);
  if (streamErr && !full) throw new Error('Anthropic API: ' + streamErr);
  if (stop === 'max_tokens') {
    const note = '\n\n— (reply hit the length limit; ask me to continue)';
    full += note; onChunk({ text: note });
  } else if (stop === 'refusal' && !full) {
    full = 'The model declined this request.'; onChunk({ text: full });
  }
  return { ok: true, text: full };
}

async function gemini(cfg, system, messages, onChunk, ctl) {
  const model = encodeURIComponent(cfg.model || 'gemini-3.6-flash');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal: ctl.signal,
    headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [...(m.pics || []).map((p) => ({ inlineData: { mimeType: p.type, data: p.data } })), { text: m.content }] }))
    })
  });
  if (!res.ok) throw new Error('Gemini API ' + res.status + ': ' + (await res.text()).slice(0, 300));
  let full = '';
  await readSse(res, (data) => {
    try {
      const j = JSON.parse(data);
      const chunk = (j.candidates || []).flatMap((c) => (c.content && c.content.parts) || [])
        .map((p) => p.text || '').join('');
      if (chunk) { full += chunk; onChunk({ text: chunk }); }
    } catch (e) { /* ignore malformed stream events */ }
  }, ctl);
  return { ok: true, text: full };
}

// Codex CLI can use the user's own ChatGPT sign-in. It runs unmodified in a
// read-only sandbox with no project config, so this chat cannot edit files.
// The full conversation is supplied each turn; no CLI session is persisted.
function codexSubscription(cfg, system, messages, onChunk, ctl) {
  return new Promise((resolve, reject) => {
    const args = ['exec', '--json', '--ephemeral', '--ignore-user-config',
      '--skip-git-repo-check', '--sandbox', 'read-only'];
    if (cfg.model) args.push('--model', cfg.model);
    args.push('-');
    const cmd = process.platform === 'win32' ? 'codex.exe' : 'codex';
    const child = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const prompt = [system, '\n=== CHAT ===',
      ...messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`),
      '\nAnswer the last USER message. Do not use tools or modify files.'].join('\n\n');
    let buffer = '', full = '', error = '';
    const timeout = setTimeout(() => child.kill(), 180000);
    const abort = () => child.kill();
    ctl.signal.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (data) => {
      buffer += String(data);
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        let event;
        try { event = JSON.parse(line); } catch (e) { continue; }
        if (event.type === 'item.completed' && event.item && event.item.type === 'agent_message') {
          const next = String(event.item.text || '');
          const delta = next.startsWith(full) ? next.slice(full.length) : next;
          full = next;
          if (delta) onChunk({ text: delta });
        }
        if (event.type === 'turn.failed' && event.error) error = event.error.message || String(event.error);
      }
    });
    child.stderr.on('data', (data) => { error = (error + String(data)).slice(-1000); });
    child.on('error', (e) => { clearTimeout(timeout); ctl.signal.removeEventListener('abort', abort); reject(new Error('Codex CLI: ' + e.message)); });
    child.on('close', (code) => {
      clearTimeout(timeout);
      ctl.signal.removeEventListener('abort', abort);
      if (ctl.signal.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      if (code !== 0 || !full) return reject(new Error('Codex CLI: ' + (error.trim() || 'no response; sign in with codex login first')));
      resolve({ ok: true, text: full });
    });
    if (child.stdin) child.stdin.end(prompt);
  });
}

async function openaiCompatible(cfg, system, messages, onChunk, ctl) {
  const preset = API_ENDPOINTS[cfg.provider];
  const base = cfg.baseUrl || (preset && preset.url) || '';
  if (!base) throw new Error('No AI endpoint configured — set one in Settings → AI');
  const headers = { 'content-type': 'application/json' };
  if (cfg.apiKey) headers.authorization = 'Bearer ' + cfg.apiKey;
  const res = await fetch(base.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    signal: ctl.signal,
    headers,
    body: JSON.stringify({
      model: cfg.model || (preset && preset.model) || 'gpt-4o-mini',
      stream: true,
      messages: [{ role: 'system', content: system },
                 ...messages.map((m) => ({ role: m.role, content: m.pics ? [{ type: 'text', text: m.content }, ...m.pics.map((p) => ({ type: 'image_url', image_url: { url: `data:${p.type};base64,${p.data}` } }))] : m.content }))]
    })
  });
  if (!res.ok) throw new Error('AI endpoint ' + res.status + ': ' + (await res.text()).slice(0, 300));
  let full = '';
  await readSse(res, (data) => {
    if (data === '[DONE]') return;
    try {
      const j = JSON.parse(data);
      const t = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
      if (t) { full += t; onChunk({ text: t }); }
    } catch (e) {}
  }, ctl);
  return { ok: true, text: full };
}

async function readSse(res, onData, ctl) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done || ctl.signal.aborted) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line.startsWith('data:')) onData(line.slice(5).trim());
    }
  }
}

// the provider's own model list, so the picker always offers current names
async function listModels() {
  const cfg = settings.get('ai') || {};
  const p = cfg.provider;
  const timeout = AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined;
  try {
    if (p === 'anthropic') {
      if (!cfg.apiKey) return { ok: false, error: 'Add an Anthropic API key first.' };
      const r = await fetch('https://api.anthropic.com/v1/models?limit=100', { signal: timeout,
        headers: { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' } });
      if (!r.ok) throw new Error('Anthropic API ' + r.status);
      return { ok: true, models: ((await r.json()).data || []).map((m) => m.id) };
    }
    if (p === 'gemini') {
      if (!cfg.apiKey) return { ok: false, error: 'Add a Gemini API key first.' };
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { signal: timeout,
        headers: { 'x-goog-api-key': cfg.apiKey } });
      if (!r.ok) throw new Error('Gemini API ' + r.status);
      return { ok: true, models: ((await r.json()).models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => String(m.name).replace(/^models\//, '')) };
    }
    if (p === 'codex') return { ok: true, models: [] };
    const preset = API_ENDPOINTS[p];
    const base = (cfg.baseUrl || (preset && preset.url) || '').replace(/\/$/, '');
    if (!base) return { ok: false, error: 'Set the base URL first.' };
    if (p !== 'ollama' && !cfg.apiKey) return { ok: false, error: 'Add an API key first.' };
    const r = await fetch(base + '/models', { signal: timeout,
      headers: cfg.apiKey ? { authorization: 'Bearer ' + cfg.apiKey } : {} });
    if (!r.ok) throw new Error(p + ' API ' + r.status);
    const j = await r.json();
    return { ok: true, models: (j.data || j.models || []).map((m) => m.id || m.name).filter(Boolean).sort() };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// a tiny round trip that proves the key, model and network all work
async function test() {
  const t0 = Date.now();
  const r = await chat({ messages: [{ role: 'user', content: 'Reply with exactly: OK' }], context: null }, () => {});
  if (!r.ok) return r;
  return { ok: true, ms: Date.now() - t0, text: String(r.text || '').slice(0, 80) };
}

function abort() {
  if (inflight) inflight.abort();
  return true;
}

module.exports = { chat, abort, contextBlock, listModels, test, API_ENDPOINTS };
