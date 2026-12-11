// ElectriCAD damage model. The solver says what every part is carrying; this
// says what that does to the part over time. Each part gets a stress ratio
// (what it carries ÷ what it is rated for) on the axis that kills it:
// power for resistors and regulators, current for LEDs, diodes, transistors,
// batteries and motors, voltage for capacitors, coils and modules. Heat
// builds like real I²t heating: nothing below the rating, slowly at 120%,
// almost instantly at 5×. A part that cooks through fails the way the real
// one does (open or short), the solver re-runs with the failure in place,
// and failures can cascade. Pure logic, no DOM: the canvas draws the result.
(function (root) {
  // stage thresholds on accumulated heat (1 = failed)
  const STAGE = { hot: 0.15, stressed: 0.35, smoking: 0.7 };
  const COOL_RATE = 0.12;       // heat shed per second once back in spec
  const FIRE_RATIO = 4;         // overloads this far past the rating burn
  const FIRE_SECONDS = 6;       // how long a burning part keeps burning

  // per-type rule: which axis, default rating, time constant (seconds to
  // fail at 2× stress is tau/3), how it fails and how that looks
  const LED_IMAX = { red: 0.03, orange: 0.03, yellow: 0.03, green: 0.025, blue: 0.025, white: 0.025 };
  const RULES = {
    resistor:  { axis: 'power', rating: (p) => p.watts || 0.25, tau: 2.5, mode: 'open', look: 'char',
                 why: 'burned out from too much power' },
    ldr:       { axis: 'power', rating: (p) => p.watts || 0.1, tau: 2, mode: 'open', look: 'char', why: 'overheated' },
    thermistor:{ axis: 'power', rating: (p) => p.watts || 0.2, tau: 2, mode: 'open', look: 'char', why: 'overheated' },
    pot:       { axis: 'power', rating: (p) => p.watts || 0.125, tau: 2, mode: 'open', look: 'char', why: 'track burned through' },
    led:       { axis: 'current', rating: (p) => p.ifmax || LED_IMAX[p.color] || 0.03, tau: 0.4, mode: 'open', look: 'darken',
                 why: 'overcurrent, the die burned out' },
    diode:     { axis: 'current', rating: (p) => p.ifmax || 1, tau: 0.6, mode: 'short', look: 'smoke', why: 'junction overheated' },
    schottky:  { axis: 'current', rating: (p) => p.ifmax || 1, tau: 0.6, mode: 'short', look: 'smoke', why: 'junction overheated' },
    zener:     { axis: 'power', rating: (p) => p.watts || 0.5, tau: 0.6, mode: 'short', look: 'smoke', why: 'over its power rating' },
    npn:       { axis: 'channel', rating: (p) => p.icmax || 0.6, tau: 0.4, mode: 'short', look: 'smoke',
                 why: 'collector overcurrent, failed short' },
    pnp:       { axis: 'channel', rating: (p) => p.icmax || 0.6, tau: 0.4, mode: 'short', look: 'smoke',
                 why: 'collector overcurrent, failed short' },
    nmos:      { axis: 'channel', rating: (p) => p.idmax || 30, tau: 0.5, mode: 'short', look: 'smoke', why: 'drain overcurrent' },
    pmos:      { axis: 'channel', rating: (p) => p.idmax || 12, tau: 0.5, mode: 'short', look: 'smoke', why: 'drain overcurrent' },
    capE:      { axis: 'capV', rating: (p) => p.vr || 16, tau: 1.6, mode: 'open', look: 'bulge', polar: true, fireLow: 8,
                 why: 'over its voltage rating, the can vented' },
    capC:      { axis: 'capV', rating: (p) => p.vr || 50, tau: 0.6, mode: 'short', look: 'crack', why: 'dielectric broke down' },
    reg7805:   { axis: 'power', rating: (p) => p.watts || 2, tau: 4, mode: 'open', look: 'smoke', vinMax: 35,
                 why: 'too much heat, (Vin − Vout) × I past the package limit' },
    reg33:     { axis: 'power', rating: (p) => p.watts || 1, tau: 3, mode: 'open', look: 'smoke', vinMax: 15,
                 why: 'too much heat for the package' },
    lm317:     { axis: 'power', rating: (p) => p.watts || 2, tau: 4, mode: 'open', look: 'smoke', vinMax: 40, why: 'overheated' },
    linreg:    { axis: 'power', rating: (p) => p.watts || 1, tau: 3, mode: 'open', look: 'smoke', vinMax: (p) => p.vinmax || 16,
                 why: 'overheated' },
    bat9v:     { axis: 'current', rating: (p) => p.amps || 0.8, tau: 5, mode: 'open', look: 'swell', why: 'shorted, cell overheated' },
    bat4aa:    { axis: 'current', rating: (p) => p.amps || 3, tau: 5, mode: 'open', look: 'swell', why: 'shorted, cells overheated' },
    cr2032:    { axis: 'current', rating: (p) => p.amps || 0.03, tau: 6, mode: 'open', look: 'swell', why: 'drained far too hard' },
    lipo:      { axis: 'current', rating: (p) => p.amps || 2, tau: 3, mode: 'open', look: 'swell', fireLow: 2.5,
                 why: 'overdrawn, the pouch swelled and vented' },
    dcmotor:   { axis: 'current', rating: (p) => p.amps || 1.2, tau: 4, mode: 'open', look: 'smoke', why: 'winding overheated' },
    vibmotor:  { axis: 'current', rating: (p) => p.amps || 0.12, tau: 3, mode: 'open', look: 'smoke', why: 'winding overheated' },
    stepper:   { axis: 'current', rating: (p) => p.amps || 1.5, tau: 5, mode: 'open', look: 'smoke', why: 'coils overheated' },
    relay:     { axis: 'vmax', rating: (p) => (p.coilV || 5) * 1.5, tau: 4, mode: 'open', look: 'smoke', why: 'coil overvoltage' },
    buzzer:    { axis: 'vmax', rating: (p) => p.vmax || 7, tau: 2, mode: 'open', look: 'smoke', why: 'overvoltage' },
    ammeter:   { axis: 'meterA', rating: (p) => p.amps || 5, tau: 0.05, mode: 'open', look: 'flash', why: 'its fuse blew' },
    psu:       { axis: 'current', rating: (p) => (p.watts && p.volts ? p.watts / p.volts : p.amps || 2), tau: 2, mode: 'open',
                 look: 'smoke', why: 'overloaded, the supply shut down' }
  };
  const TYPICAL_FAIL = { open: 'failed open (no longer conducts)', short: 'failed short (now conducts like a wire)' };

  function ratingOf(rule, part) {
    return typeof rule.rating === 'function' ? rule.rating(part) : rule.rating;
  }

  // the stress on one part right now: { ratio, axis, value, rating, rule }
  function stressOf(part, st, result) {
    if (!st || st.failed) return null;
    const rule = RULES[part.type];
    let best = null;
    const consider = (ratio, axis, value, rating, r) => {
      if (!Number.isFinite(ratio)) return;
      if (!best || ratio > best.ratio) best = { ratio, axis, value, rating, rule: r };
    };
    if (rule) {
      const rating = ratingOf(rule, part);
      if (rule.axis === 'power') consider(st.power / rating, 'power', st.power, rating, rule);
      else if (rule.axis === 'current') consider(st.current / rating, 'current', st.current, rating, rule);
      else if (rule.axis === 'channel') consider((st.channelI || 0) / rating, 'current', st.channelI || 0, rating, rule);
      else if (rule.axis === 'meterA') {
        const a = st.reading ? Math.abs(st.reading.value) : 0;
        consider(a / rating, 'current', a, rating, rule);
      } else if (rule.axis === 'vmax') consider(st.vmax / rating, 'voltage', st.vmax, rating, rule);
      else if (rule.axis === 'capV') {
        const v = st.capV || 0;
        consider(Math.abs(v) / rating, 'voltage', Math.abs(v), rating, rule);
        // a reversed electrolytic is a short through a destroyed oxide layer:
        // even a volt backwards cooks it within seconds
        if (rule.polar && v < -0.5) consider(1 + (-v) / 1.5, 'reverse', -v, 0, { ...rule, why: 'wired backwards, the can bulged and vented' });
      }
      if (rule.vinMax && st.vin != null) {
        const vm = typeof rule.vinMax === 'function' ? rule.vinMax(part) : rule.vinMax;
        consider(st.vin / vm, 'voltage', st.vin, vm, { ...rule, why: 'input over its absolute maximum' });
      }
    }
    // the part's own datasheet ratings: voltage past the absolute maximum
    if (part.ratings && part.ratings.pairs && result) {
      for (const pr of part.ratings.pairs) {
        if (pr.abs == null) continue;
        const vp = portVolts(result, part, pr.p), vn = portVolts(result, part, pr.n);
        if (vp == null || vn == null) continue;
        const dv = vp - vn;
        if (dv > 0) consider(dv / pr.abs, 'voltage', dv, pr.abs,
          { tau: 1, mode: 'open', look: 'smoke', why: 'over its ' + pr.abs + 'V absolute maximum' + (pr.name ? ' (' + pr.name + ')' : '') });
        if (dv < -0.5) consider(1 + (-dv) / 2, 'reverse', -dv, 0,
          { tau: 1.5, mode: 'open', look: 'smoke', why: 'powered backwards' });
      }
    }
    return best;
  }

  function portVolts(result, part, id) {
    const k = 'part:' + part.uid + ':' + id;
    if (!result.netOf || !result.netOf.has(k)) return null;
    return result.netVolts[result.netOf.get(k)];
  }

  // heating rate in "fractions of a failure per second"
  function heatRate(ratio, tau) {
    if (ratio <= 1) return 0;
    return (ratio * ratio - 1) / (3 * tau);
  }

  function stageOf(d) {
    if (d.failed) return 'destroyed';
    if (d.heat >= STAGE.smoking) return 'smoking';
    if (d.heat >= STAGE.stressed) return 'stressed';
    if (d.heat >= STAGE.hot || d.ratio > 0.85) return 'hot';
    return 'ok';
  }

  function newState() {
    return { parts: {}, pins: {}, boardDead: false, log: [], t: 0 };
  }

  // Advance the damage state by dt seconds against one solved circuit.
  // Returns { changed } — true when something just failed and the solver
  // must re-run with the failure in place.
  function step(state, circuit, result, dt) {
    state.t += dt;
    let changed = false;
    const now = state.t;
    for (const part of circuit.parts) {
      const st = result.partState[part.uid];
      const d = state.parts[part.uid] || (state.parts[part.uid] = { heat: 0, ratio: 0, peak: 0 });
      if (d.failed) {
        if (d.fireUntil && now > d.fireUntil) d.fireUntil = 0;
        d.stage = 'destroyed';
        continue;
      }
      const s = stressOf(part, st, result);
      d.ratio = s ? s.ratio : 0;
      d.axis = s ? s.axis : null;
      d.value = s ? s.value : 0;
      d.rating = s ? s.rating : 0;
      d.peak = Math.max(d.peak || 0, d.ratio);
      const rate = s ? heatRate(s.ratio, s.rule.tau || 1) : 0;
      if (rate > 0) d.heat += rate * dt;
      else d.heat = Math.max(0, d.heat - COOL_RATE * dt);
      if (d.heat >= 1) {
        d.heat = 1;
        d.failed = true;
        d.mode = s.rule.mode;
        d.look = s.rule.look;
        d.at = now;
        d.flash = now;
        d.why = s.rule.why;
        const fireAt = s.rule.fireLow || FIRE_RATIO;
        if (s.ratio >= fireAt && s.rule.look !== 'flash') d.fireUntil = now + FIRE_SECONDS * Math.min(3, s.ratio / fireAt);
        state.log.push({ t: now, uid: part.uid, name: part.name || part.type, type: part.type,
          ratio: s.ratio, axis: s.axis, value: s.value, rating: s.rating, mode: d.mode, why: d.why,
          fire: !!d.fireUntil, msg: describeFailure(part, s, d) });
        changed = true;
      }
      d.stage = stageOf(d);
    }
    // MCU pins: past 40 mA a pin's output stage burns out
    for (const [tele, I0] of Object.entries(result.pinCurrents || {})) {
      const d = state.pins[tele] || (state.pins[tele] = { heat: 0, ratio: 0 });
      if (d.failed) continue;
      d.ratio = I0 / 0.04;
      const rate = heatRate(d.ratio, 0.5);
      if (rate > 0) d.heat += rate * dt; else d.heat = Math.max(0, d.heat - COOL_RATE * dt);
      if (d.heat >= 1) {
        d.failed = true; d.at = now; d.heat = 1;
        state.log.push({ t: now, pin: Number(tele), ratio: d.ratio, axis: 'current', value: I0, rating: 0.04, mode: 'open',
          msg: `Pin ${pinLabel(circuit, tele)}: ${(I0 * 1000).toFixed(0)} mA through a pin rated 40 mA (${d.ratio.toFixed(1)}×). The pin's driver burned out and it no longer drives.` });
        changed = true;
      }
    }
    // overvoltage into a pin kills the whole chip
    for (const po of result.pinOver || []) {
      if (state.boardDead) break;
      const vcc = result.boardVolts || 5;
      const key = 'over' + po.tele;
      const d = state.pins[key] || (state.pins[key] = { heat: 0 });
      d.ratio = po.volts / (vcc + 0.6);
      d.heat += heatRate(d.ratio * 1.3, 0.3) * dt;
      if (d.heat >= 1) {
        state.boardDead = true;
        state.boardAt = now;
        state.log.push({ t: now, board: true, ratio: d.ratio, axis: 'voltage', value: po.volts, rating: vcc + 0.6, mode: 'open',
          msg: `Board fried: pin ${po.label} saw ${po.volts.toFixed(1)} V on a ${vcc} V chip. The input protection diodes failed and took the chip with them.` });
        changed = true;
      }
    }
    return { changed };
  }

  function pinLabel(circuit, tele) {
    const bp = (circuit.boardPins || []).find((b) => String(b.tele) === String(tele));
    return bp ? bp.label : tele;
  }

  function fmt(axis, v) {
    if (axis === 'power') return v >= 1 ? v.toFixed(2) + ' W' : (v * 1000).toFixed(0) + ' mW';
    if (axis === 'current') return v >= 1 ? v.toFixed(2) + ' A' : (v * 1000).toFixed(1) + ' mA';
    return v.toFixed(1) + ' V';
  }

  function describeFailure(part, s, d) {
    const nm = part.name || part.type;
    const what = s.axis === 'reverse' ? `${s.value.toFixed(1)} V backwards`
      : `${fmt(s.axis, s.value)} in a part rated ${fmt(s.axis, s.rating)} (${s.ratio.toFixed(1)}×)`;
    return `${nm}: ${what}. ${cap(s.rule.why)}; it ${TYPICAL_FAIL[d.mode]}${d.fireUntil ? ', and caught fire' : ''}.`;
  }
  const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : '');

  // what the solver needs to know: copies of parts with damage attached,
  // dead pins, and whether the board still works
  function applyToCircuit(state, circuit) {
    const parts = circuit.parts.map((p) => {
      const d = state.parts[p.uid];
      return d && d.failed ? { ...p, damage: { failed: true, mode: d.mode } } : p;
    });
    const deadPins = Object.entries(state.pins).filter(([k, d]) => d.failed && !k.startsWith('over')).map(([k]) => Number(k));
    return { ...circuit, parts, deadPins, boardDead: state.boardDead };
  }

  function repair(state, uid) {
    if (uid == null) {
      state.parts = {}; state.pins = {}; state.boardDead = false;
      state.log.push({ t: state.t, repair: true, msg: 'Everything repaired.' });
      return;
    }
    delete state.parts[uid];
    state.log.push({ t: state.t, repair: true, uid, msg: 'Part replaced with a fresh one.' });
  }

  // a compact form for saving in wiring.json (what you broke stays broken)
  function serialize(state) {
    const parts = {};
    for (const [uid, d] of Object.entries(state.parts)) {
      if (d.failed) parts[uid] = { failed: true, mode: d.mode, look: d.look, why: d.why };
    }
    const pins = {};
    for (const [k, d] of Object.entries(state.pins)) if (d.failed) pins[k] = { failed: true };
    return { parts, pins, boardDead: !!state.boardDead, log: state.log.slice(-50) };
  }
  function deserialize(j) {
    const s = newState();
    if (!j) return s;
    for (const [uid, d] of Object.entries(j.parts || {})) s.parts[uid] = { heat: 1, ratio: 0, peak: 0, stage: 'destroyed', ...d };
    for (const [k, d] of Object.entries(j.pins || {})) s.pins[k] = { heat: 1, ...d };
    s.boardDead = !!j.boardDead;
    s.log = Array.isArray(j.log) ? j.log.slice(-50).map((e) => ({ ...e, t: 0 })) : [];
    return s;
  }

  // the stress bars a part's details panel shows
  function stressBars(part, st, result) {
    const s = stressOf(part, st, result);
    if (!s) return [];
    return [{ axis: s.axis, value: s.value, rating: s.rating, ratio: s.ratio, label: fmt(s.axis === 'reverse' ? 'voltage' : s.axis, s.value) +
      (s.rating ? ' of ' + fmt(s.axis, s.rating) : ' backwards') }];
  }

  const api = { RULES, STAGE, FIRE_RATIO, newState, step, stressOf, applyToCircuit, repair, serialize, deserialize,
                stressBars, heatRate, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADDamage = api;
})(typeof window !== 'undefined' ? window : globalThis);
