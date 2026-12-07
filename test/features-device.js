const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const detect = require('../main/detect');
const serial = require('../main/serialbridge');

async function run() {
  const uid = detect.deviceUid({ kind: 'serial', id: 'COM12', vendorId: '2341', productId: '0042', serialNumber: 'MEGA01' });
  assert.strictEqual(uid, detect.deviceUid({ kind: 'serial', id: 'COM17', vendorId: '2341', productId: '0042', serialNumber: 'MEGA01' }));
  assert.notStrictEqual(uid, detect.deviceUid({ kind: 'serial', id: 'COM12', vendorId: '2341', productId: '0042', serialNumber: 'MEGA02' }));
  assert.deepStrictEqual(detect.setProfile(uid, { nickname: ' Bench Mega ', favorite: true, hidden: false,
    autoOpen: true, preferredBaud: 57600, preferredEnding: 'crlf' }), {
    nickname: 'Bench Mega', favorite: true, hidden: false, autoOpen: true,
    preferredBaud: 57600, preferredEnding: 'crlf'
  });
  assert.throws(() => detect.setProfile(uid, { preferredBaud: -1 }), /Baud/);
  assert.throws(() => detect.setProfile(uid, { preferredEnding: 'invalid' }), /line ending/);
  assert.strictEqual(detect.forget(uid), true);
  assert.deepStrictEqual(detect.profileOf(uid), {});

  let detectedPorts = [{ path: 'COM12', vendorId: '2341', productId: '0042',
    serialNumber: 'MEGA01', manufacturer: 'Arduino', friendly: 'Arduino Mega 2560' }];
  let savedProfiles = { [uid]: { nickname: 'Lab Mega', favorite: true,
    preferredBaud: 57600, preferredEnding: 'crlf', autoOpen: true } };
  let savedHistory = {};
  const opened = [];
  const firstUpdate = new Promise((resolve) => detect.on('devices', resolve));
  detect.start({
    listPorts: async () => detectedPorts,
    cliBoardList: async () => [],
    piHosts: () => [], defaultPiDiscovery: false,
    profileStore: { get: () => savedProfiles, set: (p) => { savedProfiles = p; } },
    historyStore: { get: () => savedHistory, set: (h) => { savedHistory = h; } },
    autoOpenSerial: (port, baud) => { opened.push({ port, baud }); }
  });
  const firstDevices = await firstUpdate;
  assert.strictEqual(firstDevices[0].uid, uid);
  assert.strictEqual(firstDevices[0].displayName, 'Lab Mega');
  assert.strictEqual(firstDevices[0].favorite, true);
  assert.strictEqual(firstDevices[0].connectionCount, 1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepStrictEqual(opened, [{ port: 'COM12', baud: 57600 }]);
  detectedPorts = [];
  await detect.rescan();
  detectedPorts = [{ path: 'COM17', vendorId: '2341', productId: '0042',
    serialNumber: 'MEGA01', manufacturer: 'Arduino', friendly: 'Arduino Mega 2560' }];
  await detect.rescan();
  assert.strictEqual(detect.list()[0].connectionCount, 2);
  assert.strictEqual(detect.history()[0].lastPort, 'COM17');
  detect.stop();

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'electricad-device-test-'));
  const originalLoad = Module._load;
  Module._load = function (request, ...args) {
    if (request === 'electron') return { app: { getPath: () => temp } };
    return originalLoad.call(this, request, ...args);
  };
  let settings;
  try { settings = require('../main/settings'); }
  finally { Module._load = originalLoad; }
  settings.replace('deviceProfiles', { old: { nickname: 'Old board' } });
  settings.replace('deviceProfiles', { current: { nickname: 'Current board' } });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(temp, 'electricad-settings.json'), 'utf8')).deviceProfiles,
    { current: { nickname: 'Current board' } }, 'forgetting a device must remove its persisted profile');
  settings.replace('deviceHistory', { current: { connectionCount: 2 } });
  assert.strictEqual(settings.get('deviceHistory').current.connectionCount, 2);
  let paused = false;
  const fakePort = {
    pause() { paused = true; }, resume() { paused = false; },
    write(data, cb) { cb(null); }, drain(cb) { cb(null); },
    get(cb) { cb(null, { cts: true, dsr: false }); },
    flush(cb) { cb(null); }
  };
  const remove = serial._testPort('TESTPORT', fakePort);
  try {
    assert.deepStrictEqual(await serial.getSignals('TESTPORT'), { cts: true, dsr: false });
    assert.strictEqual(await serial.writeLine('TESTPORT', 'hello', 'crlf'), true);
    let s = serial.stats('TESTPORT');
    assert.strictEqual(s.txBytes, 7);
    assert.strictEqual(s.txLines, 1);
    assert.strictEqual(await serial.flushInput('TESTPORT'), true);
    for (const format of ['text', 'csv', 'jsonl']) {
      const file = path.join(temp, 'capture.' + format);
      assert.strictEqual((await serial.captureStart('TESTPORT', file, format)).active, true);
      serial._handleLine('TESTPORT', 'a,"b"');
      serial._handleLine('TESTPORT', 'second line');
      const ended = await serial.captureStop('TESTPORT');
      assert.strictEqual(ended.lines, 2);
      assert.strictEqual(serial.captureStatus('TESTPORT').active, false);
      const data = fs.readFileSync(file, 'utf8');
      assert(data.includes('second line'));
      if (format === 'csv') assert(data.includes('"a,""b"""'));
      if (format === 'jsonl') assert.strictEqual(JSON.parse(data.split('\n')[0]).line, 'a,"b"');
    }
    s = serial.stats('TESTPORT');
    assert.strictEqual(s.rxLines, 6);
    assert.strictEqual(serial.resetStats('TESTPORT').rxLines, 0);
    assert.strictEqual(serial.resetStats('TESTPORT').txBytes, 0);
    assert.strictEqual(paused, false);
  } finally {
    remove();
    fs.rmSync(temp, { recursive: true, force: true });
  }

  let nativeOpens = 0;
  let nativeCloses = 0;
  class FakeSerialPort extends EventEmitter {
    constructor(options, callback) {
      super();
      this.isOpen = false;
      nativeOpens++;
      setTimeout(() => { this.isOpen = true; callback(null); }, 15);
    }
    pipe() { return new EventEmitter(); }
    close(callback) {
      this.isOpen = false;
      setTimeout(() => { nativeCloses++; this.emit('close'); callback(null); }, 1);
    }
  }
  const restore = serial._testSerialPortClass(FakeSerialPort);
  try {
    const samePort = await Promise.all([
      serial.open({ path: 'RACEPORT', baud: 115200 }),
      serial.open({ path: 'RACEPORT', baud: 9600 })
    ]);
    assert.deepStrictEqual(samePort, [{ ok: true }, { ok: true }]);
    assert.strictEqual(nativeOpens, 1, 'concurrent opens must share one handle');
    await serial.close('RACEPORT');
    const pendingOpen = serial.open({ path: 'RACEPORT', baud: 115200 });
    const pendingClose = serial.close('RACEPORT');
    await Promise.all([pendingOpen, pendingClose]);
    assert.strictEqual(nativeOpens, 2);
    assert.strictEqual(nativeCloses, 2, 'close during opening must release the new handle');
    assert.strictEqual(serial.isOpen('RACEPORT'), false);
  } finally { restore(); }
  console.log('device profile and serial capture tests passed');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
