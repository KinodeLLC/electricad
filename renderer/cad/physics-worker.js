// Runs the scene from motion.js in MuJoCo (Apache-2.0) and reports where
// every part is, which parts touch, and how hard each motor works.
import load from '../../node_modules/@mujoco/mujoco/mujoco.js';
let mj = null, model = null, data = null, order = [], names = [], motors = [];
const drop = () => { if (data) data.delete(); if (model) model.delete(); data = model = null; };
const cmds = {
  async start({ xml, order: o, motors: m }) {
    if (!mj) mj = await load({ print: () => {}, printErr: () => {} });
    drop();
    model = mj.MjModel.from_xml_string(xml);
    data = new mj.MjData(model);
    order = o; motors = m || [];
    names = ['ground', ...order];
    mj.mj_forward(model, data);
    return cmds.state();
  },
  state() {
    const x = data.xpos, q = data.xquat, bodies = {}, hits = new Map();
    order.forEach((id, i) => { const b = i + 1; bodies[id] = { pos: [x[b * 3] * 1000, x[b * 3 + 1] * 1000, x[b * 3 + 2] * 1000], quat: [q[b * 4], q[b * 4 + 1], q[b * 4 + 2], q[b * 4 + 3]] }; });
    const n = data.ncon, gb = model.geom_bodyid, cs = data.contact;
    for (let i = 0; i < n; i++) {
      const c = cs.get(i);
      if (!c) continue;
      const g1 = c.geom1 != null ? c.geom1 : c.geom[0], g2 = c.geom2 != null ? c.geom2 : c.geom[1], a = names[gb[g1]], b = names[gb[g2]];
      if (a && b && a !== b && a !== 'ground' && b !== 'ground') hits.set([a, b].sort().join('|'), [a, b]);
      if (c.delete) c.delete();
    }
    if (cs.delete) cs.delete();
    const f = data.actuator_force, load = {};
    motors.forEach((id, i) => { load[id] = f[i]; });
    return { time: data.time, bodies, hits: [...hits.values()], load, bad: !Number.isFinite(x[3] || 0) };
  },
  // ctrl: one number per motor (radians or metres for a servo, per second for a drive)
  step({ ms, ctrl }) {
    if (!data) throw new Error('Start the simulation first');
    const u = data.ctrl;
    (ctrl || []).forEach((v, i) => { u[i] = v; });
    const end = data.time + ms / 1000;
    let n = 0;
    while (data.time < end - 1e-9 && n++ < 200) mj.mj_step(model, data);
    return cmds.state();
  },
  stop() { drop(); return true; }
};
let queue = Promise.resolve();
self.onmessage = (ev) => {
  const { id, cmd, args } = ev.data;
  queue = queue.then(async () => {
    try { self.postMessage({ id, ok: true, result: await cmds[cmd](args || {}) }); }
    catch (e) { self.postMessage({ id, ok: false, error: String((e && e.message) || e).replace(/^MuJoCo Error:\s*/, '') }); }
  });
};
