// Copilot: reading proposals out of replies and applying them safely.
const assert = require('assert');
const C = require('../renderer/copilot.js');
{
  // ai.js reads settings through electron; give it a stub app in a temp folder
  const Module = require('module');
  const os = require('os'), fs = require('fs'), path = require('path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ec-copilot-'));
  const load = Module._load;
  Module._load = function (req, ...rest) {
    if (req === 'electron') return { app: { getPath: () => tmp, getVersion: () => '0.10.0', isPackaged: false }, shell: {} };
    return load.call(this, req, ...rest);
  };
}
const ai = require('../main/ai.js');

let failures = 0;
function t(name, fn) {
  try { fn(); console.log('  ok  ' + name); } catch (e) { failures++; console.error('FAIL  ' + name + ' — ' + e.message); }
}

const PORTS = { resistor: ['a', 'b'], led: ['anode', 'cathode'], button: ['a', 'b'] };
const defOf = (p) => (PORTS[p.type] ? { ports: PORTS[p.type].map((id) => ({ id })) } : null);
const knownTypes = new Set(Object.keys(PORTS));
const boardPins = [{ key: 'board:0', label: '9' }, { key: 'board:1', label: '5V' }, { key: 'board:2', label: 'GND' }, { key: 'board:3', label: 'A0' }];
const mkModel = () => ({
  parts: [{ uid: 1, type: 'led', name: 'LED1' }, { uid: 2, type: 'resistor', name: 'R1', r: 10 }],
  wires: [{ from: 'board:0', to: 'part:1:anode' }, { from: 'part:1:cathode', to: 'board:2' }]
});
const opts = { defOf, knownTypes, nextUid: 10, at: { x: 0, y: 0 } };

t('reads a change block and whole-file code blocks out of a reply', () => {
  const r = C.parseReply('Here you go\n```electricad-changes\n{"summary":"x","add":[]}\n```\nand\n```cpp file=blink.ino\nvoid setup(){}\n```\n```cpp\nint x;\n```');
  assert.strictEqual(r.changes.length, 1);
  assert.strictEqual(r.changes[0].summary, 'x');
  assert.deepStrictEqual(r.files, [{ lang: 'cpp', file: 'blink.ino', code: 'void setup(){}' }]);
});
t('a broken change block is reported, not thrown', () => {
  const r = C.parseReply('```electricad-changes\n{nope\n```');
  assert(r.changes[0].error);
  const p = C.plan(r.changes[0], mkModel(), boardPins, opts);
  assert(p.errors.length && !p.add.length);
});
t('plans adding a resistor in series with an LED', () => {
  const m = mkModel();
  const p = C.plan({ summary: 'Series resistor', add: [{ name: 'R9', type: 'resistor', r: 220 }],
    unwire: [{ from: 'board.9', to: 'LED1.anode' }],
    wire: [{ from: 'board.D9', to: 'R9.a' }, { from: 'R9.b', to: 'LED1.anode' }] }, m, boardPins, opts);
  assert.deepStrictEqual(p.errors, []);
  assert.strictEqual(p.add[0].uid, 10);
  assert.strictEqual(p.add[0].r, 220);
  assert.deepStrictEqual(p.wire, [{ from: 'board:0', to: 'part:10:a' }, { from: 'part:10:b', to: 'part:1:anode' }]);
  C.applyPlan(m, p);
  assert.strictEqual(m.parts.length, 3);
  assert(!m.wires.some((w) => w.from === 'board:0' && w.to === 'part:1:anode'), 'old wire removed');
  assert.strictEqual(m.wires.length, 3);
});
t('set, remove and rename', () => {
  const m = mkModel();
  const p = C.plan({ set: [{ part: 'r1', r: 330, name: 'Rled' }], remove: ['LED1'] }, m, boardPins, opts);
  assert.deepStrictEqual(p.errors, []);
  C.applyPlan(m, p);
  assert.strictEqual(m.parts.length, 1);
  assert.strictEqual(m.parts[0].r, 330);
  assert.strictEqual(m.parts[0].name, 'Rled');
  assert.strictEqual(m.wires.length, 0, 'wires to the removed LED go too');
});
t('unknown parts, ports, pins and types are refused with a reason', () => {
  const p = C.plan({ add: [{ name: 'X', type: 'fluxcapacitor' }, { name: 'LED1', type: 'led' }],
    set: [{ part: 'R7', r: 1 }],
    wire: [{ from: 'board.D99', to: 'LED1.anode' }, { from: 'LED1.gate', to: 'R1.a' }, { from: 'Nope.a', to: 'R1.a' }, { from: 'R1', to: 'R1.b' }] },
  mkModel(), boardPins, opts);
  assert.strictEqual(p.errors.length, 7, p.errors.join(' | '));
  assert(!p.add.length && !p.wire.length && !p.set.length);
});
t('only known values can be set (no arbitrary fields)', () => {
  const p = C.plan({ set: [{ part: 'R1', r: 47, uid: 99, x: 5, __proto__: { evil: 1 } }] }, mkModel(), boardPins, opts);
  assert.deepStrictEqual(Object.keys(p.set[0].patch), ['r']);
});
t('no duplicate wires', () => {
  const m = mkModel();
  C.applyPlan(m, C.plan({ wire: [{ from: 'LED1.anode', to: 'board.9' }] }, m, boardPins, opts));
  assert.strictEqual(m.wires.length, 2);
});
t('describes a plan in plain lines', () => {
  const m = mkModel();
  const p = C.plan({ add: [{ name: 'R9', type: 'resistor', r: 220 }], wire: [{ from: 'R9.a', to: 'board.9' }] }, m, boardPins, opts);
  const lines = C.describePlan(p, (x) => (typeof x === 'number' ? 'part' + x : x));
  assert(/Add R9/.test(lines[0]) && /Wire/.test(lines[1]));
});
t('line diff finds the changed lines', () => {
  const d = C.lineDiff('a\nb\nc', 'a\nB\nc\nd');
  assert.deepStrictEqual(d.map((x) => x.op + x.text), [' a', '-b', '+B', ' c', '+d']);
});
t('pin cross-check finds code/wiring mismatches', () => {
  const code = '#define LED 9\nconst int BTN = 2;\nvoid setup(){ pinMode(LED, OUTPUT); analogRead(A0); }\n// digitalWrite(7, HIGH);';
  const r = C.pinMismatch(code, new Set(['9', 'A0', '4']));
  assert.deepStrictEqual(r.inCodeNotWired, ['2']);
  assert.deepStrictEqual(r.wiredNotInCode, ['4']);
});
t('circuit text is capped', () => {
  const parts = Array.from({ length: 400 }, (_, i) => ({ uid: i, name: 'R' + i, type: 'resistor', r: 100, ports: ['a', 'b'] }));
  const txt = C.circuitText({ board: 'Uno', parts, wires: [], portName: (k) => k }, 3000);
  assert(txt.length < 3100 && /truncated/.test(txt));
});
t('workspace context includes the canvas and stays under the cap', () => {
  const block = ai.contextBlock({ board: 'Uno', circuit: 'Parts: R1', pcb: { parts: 2, nets: 3, unrouted: 1, drc: ['error: clearance'] },
    pinCheck: { inCodeNotWired: ['2'], wiredNotInCode: [] }, code: 'x'.repeat(200000), fileName: 'a.ino' });
  assert(/WIRING CANVAS/.test(block) && /clearance/.test(block) && /used in code but not wired: 2/.test(block));
  assert(block.length <= 100100);
});

if (failures) { console.error(failures + ' copilot test(s) failed'); process.exit(1); }
console.log('Copilot checks passed');
