// Live debugging for board cores that expose Arduino CLI's GDB backend.
// A serial bootloader alone cannot halt a CPU or provide breakpoints.
const { EventEmitter } = require('events');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const arduino = require('./arduino');

const emitter = new EventEmitter();
let child = null;
let nextToken = 1;
let output = '';
let pending = new Map();
let state = { active: false, phase: 'idle', reason: '', frame: null, registers: [] };

function emit(update) {
  state = { ...state, ...update };
  emitter.emit('update', { ...state });
}

function flags(opts) {
  const args = ['-b', String(opts.fqbn || '')];
  if (opts.port) args.push('-p', String(opts.port));
  if (opts.programmer) args.push('-P', String(opts.programmer));
  return args;
}

async function check(opts = {}) {
  if (!opts.fqbn) return { supported: false, reason: 'Select a board first.' };
  await arduino.ensureCli();
  const args = ['--config-file', arduino.cliConfigPath(), 'debug', 'check', ...flags(opts), '--json'];
  return new Promise((resolve) => {
    execFile(arduino.cliPath(), args, { windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        let result = {};
        try { result = JSON.parse(stdout); } catch (e) { /* CLI may return a text error */ }
        resolve({
          supported: !error && result.debugging_supported === true,
          reason: error ? (String(stderr || error.message).trim().slice(-500))
            : result.debugging_supported ? ''
              : 'This board core and programmer do not provide a live debugger. Use a supported probe and board core.'
        });
      });
  });
}

function miField(line, name) {
  const match = new RegExp('(?:^|,)'+ name + '="((?:\\\\.|[^"])*)"').exec(line);
  if (!match) return '';
  return match[1].replace(/\\(["\\])/g, '$1').replace(/\\n/g, '\n');
}

function onLine(line) {
  if (!line || line === '(gdb)') return;
  const match = /^(\d+)?([\^*=+~@&])(.*)$/.exec(line);
  if (!match) { emit({ raw: line }); return; }
  const [, token, marker, body] = match;
  if (marker === '^' && token && pending.has(Number(token))) {
    const request = pending.get(Number(token));
    clearTimeout(request.timer);
    pending.delete(Number(token));
    if (body.startsWith('error')) request.reject(new Error(miField(body, 'msg') || body));
    else request.resolve(body);
  }
  if (marker === '*' && body.startsWith('stopped')) {
    emit({ phase: 'stopped', reason: miField(body, 'reason') || 'stopped',
      frame: { file: miField(body, 'fullname') || miField(body, 'file'),
        line: Number(miField(body, 'line')) || 0, function: miField(body, 'func') }, raw: line });
  } else if (marker === '*' && body.startsWith('running')) emit({ phase: 'running', reason: '', raw: line });
  else if (marker === '^' && body.startsWith('error')) emit({ raw: line, error: miField(body, 'msg') || body });
  else emit({ raw: line });
}

function receive(data) {
  output += String(data);
  let end;
  while ((end = output.indexOf('\n')) >= 0) {
    const line = output.slice(0, end).trim();
    output = output.slice(end + 1);
    onLine(line);
  }
}

function attach(proc, mode) {
  child = proc;
  output = '';
  nextToken = 1;
  emit({ active: true, mode, phase: 'starting', reason: '', frame: null, registers: [], error: '' });
  proc.stdout.on('data', receive);
  proc.stderr.on('data', (data) => emit({ raw: String(data).trim() }));
  proc.on('error', (error) => emit({ error: error.message, phase: 'error' }));
  proc.on('close', (code) => {
    if (child !== proc) return;
    child = null;
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Debugger exited.')); }
    pending.clear();
    emit({ active: false, phase: 'idle', reason: code ? 'Debugger exited (' + code + ')' : 'Debugger closed.' });
  });
  return { ok: true };
}

async function start(opts = {}) {
  if (child) throw new Error('A debug session is already running.');
  if (!opts.sketchDir || !fs.existsSync(opts.sketchDir)) throw new Error('Open a sketch first.');
  if (!opts.buildPath || !fs.existsSync(opts.buildPath)) throw new Error('Compile the sketch before debugging.');
  const support = await check(opts);
  if (!support.supported) return { ok: false, reason: support.reason };
  const args = ['--config-file', arduino.cliConfigPath(), 'debug',
    '--interpreter', 'mi2', '--build-path', opts.buildPath, ...flags(opts), opts.sketchDir];
  return attach(spawn(arduino.cliPath(), args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }), 'arduino-cli');
}

// An advanced route for vendors whose own probe server speaks GDB remote.
// The user provides a matching ELF, GDB executable and running server; this
// never guesses a target, opens a probe, or flashes anything.
async function startExternal(opts = {}) {
  if (child) throw new Error('A debug session is already running.');
  const gdbPath = String(opts.gdbPath || '');
  const elfPath = String(opts.elfPath || '');
  const target = String(opts.target || '');
  if (!fs.existsSync(gdbPath) || !fs.statSync(gdbPath).isFile() || !/gdb(?:\.exe)?$/i.test(path.basename(gdbPath)))
    throw new Error('Choose a GDB executable for the target architecture.');
  if (!fs.existsSync(elfPath) || !fs.statSync(elfPath).isFile() || !/\.elf$/i.test(elfPath))
    throw new Error('Choose the matching .elf build with debug symbols.');
  if (!/^(?:[\w.-]+|\[[0-9a-f:]+\]):\d{1,5}$/i.test(target))
    throw new Error('Enter the running GDB server as host:port.');
  attach(spawn(gdbPath, ['--interpreter=mi2', '--quiet', elfPath],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }), 'external-gdb');
  try {
    await sendMi('-target-select remote ' + miQuote(target));
    // The remote server may attach to a running target. Keep the phase
    // reported by GDB's async records until we observe an actual stop.
    if (state.phase === 'starting') emit({ phase: 'connected', reason: 'connected' });
    return { ok: true };
  } catch (error) {
    stop();
    throw error;
  }
}

function sendMi(command) {
  if (!child || !child.stdin || !child.stdin.writable) return Promise.reject(new Error('No debug session is running.'));
  const token = nextToken++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(token); reject(new Error('Debugger command timed out.')); }, 15000);
    pending.set(token, { resolve, reject, timer });
    child.stdin.write(token + command + '\n');
  });
}

function miQuote(value) {
  return '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, ' ') + '"';
}

function pairRegisters(namesResult, valuesResult) {
  const namesText = (String(namesResult).split('register-names=')[1] || '').split(']')[0];
  const names = [...namesText.matchAll(/"((?:\\.|[^"])*)"/g)].map((m) => m[1]);
  return [...String(valuesResult).matchAll(/\{number="(\d+)",value="((?:\\.|[^"])*)"/g)]
    .map((m) => ({ name: names[Number(m[1])] || 'r' + m[1], value: m[2] }));
}

async function command(op, args = {}) {
  const fixed = {
    continue: '-exec-continue', pause: '-exec-interrupt', next: '-exec-next',
    step: '-exec-step', finish: '-exec-finish',
    backtrace: '-stack-list-frames'
  };
  if (op === 'registers') {
    const names = await sendMi('-data-list-register-names');
    const values = await sendMi('-data-list-register-values x');
    const registers = pairRegisters(names, values);
    emit({ registers });
    return { ok: true, result: registers };
  }
  let cmd = fixed[op];
  if (op === 'break') {
    if (!args.file || !Number.isInteger(Number(args.line)) || Number(args.line) < 1)
      throw new Error('Select a source line for the breakpoint.');
    cmd = '-break-insert ' + miQuote(String(args.file) + ':' + Number(args.line));
  } else if (op === 'clearBreak') {
    if (!/^\d+$/.test(String(args.number))) throw new Error('Invalid breakpoint number.');
    cmd = '-break-delete ' + String(args.number);
  } else if (op === 'evaluate') {
    if (!args.expression) throw new Error('Enter an expression.');
    cmd = '-data-evaluate-expression ' + miQuote(args.expression);
  }
  if (!cmd) throw new Error('Unsupported debugger command.');
  const result = await sendMi(cmd);
  return { ok: true, result };
}

function stop() {
  if (!child) return { ok: true };
  const proc = child;
  try { proc.stdin.write('-gdb-exit\n'); } catch (e) { /* process may already be closing */ }
  setTimeout(() => { if (child === proc) proc.kill(); }, 1500);
  return { ok: true };
}

function status() { return { ...state }; }

module.exports = { on: emitter.on.bind(emitter), check, start, startExternal, command, stop, status, miField, pairRegisters };
