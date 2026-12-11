// Live current paths and overload damage.
const assert = require('assert');
const sim = require('../renderer/sim.js');
const D = require('../renderer/damage.js');

let failures = 0;
function t(name, fn) {
  try { fn(); console.log('  ok  ' + name); } catch (e) { failures++; console.error('FAIL  ' + name + ' — ' + e.message); }
}
function circ(parts, wires, pins, volts) {
  return {
    boardVolts: volts || 5, parts, wires,
    boardPins: [
      { key: 'board:0', tele: 9, label: '9' },
      { key: 'board:1', tele: null, label: '5V', power: 'v5' },
      { key: 'board:2', tele: null, label: 'GND', power: 'gnd' },
      { key: 'board:3', tele: null, label: 'GND', power: 'gnd' },
      { key: 'board:4', tele: 10, label: '10' }
    ],
    pinStates: new Map(pins || [])
  };
}
const HIGH = [[9, { mode: 'out', level: 1 }]];
// run the solver and the damage model together for `secs` seconds
function run(c, secs, dt) {
  const st = D.newState();
  dt = dt || 0.05;
  let r = null;
  for (let tm = 0; tm < secs; tm += dt) {
    r = sim.solve(D.applyToCircuit(st, c));
    const { changed } = D.step(st, c, r, dt);
    if (changed) r = sim.solve(D.applyToCircuit(st, c));
  }
  return { st, r };
}

// ---- current direction along real paths -----------------------------------
const ledLoop = () => circ(
  [{ uid: 1, type: 'resistor', r: 220 }, { uid: 2, type: 'led', color: 'red' }],
  [{ from: 'board:0', to: 'part:1:a' }, { from: 'part:1:b', to: 'part:2:anode' }, { from: 'part:2:cathode', to: 'board:2' }],
  HIGH);

t('wire currents follow the loop from the pin to ground', () => {
  const r = sim.solve(ledLoop());
  for (const w of r.wireCurrents) assert(Math.abs(w.current - r.partState[2].current) < 1e-4, 'same series current ' + w.current);
  assert.deepStrictEqual(r.wireCurrents.map((w) => w.dir), [1, 1, 1]);
});
t('a wire drawn backwards reports current flowing to -> from', () => {
  const c = ledLoop();
  c.wires[2] = { from: 'board:2', to: 'part:2:cathode' };
  const r = sim.solve(c);
  assert.strictEqual(r.wireCurrents[2].dir, -1);
});
t('parallel ground wires split the return current', () => {
  const c = ledLoop();
  c.wires.push({ from: 'part:2:cathode', to: 'board:3' });
  const r = sim.solve(c);
  const total = r.partState[2].current;
  assert(Math.abs(r.wireCurrents[2].current - total / 2) < 1e-4, 'half ' + r.wireCurrents[2].current);
  assert(Math.abs(r.wireCurrents[3].current - total / 2) < 1e-4);
});
t('a dead branch carries no current', () => {
  const c = ledLoop();
  c.parts.push({ uid: 3, type: 'resistor', r: 1000 });
  c.wires.push({ from: 'part:1:b', to: 'part:3:a' }); // dangling resistor
  const r = sim.solve(c);
  assert(r.wireCurrents[3].current < 1e-6, 'dangling ' + r.wireCurrents[3].current);
});
t('parts report their internal flow pin to pin', () => {
  const r = sim.solve(ledLoop());
  const f = r.partState[2].flows[0];
  assert.strictEqual(f.a, 'part:2:anode');
  assert(f.i > 0.008, 'anode -> cathode ' + f.i);
});
t('battery current runs out of + and back into -', () => {
  const c = circ([{ uid: 1, type: 'bat9v' }, { uid: 2, type: 'resistor', r: 1000 }],
    [{ from: 'part:1:pos', to: 'part:2:a' }, { from: 'part:2:b', to: 'part:1:neg' }]);
  const r = sim.solve(c);
  assert.strictEqual(r.wireCurrents[0].dir, 1);
  assert.strictEqual(r.wireCurrents[1].dir, 1);
  assert(Math.abs(r.wireCurrents[0].current - 9 / 1001.5) < 1e-4);
});
t('resistor power is I²R', () => {
  const c = circ([{ uid: 1, type: 'resistor', r: 100 }], [{ from: 'board:1', to: 'part:1:a' }, { from: 'part:1:b', to: 'board:2' }]);
  const r = sim.solve(c);
  const i = 5 / 100.5;
  assert(Math.abs(r.partState[1].power - i * i * 100) < 0.01, 'power ' + r.partState[1].power);
});
t('pin currents are reported per pin', () => {
  const r = sim.solve(ledLoop());
  assert(r.pinCurrents[9] > 0.008);
});
t('9V into a 5V board pin is flagged (not only on 3.3V boards)', () => {
  const c = circ([{ uid: 1, type: 'bat9v' }], [{ from: 'part:1:pos', to: 'board:4' }, { from: 'part:1:neg', to: 'board:2' }]);
  const r = sim.solve(c);
  assert(r.pinOver.length === 1 && r.pinOver[0].label === '10');
  assert(r.warnings.some((w) => /kill the chip/.test(w.msg)));
});

// ---- damage ----------------------------------------------------------------
t('an LED with its resistor never takes damage', () => {
  const { st } = run(ledLoop(), 10);
  assert(!st.parts[2].failed && st.parts[2].heat === 0);
  assert(!st.log.length);
});
t('LED straight on a pin burns out open, then the pin is safe', () => {
  const c = circ([{ uid: 2, type: 'led', color: 'red', name: 'LED1' }],
    [{ from: 'board:0', to: 'part:2:anode' }, { from: 'part:2:cathode', to: 'board:2' }], HIGH);
  const { st, r } = run(c, 3);
  assert(st.parts[2].failed, 'LED should burn out');
  assert.strictEqual(st.parts[2].mode, 'open');
  assert(r.wireCurrents.every((w) => w.current < 1e-6), 'no current after it fails open');
  assert(/LED1/.test(st.log[0].msg) && /rated/.test(st.log[0].msg));
});
t('stress accumulates: a mild overload takes longer than a severe one', () => {
  const timeToFail = (ohms) => {
    const c = circ([{ uid: 1, type: 'resistor', r: ohms }], [{ from: 'board:1', to: 'part:1:a' }, { from: 'part:1:b', to: 'board:2' }]);
    const st = D.newState();
    for (let tm = 0; tm < 60; tm += 0.01) {
      const r = sim.solve(D.applyToCircuit(st, c));
      D.step(st, c, r, 0.01);
      if (st.parts[1].failed) return tm;
    }
    return Infinity;
  };
  const mild = timeToFail(80);      // ~0.31 W in 0.25 W: 1.25x
  const severe = timeToFail(10);    // ~2.3 W: 9x
  assert(Number.isFinite(mild) && mild > 1, 'mild ' + mild);
  assert(severe < 0.1, 'severe ' + severe);
  assert(mild > severe * 20);
});
t('a severe overload catches fire, a mild one only smokes', () => {
  const mk = (ohms) => circ([{ uid: 1, type: 'resistor', r: ohms }], [{ from: 'board:1', to: 'part:1:a' }, { from: 'part:1:b', to: 'board:2' }]);
  const hot = run(mk(5), 0.5).st.parts[1];
  assert(hot.failed && hot.fireUntil > 0, 'fire');
  const mild = run(mk(80), 30).st.parts[1];
  assert(mild.failed && !mild.fireUntil, 'no fire');
});
t('stages progress hot -> stressed -> smoking -> destroyed', () => {
  const c = circ([{ uid: 1, type: 'resistor', r: 60 }], [{ from: 'board:1', to: 'part:1:a' }, { from: 'part:1:b', to: 'board:2' }]);
  const st = D.newState();
  const seen = new Set();
  for (let tm = 0; tm < 30 && !st.parts[1]?.failed; tm += 0.02) {
    const r = sim.solve(D.applyToCircuit(st, c));
    D.step(st, c, r, 0.02);
    seen.add(st.parts[1].stage);
  }
  for (const s of ['hot', 'stressed', 'smoking', 'destroyed']) assert(seen.has(s), 'missing stage ' + s + ' ' + [...seen]);
});
t('reverse-polarity electrolytic bulges and vents', () => {
  const c = circ([{ uid: 1, type: 'capE', vr: 16, name: 'C1' }], [{ from: 'board:1', to: 'part:1:neg' }, { from: 'part:1:pos', to: 'board:2' }]);
  const { st } = run(c, 5);
  assert(st.parts[1].failed && st.parts[1].look === 'bulge');
  assert(/backwards/.test(st.log[0].msg));
});
t('overvoltage on a ceramic cap fails it short and the rail sees a short', () => {
  const c = circ([{ uid: 1, type: 'capC', vr: 4 }, { uid: 2, type: 'resistor', r: 10 }],
    [{ from: 'board:1', to: 'part:1:a' }, { from: 'part:1:b', to: 'board:2' }]);
  const { st, r } = run(c, 5);
  assert(st.parts[1].failed && st.parts[1].mode === 'short');
  assert(r.warnings.some((w) => /SHORT/.test(w.msg)), 'shorted cap shorts the rail');
});
t('a transistor that fails short keeps the load on', () => {
  const c = circ([{ uid: 1, type: 'npn', icmax: 0.1, name: 'Q1' }, { uid: 2, type: 'resistor', r: 1000 }, { uid: 3, type: 'dcmotor' }],
    [{ from: 'board:0', to: 'part:2:a' }, { from: 'part:2:b', to: 'part:1:b' }, { from: 'part:1:e', to: 'board:2' },
     { from: 'board:1', to: 'part:3:pos' }, { from: 'part:3:neg', to: 'part:1:c' }], HIGH);
  const { st } = run(c, 3);
  assert(st.parts[1].failed && st.parts[1].mode === 'short', JSON.stringify(st.parts[1]));
  const c2 = { ...c, pinStates: new Map([[9, { mode: 'out', level: 0 }]]) };
  const r2 = sim.solve(D.applyToCircuit(st, c2));
  assert(r2.partState[3].on, 'motor stays on with the pin LOW: the transistor is shorted');
});
t('a pin driving a hard load burns out and stops driving', () => {
  const c = circ([{ uid: 1, type: 'resistor', r: 10, watts: 50 }], [{ from: 'board:0', to: 'part:1:a' }, { from: 'part:1:b', to: 'board:2' }], HIGH);
  const { st, r } = run(c, 3);
  assert(st.pins[9] && st.pins[9].failed, 'pin 9 dead');
  assert(r.partState[1].current < 1e-6, 'dead pin drives nothing');
});
t('overvoltage on a pin fries the board', () => {
  const c = circ([{ uid: 1, type: 'bat9v' }, { uid: 2, type: 'resistor', r: 220 }, { uid: 3, type: 'led' }],
    [{ from: 'part:1:pos', to: 'board:4' }, { from: 'part:1:neg', to: 'board:2' },
     { from: 'board:0', to: 'part:2:a' }, { from: 'part:2:b', to: 'part:3:anode' }, { from: 'part:3:cathode', to: 'board:2' }], HIGH);
  const { st, r } = run(c, 3);
  assert(st.boardDead, 'board dead');
  assert(!r.partState[3].on, 'a fried board drives nothing');
});
t('a regulator dissipating too much heat fails', () => {
  const c = circ([{ uid: 1, type: 'bat9v', volts: 24 }, { uid: 2, type: 'reg7805' }, { uid: 3, type: 'resistor', r: 10, watts: 10 }],
    [{ from: 'part:1:pos', to: 'part:2:in' }, { from: 'part:1:neg', to: 'part:2:gnd' },
     { from: 'part:2:out', to: 'part:3:a' }, { from: 'part:3:b', to: 'part:2:gnd' }]);
  c.parts[0].amps = 100; // a stiff bench supply, not a real 9V cell
  const r0 = sim.solve(c);
  assert(r0.partState[2].power > 5, 'reg power ' + r0.partState[2].power);
  const { st } = run(c, 10);
  assert(st.parts[2].failed, 'regulator cooks');
});
t('ammeter across a supply blows its fuse', () => {
  const c = circ([{ uid: 1, type: 'ammeter', name: 'A1' }], [{ from: 'board:1', to: 'part:1:pos' }, { from: 'part:1:neg', to: 'board:2' }]);
  const { st } = run(c, 1);
  assert(st.parts[1].failed && st.parts[1].look === 'flash');
});
t('heat cools back down once the overload stops', () => {
  const c = circ([{ uid: 1, type: 'resistor', r: 80 }], [{ from: 'board:1', to: 'part:1:a' }, { from: 'part:1:b', to: 'board:2' }]);
  const st = D.newState();
  for (let i = 0; i < 20; i++) D.step(st, c, sim.solve(c), 0.05);
  const h = st.parts[1].heat;
  assert(h > 0);
  const off = circ(c.parts, []);
  for (let i = 0; i < 20; i++) D.step(st, off, sim.solve(off), 0.1);
  assert(st.parts[1].heat < h);
});
t('repair and save/load round-trip', () => {
  const c = circ([{ uid: 2, type: 'led' }], [{ from: 'board:0', to: 'part:2:anode' }, { from: 'part:2:cathode', to: 'board:2' }], HIGH);
  const { st } = run(c, 3);
  const back = D.deserialize(JSON.parse(JSON.stringify(D.serialize(st))));
  assert(back.parts[2].failed);
  D.repair(back, 2);
  assert(!back.parts[2]);
  D.repair(back);
  assert(!Object.keys(back.pins).length && !back.boardDead);
});
t('catalogue ratings: past the absolute max damages a module', () => {
  const c = circ([{ uid: 1, type: 'i2cmod', name: 'Sensor', ratings: { pairs: [{ p: 'vcc', n: 'gnd', min: 1.8, max: 3.6, abs: 4 }] } }],
    [{ from: 'board:1', to: 'part:1:vcc' }, { from: 'part:1:gnd', to: 'board:2' }]);
  const { st } = run(c, 10);
  assert(st.parts[1].failed, 'a 3.3V sensor on 5V dies');
});
t('stress bars describe the load', () => {
  const r = sim.solve(ledLoop());
  const bars = D.stressBars({ uid: 2, type: 'led', color: 'red' }, r.partState[2], r);
  assert(bars.length === 1 && bars[0].ratio > 0.2 && bars[0].ratio < 1, JSON.stringify(bars));
});

if (failures) { console.error(failures + ' simulator/damage test(s) failed'); process.exit(1); }
console.log('Simulator current and damage checks passed');
