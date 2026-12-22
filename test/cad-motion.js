// Joints, motor strength, sketches that move the model, and the physics run.
const assert = require('assert');
const Mo = require('../renderer/cad/motion'), Run = require('../renderer/cad/sketchrun');
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, expected ${b}`);
const doc = { parts: [{ id: 'base' }, { id: 'arm' }], joints: [{ id: 'j', type: 'hinge', a: 'base', b: 'arm', at: [0, 0, 100], axis: [0, -1, 0], min: 0, max: 90, motor: { kind: 'servo' } }] };

// turning the arm 90° puts its far end straight up
const P = Mo.pose(doc, { j: 90 });
Mo.point(P.arm, [100, 0, 100]).forEach((v, i) => near(v, [0, 0, 200][i], 1e-6, 'arm end'));
// 100 g, 80 mm out: 0.1 · 9.81 · 80 N·mm
near(Mo.holdTorque(doc, doc.joints[0], { base: { mass: 1, center: [0, 0, 50] }, arm: { mass: 0.1, center: [80, 0, 100] } }).torque, 78.48, 0.01, 'holding torque');

// gears and belts: the driven joint follows its driver
const pair = { parts: [{ id: 'a' }, { id: 'b' }], joints: [{ id: 'ja', type: 'wheel', a: 'ground', b: 'a', at: [0, 0, 0], axis: [0, 0, 1], motor: { kind: 'dc' } }, { id: 'jb', type: 'wheel', a: 'ground', b: 'b', at: [25, 0, 0], axis: [0, 0, 1], with: { joint: 'ja', ratio: -0.5 } }] };
assert.equal(Mo.coupled(pair, { ja: 90 }).jb, -45);

// a sketch drives servo angles and pins in its own time
const io = { pins: {}, servos: {}, analog: () => 512 };
const code = '#include <Servo.h>\nServo s;\nint a = 10;\nvoid setup() { s.attach(9); pinMode(13, OUTPUT); }\nvoid loop() { s.write(a); a += 10; if (a > 170) a = 10; digitalWrite(13, a > 90 ? HIGH : LOW); delay(100); }';
const r = Run.create(code, io);
r.run(50);
assert.equal(io.servos[9], 10);
r.run(1000);
assert.ok(io.servos[9] > 90 && io.servos[9] <= 120, 'ten steps later: ' + io.servos[9]);
assert.ok(io.pins[13] > 0);
assert.throws(() => Run.create('void loop( {', io));
// a half-typed sketch gives an error, never a hang
{
  const t0 = Date.now();
  for (let i = 20; i < code.length; i++) { try { Run.parse(code.slice(0, i)); } catch (e) { assert.match(e.message, /^Line \d+/); } }
  assert.ok(Date.now() - t0 < 3000);
}

(async () => {
  const load = (await import('@mujoco/mujoco')).default, mj = await load({ print: () => {}, printErr: () => {} });
  const play = (d, bodies, sec, ctrl, opt) => {
    const s = Mo.scene(d, bodies, Object.assign({ free: true }, opt)), model = mj.MjModel.from_xml_string(s.xml), data = new mj.MjData(model);
    if (ctrl) ctrl.forEach((v, i) => { data.ctrl[i] = v; });
    while (data.time < sec - 1e-9) mj.mj_step(model, data);
    const x = Array.from(data.xpos).map((v) => v * 1000), q = Array.from(data.xquat);
    data.delete(); model.delete();
    return (id) => { const b = s.order.indexOf(id) + 1; return { pos: x.slice(b * 3, b * 3 + 3), quat: q.slice(b * 4, b * 4 + 4) }; };
  };
  const cube = (at, mass) => ({ mass, boxes: [{ size: [20, 20, 20], at }], bounds: { min: at.map((v) => v - 10), max: at.map((v) => v + 10) } });
  // falling 0.1 s: ½·g·t²; then it rests on the floor
  const free = { parts: [{ id: 'c' }], joints: [] };
  near(play(free, { c: cube([0, 0, 10], 0.05) }, 0.1, null, { gap: 200 })('c').pos[2], -49.05, 1, 'free fall');
  near(play(free, { c: cube([0, 0, 10], 0.05) }, 1, null, { gap: 30 })('c').pos[2], -30, 0.5, 'rests on the floor');
  // a bolted servo arm reaches the angle it is told
  const bolted = { parts: doc.parts, joints: [{ id: 'g', type: 'fixed', a: 'ground', b: 'base' }, doc.joints[0]] };
  const got = play(bolted, { base: cube([0, 0, 10], 0.1), arm: cube([40, 0, 100], 0.02) }, 1.5, [Math.PI / 4])('arm').quat;
  near((2 * Math.acos(Math.min(1, Math.abs(got[0]))) * 180) / Math.PI, 45, 2, 'servo angle');
  const turned = (o) => (2 * Math.atan2(o.quat[3], o.quat[0]) * 180) / Math.PI, spin = play(pair, { a: cube([0, 0, 10], 0.01), b: cube([25, 0, 10], 0.01) }, 0.3, [5]);
  assert.ok(turned(spin('a')) > 5, 'the driver turns: ' + turned(spin('a')));
  near(turned(spin('b')), turned(spin('a')) * -0.5, 0.5, 'driven gear');
  console.log('Motion checks passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
