// Windows Plug and Play diagnostics for USB devices that have no COM port yet.
// PnPUtil uses the Windows driver store; this module never downloads drivers.
const { execFile } = require('child_process');
const SUPPORTED_VIDS = new Set(['2341', '2a03', '1a86', '10c4', '0403', '303a', '2e8a', '239a', '1b4f']);

function runPnP(args) {
  return new Promise((resolve, reject) => {
    execFile('pnputil.exe', args, { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

function parseProblems(output) {
  return String(output || '').split(/\r?\n\s*\r?\n/).map((block) => {
    const field = (label) => (block.match(new RegExp('^' + label + ':\\s*(.+)$', 'im')) || [])[1] || '';
    const id = field('Instance ID').trim();
    if (!/^USB\\/i.test(id)) return null;
    const code = Number((field('Problem Code').match(/^\d+/) || [])[0]);
    if (!Number.isFinite(code)) return null;
    const name = field('Device Description').trim() || 'Unknown USB device';
    const vid = ((id.match(/VID_([0-9a-f]{4})/i) || [])[1] || '').toLowerCase();
    const supported = SUPPORTED_VIDS.has(vid);
    const descriptor = code === 43 && (/descriptor request failed/i.test(name) || /VID_0000&PID_0002/i.test(id));
    return {
      kind: 'usb', id, name, alive: false, problemCode: code, supported,
      driverProblem: descriptor ? 'descriptor' : code === 28 ? 'missing-driver' : 'other',
      message: descriptor
        ? 'Windows cannot read this USB device. Try another data cable or USB port, then check the board USB connector.'
        : code === 28
          ? supported
            ? 'Windows has no matching driver for this USB device.'
            : 'Windows has no matching driver for this USB device.'
          : 'Windows reports a USB device error (code ' + code + ').'
    };
  }).filter(Boolean);
}

async function listProblemDevices() {
  if (process.platform !== 'win32') return [];
  return parseProblems(await runPnP(['/enum-devices', '/connected', '/problem']));
}

// A rescan makes Windows try its normal Plug and Play matching. It cannot
// repair a device whose USB descriptor was never read (code 43).
async function scanForDrivers() {
  if (process.platform !== 'win32') return false;
  await runPnP(['/scan-devices']);
  return true;
}

module.exports = { listProblemDevices, scanForDrivers, parseProblems };
