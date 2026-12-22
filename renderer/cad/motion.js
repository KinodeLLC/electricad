// Joints and motion: where parts go when a joint turns, and the scene that
// the physics engine (MuJoCo) runs. Pure functions, no DOM.
(function (root) {
  'use strict';
  // typical published figures for common hobby parts at about 5 V. Every one can
  // be changed on the joint; check the datasheet of the part you own.
  const MOTORS = {
    sg90: { name: 'Micro servo (SG90 class)', kind: 'servo', torque: 176, speed: 600, range: 180, grams: 9 },
    mg996r: { name: 'Standard servo (MG996R class)', kind: 'servo', torque: 920, speed: 315, range: 180, grams: 55 },
    tt: { name: 'TT gear motor (1:48)', kind: 'dc', torque: 78, speed: 1200, grams: 30 },
    n20: { name: 'N20 gear motor (100 rpm)', kind: 'dc', torque: 150, speed: 600, grams: 10 }
  };
  const unit = (v) => { const l = Math.hypot(...v); return l ? v.map((x) => x / l) : [0, 0, 1]; };
  // 3×4 matrices, row by row
  const I34 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  function mul(a, b) {
    const o = new Array(12);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0);
    return o;
  }
  const point = (m, p) => [0, 1, 2].map((r) => m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3]);
  const turnVec = (m, p) => [0, 1, 2].map((r) => m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2]);
  function about(at, axis, deg) {
    const [x, y, z] = unit(axis), a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c;
    const R = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
    const m = [R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0], p = turnVec(m, at);
    m[3] = at[0] - p[0]; m[7] = at[1] - p[1]; m[11] = at[2] - p[2];
    return m;
  }
  // one parent per part; a part joined twice keeps its first joint
  function chain(doc) {
    const by = {}, problems = [];
    for (const j of doc.joints) {
      if (by[j.b]) { problems.push(`${j.b} already hangs from another joint, so ${j.name || j.id} is ignored`); continue; }
      by[j.b] = j;
    }
    for (const p of doc.parts) {
      const seen = new Set([p.id]);
      for (let j = by[p.id]; j && j.a && j.a !== 'ground'; j = by[j.a]) { if (seen.has(j.a)) { problems.push(`The joints of ${p.name} go round in a circle`); delete by[p.id]; break; } seen.add(j.a); }
    }
    return { by, problems };
  }
  // a joint that follows another (gears, belts) takes its angle from it
  function coupled(doc, q) {
    const out = Object.assign({}, q), by = Object.fromEntries(doc.joints.map((j) => [j.id, j]));
    const of = (j, seen) => { const w = j.with && by[j.with.joint]; return !w || seen.includes(w.id) ? Number((q || {})[j.id]) || 0 : of(w, seen.concat(w.id)) * (Number(j.with.ratio) || 0); };
    for (const j of doc.joints) if (j.with) out[j.id] = of(j, [j.id]);
    return out;
  }
  // q: joint id → angle in degrees or slide in mm. Returns part id → matrix.
  function pose(doc, q) {
    const { by } = chain(doc), out = {};
    q = coupled(doc, q);
    const get = (id) => {
      if (out[id]) return out[id];
      const j = by[id];
      if (!j) return (out[id] = I34());
      const up = j.a && j.a !== 'ground' ? get(j.a) : I34(), v = Number((q || {})[j.id]) || 0;
      let own = I34();
      if (j.type === 'hinge' || j.type === 'wheel') own = about(j.at || [0, 0, 0], j.axis || [0, 0, 1], v);
      else if (j.type === 'slider') { const a = unit(j.axis || [0, 0, 1]); own[3] = a[0] * v; own[7] = a[1] * v; own[11] = a[2] * v; }
      return (out[id] = mul(up, own));
    };
    for (const p of doc.parts) get(p.id);
    return out;
  }
  function limits(j) {
    if (j.type === 'wheel') return [-360, 360];
    const d = j.type === 'slider' ? [0, 20] : [-90, 90];
    return [Number.isFinite(j.min) ? j.min : d[0], Number.isFinite(j.max) ? j.max : d[1]];
  }
  const below = (doc, id) => { const out = new Set([id]); let grew = true; while (grew) { grew = false; for (const j of doc.joints) if (out.has(j.a) && !out.has(j.b)) { out.add(j.b); grew = true; } } return out; };
  // the most a motor has to hold against gravity anywhere in its range.
  // bodies: part id → {mass kg, center [x,y,z] mm}; load: extra kg at a point on a part
  function holdTorque(doc, joint, bodies, loads) {
    const [lo, hi] = limits(joint), moved = below(doc, joint.b);
    let worst = 0, at = lo;
    for (let i = 0; i <= 36; i++) {
      const v = lo + ((hi - lo) * i) / 36, P = pose(doc, { [joint.id]: v }), up = joint.a && joint.a !== 'ground' && P[joint.a] ? P[joint.a] : I34();
      const o = point(up, joint.at || [0, 0, 0]), ax = unit(turnVec(up, joint.axis || [0, 0, 1]));
      let t = 0;
      const add = (kg, p) => {
        const f = [0, 0, -9.81 * kg], r = p.map((x, k) => x - o[k]);
        if (joint.type === 'slider') { t += f[2] * ax[2]; return; }
        const c = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
        t += c[0] * ax[0] + c[1] * ax[1] + c[2] * ax[2];
      };
      for (const id of moved) if (bodies[id]) add(bodies[id].mass, point(P[id], bodies[id].center));
      for (const l of loads || []) if (moved.has(l.part)) add(l.kg, point(P[l.part], l.at));
      if (Math.abs(t) > worst) { worst = Math.abs(t); at = v; }
    }
    return { torque: worst, at, moved: [...moved] };      // N·mm, or N for a slider
  }
  function motorOf(j) {
    const m = j.motor;
    if (!m) return null;
    const base = MOTORS[m.model] || MOTORS[m.kind === 'dc' ? 'tt' : 'sg90'];
    return { kind: m.kind || base.kind, torque: m.torque > 0 ? m.torque : base.torque, speed: m.speed > 0 ? m.speed : base.speed, part: m.part || null, pin: m.pin, pinB: m.pinB, center: m.center == null ? 90 : m.center, invert: !!m.invert, grams: m.grams > 0 ? m.grams : base.grams, name: base.name, model: m.model || (m.kind === 'dc' ? 'tt' : 'sg90') };
  }
  const x = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const f = (n) => (Math.abs(n) < 1e-9 ? '0' : String(+n.toFixed(6)));
  // Every body's frame sits on the design's origin, so the engine's position and
  // rotation of a body is exactly how far the drawn part has moved.
  // bodies: part id → {mass, boxes:[{size,at}], bounds}
  function scene(doc, bodies, o) {
    const opt = o || {}, { by, problems } = chain(doc), kids = {}, roots = [], order = [], act = [], skip = [];
    for (const p of doc.parts) {
      if (!bodies[p.id]) continue;
      const j = by[p.id], up = j && j.a && j.a !== 'ground' && bodies[j.a] ? j.a : null;
      if (up) (kids[up] = kids[up] || []).push(p.id); else roots.push(p.id);
      if (up) skip.push([up, p.id]);
    }
    const mm = (v) => v.map((n) => f(n / 1000)).join(' ');
    const write = (id, depth) => {
      const b = bodies[id], j = by[id], pad = '  '.repeat(depth + 2), rootFree = depth === 0 && !j && opt.free;
      order.push(id);
      let s = `${pad}<body name="${x(id)}">\n`;
      if (rootFree) s += `${pad}  <freejoint name="free:${x(id)}"/>\n`;
      else if (j && j.type !== 'fixed') {
        const lim = limits(j), slide = j.type === 'slider', m = motorOf(j);
        const range = j.type === 'wheel' ? 'limited="false"' : `limited="true" range="${slide ? mm(lim) : lim.map(f).join(' ')}"`;
        s += `${pad}  <joint name="${x(j.id)}" type="${slide ? 'slide' : 'hinge'}" pos="${mm(j.at || [0, 0, 0])}" axis="${unit(j.axis || [0, 0, 1]).map(f).join(' ')}" ${range} damping="${slide ? 2 : 0.002}" armature="${slide ? 0.01 : m && m.kind === 'dc' ? 0.0002 : 0.00002}"/>\n`;
        if (m) {
          const peak = f(slide ? m.torque / 5 : m.torque / 1000);          // a slider gets a 5 mm pinion
          act.push(m.kind === 'dc'
            ? `<velocity name="${x(j.id)}" joint="${x(j.id)}" kv="${slide ? 40 : f(peak / ((m.speed * Math.PI) / 180))}" forcelimited="true" forcerange="-${peak} ${peak}"/>`
            : `<position name="${x(j.id)}" joint="${x(j.id)}" kp="${slide ? 400 : 1.5}" kv="${slide ? 8 : 0.03}" forcelimited="true" forcerange="-${peak} ${peak}"/>`);
        }
      }
      if (j && j.type === 'wheel' && b.bounds) {
        // a true cylinder rolls; stacked cubes would bump
        const a = unit(j.axis || [0, 0, 1]), k = a.map(Math.abs).indexOf(Math.max(...a.map(Math.abs))), sz = b.bounds.max.map((q, i) => q - b.bounds.min[i]);
        const c = b.bounds.max.map((q, i) => (q + b.bounds.min[i]) / 2), r = Math.max(...sz.filter((_, i) => i !== k)) / 2;
        const from = c.slice(), to = c.slice(); from[k] = b.bounds.min[k]; to[k] = b.bounds.max[k];
        s += `${pad}  <geom type="cylinder" fromto="${mm(from)} ${mm(to)}" size="${f(r / 1000)}" mass="${f(b.mass)}" friction="0.8 0.005 0.0001"/>\n`;
      } else {
        const tot = b.boxes.reduce((q, g) => q + g.size[0] * g.size[1] * g.size[2], 0) || 1;
        for (const g of b.boxes) s += `${pad}  <geom type="box" pos="${mm(g.at)}" size="${mm(g.size.map((q) => q / 2))}" mass="${f(Math.max(1e-6, (b.mass * g.size[0] * g.size[1] * g.size[2]) / tot))}"/>\n`;
      }
      // the motors a part carries weigh something too
      for (const k of kids[id] || []) { const m = motorOf(by[k]); if (m && by[k].type !== 'fixed') s += `${pad}  <geom type="sphere" pos="${mm(by[k].at || [0, 0, 0])}" size="0.005" mass="${f(m.grams / 1000)}" contype="0" conaffinity="0"/>\n`; }
      for (const k of kids[id] || []) s += write(k, depth + 1);
      return s + `${pad}</body>\n`;
    };
    const tree = roots.map((id) => write(id, 0)).join('');
    // followers turn with their driver through the joint, not through tooth contact
    const link = Object.values(by).filter((j) => j.with && by[j.b] === j && bodies[j.b] && j.type !== 'fixed').map((j) => ({ j, w: doc.joints.find((x) => x.id === j.with.joint) })).filter(({ j, w }) => w && w !== j && by[w.b] === w && bodies[w.b] && w.type !== 'fixed');
    for (const { j, w } of link) skip.push([j.b, w.b]);
    const scaleOf = (j) => (j.type === 'slider' ? 0.001 : Math.PI / 180);
    // parts drawn touching would fight at the start
    for (const p of opt.touching || []) skip.push(p);
    const uniq = [...new Map(skip.map((p) => [p.slice().sort().join('|'), p])).values()];
    const low = Math.min(0, ...Object.values(bodies).map((b) => (b.bounds ? b.bounds.min[2] : 0)));
    const xml = `<mujoco model="design">
  <compiler angle="degree" autolimits="true" boundmass="0.000001" boundinertia="0.0000000001"/>
  <option timestep="0.001" integrator="implicitfast" gravity="0 0 ${opt.gravity === false ? 0 : -9.81}"/>
  <default><geom friction="0.6 0.005 0.0001" solref="0.004 1" condim="4"/></default>
  <worldbody>
${opt.floor === false ? '' : `    <geom name="floor" type="plane" size="5 5 0.1" pos="0 0 ${f((low - (opt.gap || 0)) / 1000)}"/>\n`}${tree}  </worldbody>
${act.length ? `  <actuator>\n    ${act.join('\n    ')}\n  </actuator>\n` : ''}${link.length ? `  <equality>\n${link.map(({ j, w }) => `    <joint joint1="${x(j.id)}" joint2="${x(w.id)}" polycoef="0 ${f(((Number(j.with.ratio) || 0) * scaleOf(j)) / scaleOf(w))} 0 0 0"/>`).join('\n')}\n  </equality>\n` : ''}${uniq.length ? `  <contact>\n${uniq.map(([a, b]) => `    <exclude body1="${x(a)}" body2="${x(b)}"/>`).join('\n')}\n  </contact>\n` : ''}</mujoco>`;
    return { xml, order, problems, motors: act.length };
  }
  const api = { MOTORS, chain, pose, coupled, about, mul, point, turnVec, limits, below, holdTorque, motorOf, scene, identity: I34 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADMotion3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
