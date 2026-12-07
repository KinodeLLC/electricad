// Serial layer — MULTI-PORT. Every detected board can be open at once, each
// with its own parser; telemetry and monitor lines are tagged with the port
// they came from. Telemetry lines (~PN1|...) are demuxed to 'telemetry',
// I2C scan reports (~PNI|...) to 'i2c'; everything else flows to the serial
// monitor — batched every 40ms so a chatty sketch can't flood the UI with
// thousands of IPC messages a second.
const { EventEmitter } = require('events');
const fs = require('fs');
const telemetry = require('./telemetry');

let SerialPort = null, ReadlineParser = null;
try {
  ({ SerialPort } = require('serialport'));
  ({ ReadlineParser } = require('@serialport/parser-readline'));
} catch (e) { /* surfaced on open() */ }

const emitter = new EventEmitter();
const ports = new Map(); // path -> { port, baud, pending: [], timer }
const opening = new Map(); // path -> shared promise until the native open callback settles
const closing = new Map(); // path -> promise that settles after the OS handle closes

const FLUSH_MS = 40;
const MAX_PENDING = 2000; // lines buffered per flush before old ones are dropped

function rate(entry, direction, bytes, at = Date.now()) {
  const second = Math.floor(at / 1000);
  const buckets = entry.rateBuckets || (entry.rateBuckets = new Map());
  const bucket = buckets.get(second) || { rx: 0, tx: 0 };
  bucket[direction] += bytes;
  buckets.set(second, bucket);
  for (const key of buckets.keys()) if (key < second - 4) buckets.delete(key);
}

function stats(portPath) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) return null;
  const current = Math.floor(Date.now() / 1000);
  let rx = 0, tx = 0;
  for (const [sec, b] of e.rateBuckets || []) {
    if (sec >= current - 2) { rx += b.rx; tx += b.tx; }
  }
  return { port: portPath, baud: e.baud, openedAt: e.openedAt,
    rxBytes: e.rxBytes || 0, rxLines: e.rxLines || 0,
    txBytes: e.txBytes || 0, txLines: e.txLines || 0,
    rxBytesPerSecond: Math.round(rx / 3), txBytesPerSecond: Math.round(tx / 3),
    lastRxAt: e.lastRxAt || 0, lastTxAt: e.lastTxAt || 0,
    queuedLines: e.pending.length, droppedLines: e.totalDropped || 0 };
}

function resetStats(portPath) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) throw new Error('serial port not open: ' + (portPath || '(none)'));
  Object.assign(e, { rxBytes: 0, rxLines: 0, txBytes: 0, txLines: 0,
    lastRxAt: 0, lastTxAt: 0, totalDropped: 0, rateBuckets: new Map() });
  return stats(portPath);
}

function captureStatus(portPath) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const capture = ports.get(portPath)?.capture;
  return capture ? { active: true, port: portPath, path: capture.path,
    format: capture.format, lines: capture.lines, bytes: capture.bytes,
    startedAt: capture.startedAt } : { active: false, port: portPath || '' };
}

function recordCapture(portPath, line, ts) {
  const entry = ports.get(portPath);
  const capture = entry?.capture;
  if (!capture) return;
  const iso = new Date(ts).toISOString();
  const encoded = capture.format === 'csv'
    ? [iso, portPath, line].map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',') + '\n'
    : capture.format === 'jsonl' ? JSON.stringify({ ts: iso, port: portPath, line }) + '\n'
      : `[${iso}] ${line}\n`;
  if (!capture.stream.write(encoded) && !capture.paused) {
    capture.paused = true;
    entry.port.pause();
    capture.stream.once('drain', () => {
      capture.paused = false;
      if (ports.get(portPath) === entry) entry.port.resume();
    });
  }
  capture.lines++;
  capture.bytes += Buffer.byteLength(encoded);
}

async function captureStart(portPath, file, format = 'text') {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) throw new Error('serial port not open: ' + (portPath || '(none)'));
  if (e.capture) throw new Error('A capture is already running for this port.');
  if (typeof file !== 'string' || !file.trim()) throw new Error('Choose a capture file.');
  if (!['text', 'csv', 'jsonl'].includes(format)) throw new Error('Invalid capture format.');
  const stream = fs.createWriteStream(file, { flags: 'w' });
  await new Promise((resolve, reject) => {
    stream.once('open', resolve);
    stream.once('error', reject);
  });
  e.capture = { path: file, format, stream, lines: 0, bytes: 0, startedAt: Date.now() };
  stream.on('error', (error) => {
    if (e.capture?.stream === stream) e.capture = null;
    emitter.emit('data', { port: portPath, lines: [{ line: '⚠ Capture stopped: ' + error.message, ts: Date.now(), meta: true }] });
  });
  if (format === 'csv') stream.write('"timestamp","port","line"\n');
  return captureStatus(portPath);
}

async function captureStop(portPath) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  const capture = e?.capture;
  if (!capture) return { active: false, port: portPath || '' };
  e.capture = null;
  if (capture.paused && ports.get(portPath) === e) e.port.resume();
  await new Promise((resolve, reject) => capture.stream.end((error) => error ? reject(error) : resolve()));
  return { active: false, port: portPath, path: capture.path,
    format: capture.format, lines: capture.lines, bytes: capture.bytes,
    startedAt: capture.startedAt };
}

async function listPorts() {
  if (!SerialPort) return [];
  const list = await SerialPort.list();
  return list.map((p) => ({
    path: p.path,
    manufacturer: p.manufacturer || '',
    serialNumber: p.serialNumber || '',
    vendorId: p.vendorId || '',
    productId: p.productId || '',
    friendly: p.friendlyName || p.path,
    open: ports.has(p.path)
  }));
}

function statusEvent() {
  emitter.emit('status', {
    open: [...ports.keys()],
    bauds: Object.fromEntries([...ports].map(([k, v]) => [k, v.baud])),
    count: ports.size
  });
}

function queueLine(portPath, line) {
  const e = ports.get(portPath);
  if (!e) return;
  e.pending.push({ line, ts: Date.now() });
  if (e.pending.length > MAX_PENDING) {
    const dropped = e.pending.length - MAX_PENDING;
    e.pending.splice(0, dropped);
    e.dropped = (e.dropped || 0) + dropped;
    e.totalDropped = (e.totalDropped || 0) + dropped;
  }
  if (!e.timer) e.timer = setTimeout(() => flush(portPath), FLUSH_MS);
}

function flush(portPath) {
  const e = ports.get(portPath);
  if (!e) return;
  e.timer = null;
  if (!e.pending.length) return;
  const lines = e.pending;
  e.pending = [];
  if (e.dropped) {
    lines.unshift({ line: `⚠ ${e.dropped} lines dropped — the sketch is printing faster than the monitor can show`, ts: Date.now(), meta: true });
    e.dropped = 0;
  }
  emitter.emit('data', { port: portPath, lines });
}

// MicroPython's raw REPL speaks in control bytes (\x04 ends each reply);
// they'd render as garbage boxes, so the monitor never sees them
// ESC (\x1b) is kept: ANSI colour codes are rendered by the monitor
const CTRL = /[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g;

function handleLine(portPath, raw) {
  const line = raw.replace(/\r$/, '').replace(CTRL, '');
  const e = ports.get(portPath);
  const ts = Date.now();
  if (e) { e.rxLines = (e.rxLines || 0) + 1; e.lastRxAt = ts; }
  recordCapture(portPath, line, ts);
  const split = telemetry.splitLine(line);
  if (split.text) queueLine(portPath, split.text);
  if (split.telemetry) {
    const snap = telemetry.parseLine(split.telemetry);
    if (snap) emitter.emit('telemetry', { source: 'serial', port: portPath, snap: telemetry.serialize(snap) });
  }
  if (split.i2c) {
    const scan = telemetry.parseI2c(split.i2c);
    if (scan) emitter.emit('i2c', { port: portPath, ...scan });
  }
}

function open({ path: portPath, baud }) {
  if (!SerialPort) return Promise.reject(new Error('serialport module not available — run npm install'));
  if (closing.has(portPath)) return closing.get(portPath).then(() => open({ path: portPath, baud }));
  if (ports.has(portPath)) return Promise.resolve({ ok: true, already: true });
  if (opening.has(portPath)) return opening.get(portPath);
  const rate = Number(baud) || 115200;
  // The constructor opens asynchronously. Register the pending promise before
  // calling it so a second selection cannot create another native handle.
  const pending = Promise.resolve().then(() => new Promise((resolve, reject) => {
    const port = new SerialPort({ path: portPath, baudRate: rate }, (err) => {
      if (err) return reject(new Error(portPath + ': ' + friendlyError(err.message)));
      ports.set(portPath, { port, baud: rate, pending: [], timer: null,
        openedAt: Date.now(), rxBytes: 0, rxLines: 0, txBytes: 0, txLines: 0,
        rateBuckets: new Map(), totalDropped: 0 });
      statusEvent();
      resolve({ ok: true });
    });
    const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
    // raw byte taps (MicroPython raw REPL waits on prompts that never end a line)
    port.on('data', (chunk) => {
      const e = ports.get(portPath);
      if (e) {
        const size = chunk.length;
        e.rxBytes += size;
        e.lastRxAt = Date.now();
        rate(e, 'rx', size, e.lastRxAt);
      }
      if (e && e.taps) for (const fn of e.taps) { try { fn(chunk); } catch (err) {} }
    });
    parser.on('data', (line) => handleLine(portPath, line));
    port.on('close', () => {
      flush(portPath);
      const e = ports.get(portPath);
      if (e && e.port === port) {
        if (e.timer) clearTimeout(e.timer);
        if (e.capture) captureStop(portPath).catch(() => {});
        ports.delete(portPath);
      }
      statusEvent();
    });
    port.on('error', (e) => {
      emitter.emit('data', { port: portPath, lines: [{ line: '⚠ ' + friendlyError(e.message), ts: Date.now(), meta: true }] });
      // An error alone does not prove the Windows handle has been released.
      // The close event (or an explicit close) owns the map cleanup.
    });
  }));
  opening.set(portPath, pending);
  const clear = () => { if (opening.get(portPath) === pending) opening.delete(portPath); };
  pending.then(clear, clear);
  return pending;
}

function friendlyError(msg) {
  if (/access denied|access is denied/i.test(msg)) {
    return msg + ' — another program has this port open (Arduino IDE, a terminal, Cura…). Close it and try again.';
  }
  if (/file not found|cannot find the file|no such file/i.test(msg)) {
    return msg + ' — the device was unplugged or re-enumerated on a new port.';
  }
  return msg;
}

function closeOne(portPath, entry) {
  if (closing.has(portPath)) return closing.get(portPath);
  const promise = new Promise((resolve, reject) => {
    const port = entry.port;
    let callbackDone = !port.isOpen;
    // serialport may clear isOpen before its asynchronous native close ends.
    // Only its close event confirms that the OS handle has been released.
    let handleClosed = false;
    let finished = false;
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      port.removeListener('close', onClose);
    };
    const fail = (error) => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error(portPath + ': ' + friendlyError(error.message || String(error))));
    };
    const finish = () => {
      if (finished || !callbackDone || !handleClosed) return;
      finished = true;
      cleanup();
      const current = ports.get(portPath);
      if (current === entry) {
        flush(portPath);
        if (entry.timer) clearTimeout(entry.timer);
        if (entry.capture) captureStop(portPath).catch(() => {});
        ports.delete(portPath);
        statusEvent();
      }
      // A short Windows settle period lets the USB serial driver release COM
      // ownership before avrdude attempts to open the same device.
      setTimeout(resolve, process.platform === 'win32' ? 200 : 0);
    };
    const onClose = () => { handleClosed = true; finish(); };
    port.on('close', onClose);
    timer = setTimeout(() => fail(new Error('timed out waiting for the serial port to close')),
      5000);
    if (!port.isOpen) return;
    try {
      port.close((error) => {
        if (error) return fail(error);
        callbackDone = true;
        finish();
      });
    } catch (error) {
      if (port.isOpen) fail(error);
      else { callbackDone = true; finish(); }
    }
  });
  closing.set(portPath, promise);
  return promise.finally(() => closing.delete(portPath));
}

function close(portPath) {
  // A read/upload can request a close while the UI is still opening the port.
  // Wait for that open to settle before declaring the OS handle released.
  if (portPath && opening.has(portPath)) {
    return opening.get(portPath).catch(() => {}).then(() => close(portPath));
  }
  if (!portPath && opening.size) {
    return Promise.allSettled([...opening.values()]).then(() => close());
  }
  const waits = portPath
    ? [closing.get(portPath) || (ports.has(portPath) && closeOne(portPath, ports.get(portPath)))]
    : [...closing.values(), ...[...ports].map(([path, entry]) => closeOne(path, entry))];
  return Promise.all(waits.filter(Boolean)).then(() => true);
}

const ENDINGS = { none: '', lf: '\n', cr: '\r', crlf: '\r\n' };

function writeLine(portPath, line, ending) {
  // one-port convenience: if no path given and exactly one port open, use it
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) throw new Error('serial port not open: ' + (portPath || '(none)'));
  const end = ENDINGS[ending] !== undefined ? ENDINGS[ending] : '\n';
  const data = String(line) + end;
  return new Promise((resolve, reject) => e.port.write(data, (error) => {
    if (error) return reject(error);
    e.txBytes += Buffer.byteLength(data);
    e.txLines++;
    e.lastTxAt = Date.now();
    rate(e, 'tx', Buffer.byteLength(data), e.lastTxAt);
    resolve(true);
  }));
}

async function setBaud(portPath, baud) {
  const e = ports.get(portPath);
  if (!e) return { ok: false, error: 'port not open' };
  const rate = Number(baud) || 115200;
  await new Promise((resolve, reject) => e.port.update({ baudRate: rate }, (err) => err ? reject(err) : resolve()));
  e.baud = rate;
  statusEvent();
  return { ok: true };
}

// Reset the board the way each family expects, in one sequence that is safe
// for both: AVR auto-reset caps fire on DTR asserting; ESP auto-reset
// circuits (cross-coupled DTR/RTS → IO0/EN) reset on RTS alone and boot
// normally when both are released together (esptool's "hard reset").
async function resetBoard(portPath) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) throw new Error('serial port not open: ' + (portPath || '(none)'));
  const set = (o) => new Promise((resolve) => e.port.set(o, () => resolve()));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await set({ dtr: true, rts: false });   // AVR: reset pulse through the cap
  await wait(60);
  await set({ dtr: false, rts: false });
  await wait(20);
  await set({ dtr: false, rts: true });   // ESP: EN held low
  await wait(110);
  await set({ dtr: false, rts: false });  // ESP: release with IO0 high → run
  return true;
}

// drive DTR / RTS by hand (ESP32 boot strapping, holding a board in reset)
async function setSignals(portPath, sig) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) throw new Error('serial port not open: ' + (portPath || '(none)'));
  const o = {};
  if (typeof sig.dtr === 'boolean') o.dtr = sig.dtr;
  if (typeof sig.rts === 'boolean') o.rts = sig.rts;
  await new Promise((resolve, reject) => e.port.set(o, (err) => (err ? reject(err) : resolve())));
  e.signals = { ...(e.signals || {}), ...o };
  return e.signals;
}

function openPorts() { return [...ports.keys()]; }

function writeRaw(portPath, data) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) return Promise.reject(new Error('serial port not open: ' + (portPath || '(none)')));
  return new Promise((resolve, reject) => {
    e.port.write(data, (err) => {
      if (err) return reject(err);
      e.txBytes += data.length;
      e.lastTxAt = Date.now();
      rate(e, 'tx', data.length, e.lastTxAt);
      e.port.drain((drainError) => drainError ? reject(drainError) : resolve(true));
    });
  });
}

async function getSignals(portPath) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) throw new Error('serial port not open: ' + (portPath || '(none)'));
  const observed = await new Promise((resolve, reject) => e.port.get((error, result) => error ? reject(error) : resolve(result || {})));
  return { ...observed, ...(e.signals || {}) };
}

async function flushInput(portPath) {
  if (!portPath && ports.size === 1) portPath = [...ports.keys()][0];
  const e = ports.get(portPath);
  if (!e) throw new Error('serial port not open: ' + (portPath || '(none)'));
  await new Promise((resolve, reject) => e.port.flush((error) => error ? reject(error) : resolve()));
  e.pending = [];
  return true;
}

function tap(portPath, fn) {
  const e = ports.get(portPath);
  if (!e) throw new Error('serial port not open: ' + (portPath || '(none)'));
  e.taps = e.taps || new Set();
  e.taps.add(fn);
  return () => e.taps.delete(fn);
}

function isOpen(portPath) { return ports.has(portPath); }

function testPort(portPath, fakePort) {
  ports.set(portPath, { port: fakePort, baud: 115200, pending: [], timer: null,
    openedAt: Date.now(), rxBytes: 0, rxLines: 0, txBytes: 0, txLines: 0,
    rateBuckets: new Map(), totalDropped: 0 });
  return () => { const e = ports.get(portPath); if (e?.timer) clearTimeout(e.timer); ports.delete(portPath); };
}

function testSerialPortClass(fakeClass) {
  const previous = SerialPort, previousParser = ReadlineParser;
  SerialPort = fakeClass;
  if (!ReadlineParser) ReadlineParser = class extends EventEmitter {};
  return () => { SerialPort = previous; ReadlineParser = previousParser; };
}

module.exports = {
  on: emitter.on.bind(emitter),
  listPorts, open, close, writeLine, setBaud, resetBoard, setSignals, openPorts, writeRaw, tap, isOpen,
  stats, resetStats, captureStart, captureStop, captureStatus, getSignals, flushInput,
  _handleLine: handleLine, _closeOne: closeOne, _testPort: testPort,
  _testSerialPortClass: testSerialPortClass
};
