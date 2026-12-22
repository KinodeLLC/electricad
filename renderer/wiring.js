// Wiring designer + live circuit simulation. Parts are draggable nodes with
// typed ports; the current board is a node whose ports are its real pins.
// Wires connect ports — click-click or drag, in any color — and RUN turns on
// the electricity: ElectriCADSim solves the circuit and the canvas shows exactly
// what would happen — current animating along each wire (direction and
// thickness are real), LEDs lighting at their actual brightness, reversed
// parts staying dark, and a safety strip calling out shorts, overcurrent,
// out-of-spec voltages, fire and shock risks BEFORE you build it for real.
// Every part carries its knowledge (ElectriCADParts): how it works, what voltage
// it is designed for, how it fails, and its canonical hookup schematic in
// canvas-native form. The canvas pans (drag empty space), zooms (wheel),
// and undoes (Ctrl+Z / Ctrl+Y).
/* global ELECTRICAD_BOARDS, ElectriCADSim, ElectriCADParts, ElectriCADHistory, ElectriCADDamage, ElectriCADSimFX */
window.ElectriCADWiring = (function () {
  const NS = 'http://www.w3.org/2000/svg';

  const WIRE_COLORS = ['#ff5c5c', '#111111', '#ff9d3f', '#ffd94a', '#3fd07a',
                       '#4aa3ff', '#c77dff', '#e8e8e8', '#8b5a2b'];

  const P = window.ElectriCADParts;
  const PART_GROUPS = P.PART_GROUPS;
  const PARTS = P.PARTS;
  const PART_INFO = P.PART_INFO;
  const HOOKUPS = P.HOOKUPS;
  const RECIPES = P.RECIPES;

  let ctx = null;
  let root = null, svg = null, canvasEl = null, nodesEl = null, warnEl = null, barInfo = null, zoomLabel = null;
  let model = null;     // { parts, wires: [{from,to,color?}], boardX, boardY, manualPins, view }
  let pending = null;   // port key waiting for its second click
  let ghost = null;     // {fromKey, x, y} screen-space preview wire
  let dragWire = null;  // active drag-to-wire {fromKey}
  let suppressClick = false;
  let selWire = -1;
  let selPart = 0;      // uid of the selected part (Delete / Ctrl+D)
  let uidSeq = 1;
  let simOn = false;
  let simResult = null;
  let simTimer = null;
  // damage done to parts and pins; persisted with the wiring so what you
  // broke stays broken until you repair it
  const DMG = window.ElectriCADDamage;
  let damage = DMG.newState();
  let lastSimAt = 0;
  let fx = null;
  let loopHighlight = null;          // Set of wire indexes in the traced loop
  let lastCircuit = null;
  const FX_KEY = 'ec_simfx';
  let fxPrefs = { speed: 1, paused: false, electron: false, damage: true, sound: false, heatmap: false };
  try { fxPrefs = { ...fxPrefs, ...JSON.parse(localStorage.getItem(FX_KEY) || '{}') }; } catch (e) { /* defaults */ }
  const saveFxPrefs = () => { try { localStorage.setItem(FX_KEY, JSON.stringify(fxPrefs)); } catch (e) { /* ok */ } };
  // jumper wire: ~1 A before 22 AWG gets warm, so that is where it glows red
  const WIRE_SAFE_AMPS = 1;
  const hist = ElectriCADHistory.makeHistory(120);

  // ---- helpers --------------------------------------------------------------
  function portType(key) {
    const [kind, uid, portId] = key.split(':');
    if (kind === 'board') {
      const pin = ctx.getBoardDef().pins[Number(uid)];
      if (!pin) return 'sig';
      return pin.power === 'gnd' ? 'neg' : pin.power ? 'pos' : 'sig';
    }
    const part = model.parts.find((p) => p.uid === Number(uid));
    const def = P.defOf(part);
    const port = def && def.ports.find((p) => p.id === portId);
    return (port && port.type) || 'sig';
  }
  const defaultColor = (a, b) => {
    const t = portType(a) + portType(b);
    if (t.includes('pos')) return WIRE_COLORS[0];
    if (t.includes('neg')) return WIRE_COLORS[1];
    return WIRE_COLORS[2];
  };
  const partDef = (type) => PARTS.find((d) => d.type === type);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const U = window.ElectriCADUtil;
  const sep = (dir) => (dir.includes('\\') ? '\\' : '/');

  function removePart(uid) {
    mutate(() => {
      model.parts = model.parts.filter((p) => p.uid !== uid);
      model.wires = model.wires.filter((w) =>
        !w.from.startsWith('part:' + uid + ':') && !w.to.startsWith('part:' + uid + ':'));
    });
    if (selPart === uid) selPart = 0;
  }
  function duplicatePart(uid) {
    const src = model.parts.find((p) => p.uid === uid);
    if (!src) return;
    const copy = JSON.parse(JSON.stringify(src));
    copy.uid = uidSeq++;
    copy.x = (src.x || 0) + 30; copy.y = (src.y || 0) + 30;
    mutate(() => { model.parts.push(copy); });
    selPart = copy.uid;
    render();
  }
  async function renamePart(part) {
    const r = await window.electricadDialog({ title: 'Rename part', okLabel: 'Rename',
      fields: [{ key: 'n', label: 'Name (used for #define names in pins.h)', value: part.name }] });
    if (r && r.n.trim()) mutate(() => { part.name = r.n.trim().slice(0, 40); });
  }

  // ---- history: snapshots exclude the viewport (undo shouldn't jump it) ----
  function snapshot() {
    const { view, ...rest } = model;
    return rest;
  }
  function restore(m) {
    model = { ...m, view: model.view };
    uidSeq = Math.max(1, ...model.parts.map((p) => p.uid + 1), 1);
  }
  // every mutation goes through here: history, persist, repaint
  function mutate(fn) {
    hist.push(snapshot());
    fn();
    save();
    if (simOn) { render(); runSim(); } else render();
  }
  function undoRedo(redo) {
    const m = redo ? hist.redo(snapshot()) : hist.undo(snapshot());
    if (!m) return ctx.toast(redo ? 'Nothing to redo' : 'Nothing to undo', 1200);
    restore(m);
    pending = null; ghost = null; selWire = -1;
    save();
    if (simOn) { render(); runSim(); } else render();
  }

  // ---- persistence ----------------------------------------------------------
  function fileFor(dir) { return dir + (dir.includes('\\') ? '\\' : '/') + 'wiring.json'; }
  async function load() {
    model = { parts: [], wires: [], manualPins: {}, view: { x: 0, y: 0, z: 1 } };
    const dir = ctx.getProjectDir();
    if (!dir) return;
    try {
      const j = JSON.parse(await ctx.api.file.read(fileFor(dir)));
      if (j && Array.isArray(j.parts)) model = { manualPins: {}, view: { x: 0, y: 0, z: 1 }, ...j };
      if (!model.view) model.view = { x: 0, y: 0, z: 1 };
      uidSeq = Math.max(1, ...model.parts.map((p) => p.uid + 1), 1);
    } catch (e) { /* fresh canvas */ }
    damage = DMG.deserialize(model.damage);
    delete model.damage;
    loopHighlight = null;
    if (fx) fx.clear();
    hist.clear();
  }
  let pendingWiringWrite = Promise.resolve();
  function save() {
    const dir = ctx.getProjectDir();
    if (!dir) return Promise.resolve();
    const out = { ...model };
    const dj = typeof DMG !== 'undefined' && typeof damage !== 'undefined' ? DMG.serialize(damage) : null;
    if (dj && (Object.keys(dj.parts).length || Object.keys(dj.pins).length || dj.boardDead || dj.log.length)) out.damage = dj;
    else delete out.damage;
    const target = fileFor(dir), text = JSON.stringify(out, null, 2);
    pendingWiringWrite = pendingWiringWrite.catch(() => {}).then(() => ctx.api.file.write(target, text));
    pendingWiringWrite.catch((e) => ctx.toast('Could not save wiring: ' + e.message, 5000));
    return pendingWiringWrite;
  }
  function flushSave() { return pendingWiringWrite; }

  // ---- viewport: pan / zoom -------------------------------------------------
  function applyView() {
    const v = model.view;
    nodesEl.style.transformOrigin = '0 0';
    nodesEl.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
    paintGrid();
    if (zoomLabel) zoomLabel.textContent = Math.round(v.z * 100) + '%';
    scheduleWires();
  }
  // ---- grid: drawn in world units so it pans and zooms with the parts ------
  const GRID_KEY = 'ec_wgrid';
  let grid = { on: true, step: 20, snap: true };
  try { grid = { ...grid, ...JSON.parse(localStorage.getItem(GRID_KEY) || '{}') }; } catch (e) { /* defaults */ }
  const saveGrid = () => { try { localStorage.setItem(GRID_KEY, JSON.stringify(grid)); } catch (e) { /* ok */ } };
  function paintGrid() {
    if (!canvasEl || !model) return;
    const v = model.view;
    canvasEl.classList.toggle('grid-off', !grid.on);
    const minor = grid.step * v.z, major = minor * 5;
    canvasEl.style.setProperty('--gmin', minor + 'px');
    canvasEl.style.setProperty('--gmaj', major + 'px');
    canvasEl.style.backgroundPosition = `${v.x}px ${v.y}px`;
    canvasEl.classList.toggle('grid-fine', minor < 7);
    const b = root && root.querySelector('#wiringGrid'), sb = root && root.querySelector('#wiringSnap'), st = root && root.querySelector('#wiringGridStep');
    if (b) b.classList.toggle('on', grid.on);
    if (sb) sb.classList.toggle('on', grid.snap);
    if (st) st.value = String(grid.step);
  }
  function setGrid(patch, say) {
    grid = { ...grid, ...patch };
    saveGrid(); paintGrid();
    if (say) ctx.toast(say, 1200);
  }
  const snapW = (n) => (grid.snap ? Math.round(n / grid.step) * grid.step : Math.round(n));
  function screenToWorld(cx, cy) {
    const v = model.view;
    return { x: (cx - v.x) / v.z, y: (cy - v.y) / v.z };
  }
  function zoomAt(cx, cy, factor) {
    const v = model.view;
    const z2 = Math.min(2.5, Math.max(0.25, v.z * factor));
    v.x = cx - (cx - v.x) * (z2 / v.z);
    v.y = cy - (cy - v.y) * (z2 / v.z);
    v.z = z2;
    applyView();
    saveViewSoon();
  }
  function fitView() {
    const kids = [...nodesEl.children];
    if (!kids.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const k of kids) {
      x0 = Math.min(x0, k.offsetLeft); y0 = Math.min(y0, k.offsetTop);
      x1 = Math.max(x1, k.offsetLeft + k.offsetWidth);
      y1 = Math.max(y1, k.offsetTop + k.offsetHeight);
    }
    const cw = canvasEl.clientWidth, ch = canvasEl.clientHeight;
    const z = Math.min(1.4, Math.max(0.25, Math.min(cw / (x1 - x0 + 80), ch / (y1 - y0 + 80))));
    model.view.z = z;
    model.view.x = (cw - (x1 - x0) * z) / 2 - x0 * z;
    model.view.y = (ch - (y1 - y0) * z) / 2 - y0 * z;
    applyView();
    saveViewSoon();
  }
  let viewSaveT = null;
  function saveViewSoon() { clearTimeout(viewSaveT); viewSaveT = setTimeout(save, 600); }

  function viewportCenterWorld() {
    return screenToWorld(canvasEl.clientWidth / 2, canvasEl.clientHeight / 2);
  }

  // ---- pin states: real telemetry wins, manual drives the rest --------------
  function currentPinStates() {
    const map = new Map();
    const live = ctx.getPinStates() || [];
    const fresh = ctx.telemetryFresh && ctx.telemetryFresh();
    if (fresh) {
      for (const s of live) map.set(s.pin, s);
    }
    for (const [tele, v] of Object.entries(model.manualPins || {})) {
      if (!fresh) map.set(Number(tele), v === 'pullup' ? { mode: 'in', pull: 'up', level: 0 }
                                                     : { mode: 'out', level: v === 'high' ? 1 : 0 });
    }
    return map;
  }

  // ---- simulation loop ------------------------------------------------------
  function runSim() {
    const def = ctx.getBoardDef();
    const boardPins = def.pins.map((pin, i) => ({
      key: 'board:' + i, tele: pin.tele, label: pin.label, power: pin.power }));
    // parts go in with their knowledge-base ratings attached, so the solver
    // can judge every solved voltage against what the part is designed for
    const parts = model.parts.map((p) => {
      const rat = p.ratings || ((PART_INFO[p.type] || {}).ratings);
      return rat ? { ...p, ratings: rat } : p;
    });
    const circuit = {
      boardVolts: /esp|pico|pi|nodemcu|feather/.test(def.id) ? 3.3 : 5,
      wires: model.wires,
      parts,
      boardPins,
      pinStates: currentPinStates()
    };
    lastCircuit = circuit;
    simResult = ElectriCADSim.solve(DMG.applyToCircuit(damage, circuit));
    // damage builds with time: step it by the real time since the last run
    const now = performance.now();
    const dt = lastSimAt ? Math.min(0.5, (now - lastSimAt) / 1000) : 0;
    lastSimAt = now;
    if (fxPrefs.damage && dt > 0) {
      const before = damage.log.length;
      // a failure changes the circuit; re-solve until it settles (cascades)
      for (let k = 0; k < 4; k++) {
        const { changed } = DMG.step(damage, circuit, simResult, k ? 0 : dt);
        if (!changed) break;
        simResult = ElectriCADSim.solve(DMG.applyToCircuit(damage, circuit));
      }
      if (damage.log.length > before) {
        const fresh = damage.log.slice(before).filter((e) => !e.repair);
        for (const e of fresh) ctx.toast('💥 ' + e.msg, 6000);
        if (fxPrefs.sound) popSound(fresh.some((e) => e.fire));
        save();
        renderDamageLog();
        render();
      }
    }
    renderWarnings();
    drawWires();
    paintParts();
  }

  // a short synthesized pop (off unless switched on in the sim bar)
  let audio = null;
  function popSound(big) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const len = Math.floor(audio.sampleRate * (big ? 0.5 : 0.18));
      const buf = audio.createBuffer(1, len, audio.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, big ? 2 : 4);
      const src = audio.createBufferSource();
      const gain = audio.createGain();
      gain.gain.value = 0.35;
      src.buffer = buf; src.connect(gain); gain.connect(audio.destination); src.start();
    } catch (e) { /* no audio device */ }
  }

  function setSim(on) {
    simOn = on;
    root.querySelector('#wiringRun').innerHTML = on ? '<span class="wbig">■</span> Stop' : '<span class="wbig">▶</span> Run';
    root.querySelector('#wiringRun').classList.toggle('running', on);
    root.querySelector('#wiringSimBar').classList.toggle('hidden', !on);
    if (simTimer) { clearInterval(simTimer); simTimer = null; }
    lastSimAt = 0;
    loopHighlight = null;
    if (on) { runSim(); simTimer = setInterval(runSim, 150); }
    else { simResult = null; if (fx) fx.clear(); renderWarnings(); render(); }
  }

  // ---- the simulator bar: animation and damage controls ---------------------
  function syncSimBar() {
    const bar = root.querySelector('#wiringSimBar');
    if (!bar) return;
    bar.querySelector('#simSpeed').value = String(fxPrefs.speed);
    bar.querySelector('#simSpeedLabel').textContent = fxPrefs.speed + '×';
    bar.querySelector('#simPause').innerHTML = fxPrefs.paused ? '<span class="wbig">▶</span> Animate' : '<span class="wbig">⏸</span> Pause';
    bar.querySelector('#simDir').innerHTML = fxPrefs.electron ? '<span class="wbig">⊖</span> Electron flow' : '<span class="wbig">⊕</span> Conventional';
    bar.querySelector('#simDamage').classList.toggle('on', fxPrefs.damage);
    bar.querySelector('#simDamage').innerHTML = '<span class="wbig">🔥</span> Damage ' + (fxPrefs.damage ? 'on' : 'off');
    bar.querySelector('#simSound').classList.toggle('on', fxPrefs.sound);
    bar.querySelector('#simSound').innerHTML = '<span class="wbig">' + (fxPrefs.sound ? '🔊' : '🔇') + '</span> Sound';
    bar.querySelector('#simHeat').classList.toggle('on', fxPrefs.heatmap);
    if (fx) fx.setOptions({ speed: fxPrefs.speed, paused: fxPrefs.paused, electron: fxPrefs.electron });
    canvasEl.classList.toggle('volt-map', !!(fxPrefs.heatmap && simOn));
  }
  function setFx(patch) {
    fxPrefs = { ...fxPrefs, ...patch };
    saveFxPrefs();
    syncSimBar();
    if (simOn) { render(); runSim(); }
  }
  function repairAll() {
    DMG.repair(damage);
    save();
    renderDamageLog();
    if (fx) fx.clear();
    ctx.toast('All parts repaired', 1800);
    if (simOn) { render(); runSim(); } else render();
  }
  function repairPart(uid) {
    DMG.repair(damage, uid);
    save();
    renderDamageLog();
    if (simOn) { render(); runSim(); } else render();
  }
  function damageCount() {
    return Object.values(damage.parts).filter((d) => d.failed).length +
      Object.entries(damage.pins).filter(([k, d]) => d.failed && !k.startsWith('over')).length + (damage.boardDead ? 1 : 0);
  }
  function renderDamageLog() {
    const btn = root && root.querySelector('#simLog');
    const n = damageCount();
    if (btn) btn.innerHTML = '<span class="wbig">📋</span> Damage log' + (n ? ` <b class="wdmg-count">${n}</b>` : '');
    const panel = root && root.querySelector('#wiringDamageLog');
    if (!panel || panel.classList.contains('hidden')) return;
    const list = panel.querySelector('.wdl-list');
    const entries = damage.log.slice().reverse();
    list.innerHTML = entries.length ? '' : '<div class="dim wdl-empty">Nothing has failed. Run the circuit; anything pushed past its rating heats up, smokes and fails here.</div>';
    for (const e of entries) {
      const d = document.createElement('div');
      d.className = 'wdl-item' + (e.repair ? ' repair' : e.fire ? ' fire' : '');
      const icon = e.repair ? '🔧' : e.fire ? '🔥' : e.board ? '💀' : e.pin != null ? '📌' : '💥';
      d.innerHTML = `<span class="wdl-icon">${icon}</span><span class="wdl-msg"></span>`;
      d.querySelector('.wdl-msg').textContent = e.msg;
      if (e.uid != null && !e.repair) {
        d.title = 'Click to find this part on the canvas';
        d.addEventListener('click', () => focusPart(e.uid));
      }
      list.appendChild(d);
    }
  }
  function focusPart(uid) {
    const part = model.parts.find((p) => p.uid === uid);
    if (!part) return;
    const el = nodesEl.querySelector(`[data-uid="${uid}"]`);
    const w = el ? el.offsetWidth : 120, h = el ? el.offsetHeight : 60;
    model.view.x = canvasEl.clientWidth / 2 - ((part.x || 0) + w / 2) * model.view.z;
    model.view.y = canvasEl.clientHeight / 2 - ((part.y || 0) + h / 2) * model.view.z;
    applyView();
    selPart = uid;
    nodesEl.querySelectorAll('.wnode.selected').forEach((x) => x.classList.remove('selected'));
    if (el) { el.classList.add('selected', 'wflash'); setTimeout(() => el.classList.remove('wflash'), 1200); }
  }

  // ---- copilot: what it sees, and applying what it proposes -----------------
  function boardPinList() {
    const def = ctx.getBoardDef();
    return def.pins.map((pin, i) => ({ key: 'board:' + i, label: pin.label })).filter((b, i) => !def.pins[i].extra);
  }
  function portName(key) {
    const [kind, uid, id] = key.split(':');
    if (kind === 'board') { const pin = ctx.getBoardDef().pins[Number(uid)]; return 'board.' + (pin ? pin.label : uid); }
    const part = model.parts.find((p) => p.uid === Number(uid));
    return (part ? part.name : 'part' + uid) + '.' + id;
  }
  function wiredPinLabels() {
    const def = ctx.getBoardDef();
    const out = new Set();
    for (const w of (model ? model.wires : [])) for (const k of [w.from, w.to]) {
      if (!k.startsWith('board:')) continue;
      const pin = def.pins[Number(k.split(':')[1])];
      if (pin && pin.tele != null && !pin.power) out.add(pin.label);
    }
    return out;
  }
  // what the 3D workspace needs from the circuit: heat of every part, and which
  // pin drives each motor, straight or through a transistor or driver
  function designInfo() {
    const out = { running: !!(simOn && simResult), parts: [], power: [], motors: [] };
    if (!model) return out;
    const def = ctx.getBoardDef(), next = new Map(), link = (a, b) => { for (const [x, y] of [[a, b], [b, a]]) { if (!next.has(x)) next.set(x, new Set()); next.get(x).add(y); } };
    for (const w of model.wires) link(w.from, w.to);
    const boardPin = (k) => (k.startsWith('board:') ? def.pins[Number(k.split(':')[1])] || {} : null);
    const nameOf = (p) => p.name || p.label || ((P.defOf(p) || partDef(p.type) || {}).name || p.type) + ' ' + p.uid;
    const driver = (start) => {
      const seen = new Set(start), queue = start.slice();
      while (queue.length) {
        const k = queue.shift(), pin = boardPin(k);
        if (pin) { if (!pin.power && pin.tele != null) return pin.tele; continue; }     // never through a power rail
        for (const n of next.get(k) || []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
        const m = /^part:(\d+):/.exec(k), part = m && model.parts.find((x) => x.uid === Number(m[1])), d = part && (P.defOf(part) || partDef(part.type));
        if (d && !/^(psu|bat|servo|dcmotor|vibmotor)/.test(part.type)) for (const q of d.ports) { const n = 'part:' + part.uid + ':' + q.id; if (!seen.has(n)) { seen.add(n); queue.push(n); } }
      }
      return null;
    };
    for (const p of model.parts) {
      const st = out.running ? simResult.partState[p.uid] : null;
      out.parts.push({ uid: p.uid, type: p.type, name: nameOf(p) });
      if (st && st.power > 0) out.power.push({ uid: p.uid, name: nameOf(p), power: st.power });
      if (p.type === 'servo' || p.type === 'dcmotor') {
        const ports = p.type === 'servo' ? ['sig'] : ['pos', 'neg'];
        out.motors.push({ uid: p.uid, type: p.type, name: nameOf(p), pin: driver(ports.map((q) => 'part:' + p.uid + ':' + q)), on: st ? (Math.abs(st.current || 0) > 0.005 ? 1 : 0) : null });
      }
    }
    return out;
  }
  function copilotContext(limit) {
    if (!model) return '';
    const C = window.ElectriCADCopilot;
    const parts = model.parts.map((p) => {
      const def = P.defOf(p) || partDef(p.type);
      return { ...p, ports: def ? def.ports.map((x) => x.id) : [] };
    });
    const wires = model.wires.map((w, i) => ({ ...w, current: simOn && simResult && simResult.wireCurrents[i] ? simResult.wireCurrents[i].current : null }));
    const partLive = (p) => {
      const bits = [];
      const st = simOn && simResult ? simResult.partState[p.uid] : null;
      const d = damage.parts[p.uid];
      if (st && st.current > 1e-5) bits.push(`${(st.current * 1000).toFixed(1)} mA`);
      if (st && st.power > 1e-4) bits.push(`${(st.power * 1000).toFixed(0)} mW`);
      if (d && d.failed) bits.push(`FAILED ${d.mode} (${d.why})`);
      else if (d && d.ratio > 0.85) bits.push(`${Math.round(d.ratio * 100)}% of rating, ${d.stage}`);
      return bits.join(', ');
    };
    return C.circuitText({ board: ctx.getBoardDef().name, parts, wires, portName,
      sim: { running: simOn, warnings: simOn && simResult ? simResult.warnings.slice(0, 20) : [] },
      damageLog: damage.log.filter((e) => !e.repair), partLive }, limit || 12000) +
      '\nAvailable part types: ' + PARTS.map((d) => d.type).join(', ');
  }
  function previewCopilotChanges(change) {
    const C = window.ElectriCADCopilot;
    const at = viewportCenterWorld();
    const plan = C.plan(change, model, boardPinList(), {
      defOf: (p) => P.defOf(p) || partDef(p.type), knownTypes: new Set(PARTS.map((d) => d.type)),
      nextUid: uidSeq, at: { x: at.x - 160, y: at.y - 60 } });
    const nameOf = (x) => (typeof x === 'number' ? (model.parts.find((p) => p.uid === x) || {}).name || x
      : x.startsWith('part:') && plan.add.some((a) => x.startsWith('part:' + a.uid + ':'))
        ? plan.add.find((a) => x.startsWith('part:' + a.uid + ':')).name + '.' + x.split(':')[2] : portName(x));
    return {
      summary: plan.summary,
      lines: C.describePlan(plan, nameOf),
      errors: plan.errors,
      apply() {
        mutate(() => {
          C.applyPlan(model, plan);
          uidSeq = Math.max(uidSeq, ...model.parts.map((p) => p.uid + 1));
        });
        ctx.toast('Copilot change applied — Ctrl+Z on the canvas undoes it', 3000);
      }
    };
  }

  // ---- trace the loop: everything current flows through with this wire ----
  function traceLoop(wi) {
    if (!simResult) return null;
    const live = (i) => simResult.wireCurrents[i] && simResult.wireCurrents[i].current > 1e-4;
    if (!live(wi)) return null;
    // directed graph of ports along the solved current: wires and the
    // paths through parts. Downstream from this wire reaches where its
    // current goes; upstream reaches where it came from. Together: the loop.
    const fwd = new Map(), back = new Map();
    const link = (a, b, tag) => {
      (fwd.get(a) || fwd.set(a, []).get(a)).push({ to: b, tag });
      (back.get(b) || back.set(b, []).get(b)).push({ to: a, tag });
    };
    model.wires.forEach((w, i) => {
      if (!live(i)) return;
      if (simResult.wireCurrents[i].dir >= 0) link(w.from, w.to, i); else link(w.to, w.from, i);
    });
    for (const st of Object.values(simResult.partState)) {
      for (const f of st.flows || []) {
        if (f.i > 1e-4) link(f.a, f.b, -1); else if (f.i < -1e-4) link(f.b, f.a, -1);
      }
    }
    const w0 = model.wires[wi];
    const down0 = simResult.wireCurrents[wi].dir >= 0 ? w0.to : w0.from;
    const up0 = simResult.wireCurrents[wi].dir >= 0 ? w0.from : w0.to;
    const wires = new Set([wi]);
    const walk = (start, g) => {
      const seen = new Set([start]);
      const stack = [start];
      while (stack.length) {
        const k = stack.pop();
        for (const e of g.get(k) || []) {
          if (e.tag >= 0) wires.add(e.tag);
          if (!seen.has(e.to)) { seen.add(e.to); stack.push(e.to); }
        }
      }
    };
    walk(down0, fwd);
    walk(up0, back);
    return wires;
  }

  function renderWarnings() {
    if (!warnEl) return;
    warnEl.innerHTML = '';
    if (!simOn || !simResult) { warnEl.classList.add('hidden'); return; }
    // failed parts lead the list: the canvas must never say "no issues"
    // while something on it is burned out
    const failed = [];
    for (const part of model.parts) {
      const d = damage.parts[part.uid];
      if (d && d.failed) failed.push({ level: 'danger', msg: `${part.name} has failed ${d.mode} (${d.why}). Fix the cause, then right-click it → Repair, or press Repair all.` });
    }
    if (damage.boardDead) failed.push({ level: 'danger', msg: 'The board is fried: a pin saw more than the chip\'s supply voltage. Fix the wiring, then press Repair all.' });
    const deadPins = Object.entries(damage.pins).filter(([k, d]) => d.failed && !k.startsWith('over')).map(([k]) => k);
    if (deadPins.length) failed.push({ level: 'danger', msg: `Burned-out pin${deadPins.length > 1 ? 's' : ''} ${deadPins.join(', ')}: no longer drive${deadPins.length > 1 ? '' : 's'} anything until repaired.` });
    const list = [...failed, ...simResult.warnings];
    const seen = new Set();
    const unique = list.filter((w) => !seen.has(w.msg) && seen.add(w.msg));
    if (!unique.length) {
      warnEl.classList.remove('hidden');
      warnEl.innerHTML = '<div class="whint ok">✓ No electrical issues detected in this circuit.</div>';
      return;
    }
    warnEl.classList.remove('hidden');
    const order = { danger: 0, warn: 1, hint: 2 };
    unique.sort((a, b) => (order[a.level] || 3) - (order[b.level] || 3));
    for (const w of unique.slice(0, 8)) {
      const d = document.createElement('div');
      d.className = 'whint ' + w.level;
      d.textContent = (w.level === 'danger' ? '⚠ ' : w.level === 'warn' ? '△ ' : '💡 ') + w.msg;
      warnEl.appendChild(d);
    }
  }

  // ---- canonical hookups: the schematic engine ------------------------------
  function findBoardPort(spec) {
    const def = ctx.getBoardDef();
    const byPower = (kinds) => {
      for (const k of kinds) {
        const i = def.pins.findIndex((p) => p.power === k);
        if (i >= 0) return 'board:' + i;
      }
      return null;
    };
    if (spec === 'gnd') return byPower(['gnd']);
    if (spec === '5v') return byPower(['v5', 'v33']);
    if (spec === '3v3') return byPower(['v33', 'v5']);
    if (spec === 'vin') return byPower(['vin', 'v5', 'v33']);
    if (spec.startsWith('pin:')) {
      for (const label of spec.slice(4).split('|')) {
        const i = def.pins.findIndex((p) => p.label === label && p.tele != null);
        if (i >= 0) return 'board:' + i;
      }
    }
    return null;
  }

  // Place a canonical hookup. over = { name, ratings, catalogId } customizes
  // the first part of the anchor type (used for real Adafruit products).
  function placeHookup(type, over) {
    const h = HOOKUPS[type];
    if (!h) { ctx.toast('No canonical hookup for ' + type); return false; }
    const c = viewportCenterWorld();
    let applied = false;
    const placed = [];
    mutate(() => {
      h.parts.forEach((spec, i) => {
        const def2 = partDef(spec.type);
        const part = { uid: uidSeq++, type: spec.type, name: def2.name, ...spec,
                       x: Math.round(c.x + 40 + (i % 2) * 170),
                       y: Math.round(c.y - 120 + Math.floor(i / 2) * 110) };
        if (over && !applied && spec.type === type) {
          if (over.name) part.name = over.name;
          if (over.ratings) part.ratings = over.ratings;
          if (over.catalogId) part.catalogId = over.catalogId;
          applied = true;
        }
        model.parts.push(part);
        placed.push(part);
      });
      let missed = 0;
      for (const [a, b] of h.wires) {
        const resolve = (s) => {
          if (/^p\d+:/.test(s)) {
            const [pi, port] = s.slice(1).split(':');
            return 'part:' + placed[Number(pi)].uid + ':' + port;
          }
          return findBoardPort(s);
        };
        const ka = resolve(a), kb = resolve(b);
        if (ka && kb) model.wires.push({ from: ka, to: kb, color: defaultColor(ka, kb) });
        else missed++;
      }
      if (h.note) ctx.toast((over && over.name ? over.name : partDef(type).name) + ': ' + h.note, 5200);
      if (missed) setTimeout(() => ctx.toast(missed + ' wire(s) had no matching pin on this board', 3000), 300);
    });
    return true;
  }

  // Real product from the Adafruit catalog → classified module on the canvas.
  function placeCatalogItem(prod) {
    const cls = P.classify(prod.name, prod.catName);
    const shortName = prod.name.replace(/^Adafruit\s+/i, '').slice(0, 44);
    if (!cls) {
      const c = viewportCenterWorld();
      mutate(() => {
        model.parts.push({ uid: uidSeq++, type: 'generic', name: shortName,
                           catalogId: prod.id, x: Math.round(c.x), y: Math.round(c.y) });
      });
      ctx.toast('Placed as a generic part — no interface classification for this product. Check its Adafruit guide.', 4200);
      return { ok: true, iface: null };
    }
    placeHookup(cls.type, { name: shortName, ratings: cls.ratings, catalogId: prod.id });
    return { ok: true, iface: cls.iface };
  }

  // swap a generic canvas part for a real catalogue one, keeping its wires
  const SWAP_QUERY = {
    resistor: (p) => U.ohms(p.r || 220).replace('Ω', '') + ' resistor', led: (p) => (p.color || 'red') + ' LED', capC: () => '100nF capacitor', capE: (p) => (p.vr || 16) + 'V electrolytic capacitor',
    diode: () => '1N4001', schottky: () => '1N5819', zener: () => 'zener 5.1V', npn: () => '2N2222', pnp: () => '2N2907', nmos: () => 'AO3400', pmos: () => 'AO3401',
    reg7805: () => 'L7805', reg33: () => 'AMS1117-3.3', fuse: (p) => 'fuse ' + (p.r || 1) + 'A', inductor: () => 'inductor', lm317: () => 'LM317'
  };
  let swapTarget = 0;
  function chooseRealPart(part) {
    swapTarget = part.uid;
    const q = part.lib ? (part.lib.mfr || part.name) : SWAP_QUERY[part.type](part);
    if (window.electricadSearchParts) window.electricadSearchParts(q);
    ctx.toast('Pick the part for ' + part.name + ': its card has a "Use for" button', 3500);
  }
  function swapInfo() { const p = swapTarget && model && model.parts.find((x) => x.uid === swapTarget); return p ? { uid: p.uid, name: p.name || ((P.defOf(p) || {}).name) || p.type, type: p.type } : null; }
  function swapLibPart(uid, spec) {
    const old = model.parts.find((p) => p.uid === uid);
    if (!old) return false;
    const fresh = JSON.parse(JSON.stringify(spec));
    const ports = new Set(((P.defOf(fresh) || {}).ports || []).map((p) => p.id));
    let dropped = 0;
    mutate(() => {
      Object.keys(old).forEach((k) => { if (!['uid', 'x', 'y'].includes(k)) delete old[k]; });
      Object.assign(old, fresh, { uid: old.uid });
      model.wires = model.wires.filter((w) => {
        const keep = [w.from, w.to].every((k) => !k.startsWith('part:' + uid + ':') || ports.has(k.split(':')[2]));
        if (!keep) dropped++;
        return keep;
      });
    });
    swapTarget = 0;
    ctx.toast(old.name + (old.lib && old.lib.lcsc ? ' (' + old.lib.lcsc + ')' : '') + ' swapped in' + (dropped ? '; ' + dropped + ' wire(s) had no matching pin and were removed' : ', wires kept'), dropped ? 5000 : 2500);
    return true;
  }

  // A real part from the JLCPCB/LCSC catalogue (built by partlib.toCanvasPart)
  function placeLibPart(spec) {
    const c = viewportCenterWorld();
    const part = JSON.parse(JSON.stringify(spec));
    mutate(() => {
      // the first free spot near the middle of the view (rows of 220 × 170)
      const busy = (x, y) => model.parts.some((p) => Math.abs((p.x || 0) - x) < 200 && Math.abs((p.y || 0) - y) < 150);
      let at = { x: c.x - 80, y: c.y - 60 };
      for (let i = 0; i < 60 && busy(at.x, at.y); i++) at = { x: c.x - 80 + ((i % 4) - 1) * 220, y: c.y - 60 + Math.floor(i / 4) * 170 };
      model.parts.push({ ...part, uid: uidSeq++, x: snapW(at.x), y: snapW(at.y) });
    });
    const notes = (part.lib && part.lib.notes) || [];
    const warn = notes.find((n) => /confirm|no KiCad|check the datasheet|pick one/i.test(n));
    ctx.toast(part.name + (part.lib && part.lib.lcsc ? ' (' + part.lib.lcsc + ')' : '') + ' placed' + (warn ? '. Check: ' + warn : ''), warn ? 6000 : 2200);
    return true;
  }

  // ---- hover box for a part on the canvas -----------------------------------
  function canvasPartTip(part, def2) {
    const L = part.lib || {}, info = PART_INFO[part.type] || {};
    const first = (t) => { const m = /^[^.]*\.(?=\s|$)/.exec(t || ''); return m ? m[0] : t || ''; };
    const sim = [];
    if (part.r != null) sim.push(U.ohms ? U.ohms(part.r) : part.r + ' Ω');
    if (part.vout != null) sim.push(part.vout + ' V out');
    if (part.type === 'led' && part.color) sim.push(part.color);
    return {
      title: part.name || (def2 && def2.name) || part.type,
      sub: L.lcsc ? L.lcsc : (part.name && def2 && def2.name !== part.name ? def2.name : ''),
      role: first(L.desc || info.how) || (def2 && def2.name) || part.type,
      rows: [['Part', L.mfr || ''], ['Maker', L.maker || ''], ['Package', L.pkg || ''], ['Value', sim.join(' · ')], ['Designed for', info.volts || '']],
      buy: L.mfr || (SWAP_QUERY[part.type] ? SWAP_QUERY[part.type](part) : (def2 && def2.name) || part.name),
      lcsc: L.lcsc || null,
      details: () => (part.lib && window.electricadPartDetails ? window.electricadPartDetails(part) : showPartInfo(part.type, part.name !== (def2 && def2.name) ? part.name : null))
    };
  }

  // ---- part info card: how it works, its voltage, how it fails --------------
  function showPartInfo(type, displayName, iface) {
    const info = PART_INFO[type] || {};
    const def2 = partDef(type);
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    const box = document.createElement('div');
    box.className = 'modal winfo';
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const ports = (def2 ? def2.ports : []).map((p) => esc(p.label)).join(' · ');
    box.innerHTML = `
      <div class="modal-title">${esc(displayName || (def2 && def2.name) || type)}</div>
      ${iface ? `<div class="winfo-row"><span class="winfo-k">INTERFACE</span><span>${esc(iface)}</span></div>` : ''}
      <div class="winfo-row"><span class="winfo-k">PINS</span><span>${ports}</span></div>
      <div class="winfo-row"><span class="winfo-k">HOW IT WORKS</span><span>${esc(info.how || '—')}</span></div>
      <div class="winfo-row"><span class="winfo-k">DESIGNED FOR</span><span>${esc(info.volts || '—')}</span></div>
      <div class="winfo-row danger"><span class="winfo-k">IF YOU OVERDO IT</span><span>${esc(info.fail || '—')}</span></div>
      ${HOOKUPS[type] && HOOKUPS[type].note ? `<div class="winfo-row"><span class="winfo-k">CANONICAL HOOKUP</span><span>${esc(HOOKUPS[type].note)}</span></div>` : ''}
      <div class="modal-btns">
        ${HOOKUPS[type] ? '<button class="action primary" id="winfoPlace">⚡ Place canonical hookup</button>' : ''}
        <button class="action" id="winfoClose">Close</button>
      </div>`;
    ov.appendChild(box);
    document.body.appendChild(ov);
    const close = () => ov.remove();
    box.querySelector('#winfoClose').addEventListener('click', close);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
    const pl = box.querySelector('#winfoPlace');
    if (pl) pl.addEventListener('click', () => { close(); placeHookup(type); });
  }

  function checkWiring() {
    const checker = window.ElectriCADSchematic;
    if (!checker || !model) return ctx.toast('Wiring checks are unavailable', 3000);
    const report = checker.validate(model, ctx.getBoardDef(), P);
    const errors = report.issues.filter((issue) => issue.severity === 'error').length;
    const warnings = report.issues.filter((issue) => issue.severity === 'warning').length;
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    const box = document.createElement('div');
    box.className = 'modal winfo wiring-check';
    const items = report.issues.slice(0, 200).map((issue, i) =>
      `<button class="wcheck-item ${esc(issue.severity)}" data-issue="${i}"><b>${esc(issue.severity)}</b> ${esc(issue.message)}</button>`).join('');
    const nets = report.nets.filter((net) => net.ports.length > 1).slice(0, 100).map((net, i) =>
      `<button class="wcheck-net" data-net="${i}">${esc(net.id)} · ${esc(net.ports.join(' ↔ '))}</button>`).join('');
    box.innerHTML = `<div class="modal-title">Check wiring</div>
      <p>${errors} error${errors === 1 ? '' : 's'} · ${warnings} warning${warnings === 1 ? '' : 's'} · ${report.nets.filter((net) => net.ports.length > 1).length} connected nets</p>
      <div class="wcheck-list">${items || '<p>No pin or connection issues found.</p>'}</div>
      <div class="wcheck-subhead">Connected nets · click to find the pins</div>
      <div class="wcheck-list">${nets || '<p>No wires yet.</p>'}</div>
      <div class="modal-btns"><button class="action" id="wcheckClose">Close</button></div>`;
    ov.appendChild(box);
    document.body.appendChild(ov);
    const close = () => ov.remove();
    const focusPorts = (keys, uid) => {
      close();
      const elements = keys.map((key) => [...nodesEl.querySelectorAll('[data-key]')]
        .find((el) => el.dataset.key === key)).filter(Boolean);
      if (!elements.length && uid != null) {
        const node = [...nodesEl.querySelectorAll('.wnode[data-uid]')].find((el) => Number(el.dataset.uid) === uid);
        if (node) elements.push(node);
      }
      if (!elements.length) return;
      const first = elements[0].getBoundingClientRect();
      const area = canvasEl.getBoundingClientRect();
      model.view.x += area.left + area.width / 2 - first.left - first.width / 2;
      model.view.y += area.top + area.height / 2 - first.top - first.height / 2;
      applyView();
      saveViewSoon();
      for (const el of elements) el.classList.add('wcheck-highlight');
      setTimeout(() => { for (const el of elements) el.classList.remove('wcheck-highlight'); }, 4000);
    };
    box.querySelector('#wcheckClose').addEventListener('click', close);
    ov.addEventListener('mousedown', (event) => { if (event.target === ov) close(); });
    box.querySelectorAll('[data-issue]').forEach((el) => el.addEventListener('click', () =>
      { const issue = report.issues[Number(el.dataset.issue)]; focusPorts(issue.keys, issue.uid); }));
    const connectedNets = report.nets.filter((net) => net.ports.length > 1);
    box.querySelectorAll('[data-net]').forEach((el) => el.addEventListener('click', () =>
      focusPorts(connectedNets[Number(el.dataset.net)].ports)));
  }

  // ---- building the view ----------------------------------------------------
  function build(host) {
    host.innerHTML = '';
    root = document.createElement('div');
    root.id = 'wiringRoot';
    root.innerHTML = `
      <div id="wiringParts">
        <div class="view-head">ELECTRICAD</div>
        <input id="wiringFilter" class="input slim wfilter" placeholder="filter parts…">
        <div id="wiringPartsList"></div>
      </div>
      <div id="wiringCanvas">
        <svg id="wiringSvg"></svg>
        <div id="wiringNodes"></div>
        <div id="wiringWarn" class="hidden"></div>
        <div id="wiringDamageLog" class="hidden">
          <div class="wdl-head"><span class="wbig">📋</span> Damage log<span class="grow"></span>
            <button class="mini" id="wdlRepair" title="Replace every failed part with a fresh one and clear burned-out pins">🔧 Repair all</button>
            <button class="mini" id="wdlClose" title="Close the damage log">✕</button></div>
          <div class="wdl-list"></div>
        </div>
      </div>
      <div id="wiringSimBar" class="hidden">
        <span class="wsim-label">Simulator</span>
        <label class="wsim-ctl" title="How fast the current dots move. The relative speed between wires always follows the real current.">
          <span class="wbig">⏩</span> Speed <input type="range" id="simSpeed" min="0.25" max="4" step="0.25"><b id="simSpeedLabel">1×</b></label>
        <button class="wsim-btn" id="simPause" title="Freeze the moving dots and show direction arrows instead. The circuit keeps being solved."></button>
        <button class="wsim-btn" id="simDir" title="Conventional current flows + to −. Electrons really move the other way. Switch the direction the dots travel."></button>
        <button class="wsim-btn" id="simHeat" title="Tint every port by its voltage, from 0 V (blue) to the highest voltage in the circuit (red)"><span class="wbig">🌡</span> Voltage map</button>
        <button class="wsim-btn" id="simDamage" title="Parts pushed past their ratings heat up, smoke, catch fire and fail, like the real ones. Turn off to see only electrical readings."></button>
        <button class="wsim-btn" id="simSound" title="A pop when a part fails or a fuse blows"></button>
        <button class="wsim-btn" id="simLog" title="Everything that has failed, when, and the numbers behind it"></button>
        <button class="wsim-btn" id="simRepair" title="Replace every failed part with a fresh one"><span class="wbig">🔧</span> Repair all</button>
        <span class="grow"></span>
        <span class="dim wsim-tip">Click a wire to trace its loop</span>
      </div>
      <div id="wiringBar">
        <button class="mini" id="wiringRun" title="Run the circuit: live current, voltages, and damage when parts are overloaded"><span class="wbig">▶</span> Run</button>
        <span id="wiringColors" class="hidden"></span>
        <span id="wiringInfo" class="dim" style="padding:0">drag port → port to wire · right-click for more · F1 lists shortcuts</span>
        <span class="grow"></span>
        <button class="mini" id="wiringZoomOut" title="Zoom out">−</button>
        <span id="wiringZoom" class="dim" style="padding:0;min-width:38px;text-align:center">100%</span>
        <button class="mini" id="wiringZoomIn" title="Zoom in">＋</button>
        <button class="mini" id="wiringFit" title="Fit everything in view">⛶</button>
        <button class="mini" id="wiringGrid" title="Show or hide the grid (G)"># Grid</button>
        <select class="input slim" id="wiringGridStep" title="Grid spacing">${[10, 20, 40, 80].map((n) => `<option value="${n}">${n} px</option>`).join('')}</select>
        <button class="mini" id="wiringSnap" title="Snap parts to the grid when you move them (Shift+G). Hold Alt while dragging to place freely.">⌗ Snap</button>
        <button class="mini" id="wiringExport" title="Write pins.h with a #define for every wired signal">Export pins.h</button>
        <button class="mini" id="wiringCheck" title="Check pins and connections; click an issue to find it">Check wiring</button>
        <button class="mini" id="wiringBom" title="Bill of materials as CSV, with Adafruit prices where known">BOM</button>
        <button class="mini" id="wiringImage" title="Save the canvas as a PNG image">Image</button>
        <button class="mini" id="wiringClear">Clear</button>
      </div>`;
    host.appendChild(root);
    svg = root.querySelector('#wiringSvg');
    canvasEl = root.querySelector('#wiringCanvas');
    nodesEl = root.querySelector('#wiringNodes');
    warnEl = root.querySelector('#wiringWarn');
    barInfo = root.querySelector('#wiringInfo');
    zoomLabel = root.querySelector('#wiringZoom');
    fx = window.ElectriCADSimFX ? ElectriCADSimFX.create(canvasEl) : null;
    if (fx) fx.canvas.addEventListener('mousedown', (e) => e.preventDefault());
    root.querySelector('#simSpeed').addEventListener('input', (e) => setFx({ speed: Number(e.target.value) || 1 }));
    root.querySelector('#simPause').addEventListener('click', () => setFx({ paused: !fxPrefs.paused }));
    root.querySelector('#simDir').addEventListener('click', () => setFx({ electron: !fxPrefs.electron }));
    root.querySelector('#simHeat').addEventListener('click', () => setFx({ heatmap: !fxPrefs.heatmap }));
    root.querySelector('#simDamage').addEventListener('click', () => setFx({ damage: !fxPrefs.damage }));
    root.querySelector('#simSound').addEventListener('click', () => setFx({ sound: !fxPrefs.sound }));
    root.querySelector('#simRepair').addEventListener('click', repairAll);
    root.querySelector('#wdlRepair').addEventListener('click', repairAll);
    root.querySelector('#simLog').addEventListener('click', () => {
      root.querySelector('#wiringDamageLog').classList.toggle('hidden');
      renderDamageLog();
    });
    root.querySelector('#wdlClose').addEventListener('click', () => root.querySelector('#wiringDamageLog').classList.add('hidden'));
    syncSimBar();
    renderDamageLog();

    buildPalette('');
    root.querySelector('#wiringFilter').addEventListener('input', (e) => buildPalette(e.target.value));

    // wire color palette (shown when a wire is selected)
    const colors = root.querySelector('#wiringColors');
    for (const c of WIRE_COLORS) {
      const s = document.createElement('span');
      s.className = 'wcolor';
      s.style.background = c;
      s.addEventListener('click', () => {
        if (selWire >= 0 && model.wires[selWire]) {
          mutate(() => { model.wires[selWire].color = c; });
        }
      });
      colors.appendChild(s);
    }
    root.querySelector('#wiringRun').addEventListener('click', () => setSim(!simOn));
    root.querySelector('#wiringExport').addEventListener('click', exportHeader);
    root.querySelector('#wiringCheck').addEventListener('click', checkWiring);
    root.querySelector('#wiringBom').addEventListener('click', exportBom);
    root.querySelector('#wiringImage').addEventListener('click', exportImage);
    root.querySelector('#wiringClear').addEventListener('click', () => {
      if (!model.parts.length && !model.wires.length) return;
      mutate(() => { model.parts = []; model.wires = []; });
      ctx.toast('Canvas cleared — Ctrl+Z brings it back', 2600);
    });
    root.querySelector('#wiringZoomIn').addEventListener('click', () =>
      zoomAt(canvasEl.clientWidth / 2, canvasEl.clientHeight / 2, 1.2));
    root.querySelector('#wiringZoomOut').addEventListener('click', () =>
      zoomAt(canvasEl.clientWidth / 2, canvasEl.clientHeight / 2, 1 / 1.2));
    root.querySelector('#wiringFit').addEventListener('click', fitView);
    root.querySelector('#wiringGrid').addEventListener('click', () => setGrid({ on: !grid.on }));
    root.querySelector('#wiringSnap').addEventListener('click', () => setGrid({ snap: !grid.snap }, grid.snap ? 'Snap off' : 'Snap to grid on'));
    root.querySelector('#wiringGridStep').addEventListener('change', (e) => setGrid({ step: Number(e.target.value) || 20 }));

    // wheel zoom, anchored on the cursor
    canvasEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvasEl.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });

    // drag empty space to pan
    canvasEl.addEventListener('mousedown', (e) => {
      if (e.target !== canvasEl && e.target !== svg && e.target !== nodesEl) return;
      if (e.button !== 0 && e.button !== 1) return;
      e.preventDefault();
      const start = { x: e.clientX, y: e.clientY, vx: model.view.x, vy: model.view.y };
      canvasEl.classList.add('panning');
      const move = (ev) => {
        model.view.x = start.vx + (ev.clientX - start.x);
        model.view.y = start.vy + (ev.clientY - start.y);
        applyView();
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        canvasEl.classList.remove('panning');
        saveViewSoon();
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    // click empty space: cancel a pending wire, deselect
    canvasEl.addEventListener('click', (e) => {
      if (e.target !== canvasEl && e.target !== svg && e.target !== nodesEl) return;
      if (pending) { pending = null; ghost = null; render(); }
      if (selPart) { selPart = 0; nodesEl.querySelectorAll('.wnode.selected').forEach((x) => x.classList.remove('selected')); }
      if (selWire >= 0 || loopHighlight) { selWire = -1; loopHighlight = null; root.querySelector('#wiringColors').classList.add('hidden'); drawWires(); }
    });
    // ghost wire follows the cursor
    canvasEl.addEventListener('mousemove', (e) => {
      if (!pending && !dragWire) return;
      const r = svg.getBoundingClientRect();
      ghost = { fromKey: dragWire ? dragWire.fromKey : pending,
                x: e.clientX - r.left, y: e.clientY - r.top };
      scheduleWires();
    });

    document.addEventListener('keydown', onKeydown);
  }

  function buildPalette(filter) {
    const list = root.querySelector('#wiringPartsList');
    list.innerHTML = '';
    const q = (filter || '').toLowerCase();
    // every real part: hand the query to the JLCPCB/LCSC search in the Parts view
    const real = document.createElement('div');
    real.className = 'wpart wreal';
    real.innerHTML = q ? `🔎 <span>Search JLCPCB / LCSC for “${esc(filter.trim())}”</span>` : '🔎 <span>Real parts: search JLCPCB / LCSC</span>';
    real.title = 'Any part JLCPCB can assemble, with its real pinout, footprint, specs and LCSC number';
    real.addEventListener('click', () => window.electricadSearchParts && window.electricadSearchParts(filter ? filter.trim() : ''));
    list.appendChild(real);
    if (!q) {
      const rh = document.createElement('div');
      rh.className = 'view-head';
      rh.textContent = 'RECIPES';
      list.appendChild(rh);
      for (const r of RECIPES) {
        const b = document.createElement('div');
        b.className = 'wpart recipe';
        b.textContent = '⚡ ' + r.name;
        b.title = r.desc;
        b.addEventListener('click', () => placeHookup(r.use));
        list.appendChild(b);
      }
    }
    for (const g of PART_GROUPS) {
      const matches = g.parts.filter((p) => !q || p.name.toLowerCase().includes(q) || p.type.includes(q));
      if (!matches.length) continue;
      const h = document.createElement('div');
      h.className = 'view-head';
      h.textContent = g.group;
      list.appendChild(h);
      for (const p of matches) {
        const b = document.createElement('div');
        b.className = 'wpart';
        b.innerHTML = `<span>${esc(p.name)}</span><span class="winfobtn" title="How it works, ratings, canonical hookup">ⓘ</span>`;
        b.addEventListener('click', (e) => {
          if (e.target.classList.contains('winfobtn')) { showPartInfo(p.type); return; }
          const c = viewportCenterWorld();
          mutate(() => {
            model.parts.push({ uid: uidSeq++, type: p.type, name: p.name,
                               ...(p.defaults || {}),
                               x: Math.round(c.x - 60 + Math.random() * 120), y: Math.round(c.y - 80 + Math.random() * 120) });
          });
        });
        list.appendChild(b);
      }
    }
  }

  function onKeydown(e) {
    if (!root || !root.offsetParent) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' ||
              (t.closest && t.closest('.monaco-editor')))) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undoRedo(false); }
    else if (mod && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); undoRedo(true); }
    else if (mod && e.key.toLowerCase() === 'd' && selPart) { e.preventDefault(); duplicatePart(selPart); }
    else if (!mod && !e.altKey && e.key.toLowerCase() === 'g') {
      e.preventDefault();
      if (e.shiftKey) setGrid({ snap: !grid.snap }, grid.snap ? 'Snap off' : 'Snap to grid on');
      else setGrid({ on: !grid.on }, grid.on ? 'Grid hidden' : 'Grid shown');
    }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selWire < 0 && selPart) { e.preventDefault(); removePart(selPart); }
    else if (e.key === 'Delete' && selWire >= 0) {
      const i = selWire;
      selWire = -1;
      root.querySelector('#wiringColors').classList.add('hidden');
      mutate(() => { model.wires.splice(i, 1); });
    } else if (e.key === 'Escape') {
      if (pending || dragWire) { pending = null; dragWire = null; ghost = null; render(); }
      if (selWire >= 0 || loopHighlight) { selWire = -1; loopHighlight = null; root.querySelector('#wiringColors').classList.add('hidden'); drawWires(); }
      if (selPart) { selPart = 0; nodesEl.querySelectorAll('.wnode.selected').forEach((x) => x.classList.remove('selected')); }
    }
  }

  function connectPorts(a, b) {
    if (a === b) return;
    const dup = model.wires.some((w) => (w.from === a && w.to === b) || (w.from === b && w.to === a));
    if (dup) { ctx.toast('Already wired', 1200); return; }
    mutate(() => { model.wires.push({ from: a, to: b, color: defaultColor(a, b) }); });
  }

  function portDot(key, label, type, live, extras) {
    const d = document.createElement('div');
    d.className = 'wport t-' + type + (pending === key ? ' pending' : '');
    d.dataset.key = key;
    d.innerHTML = `<span class="dot${live ? ' live-' + live : ''}"></span><span class="wplabel">${esc(label)}</span>` +
                  (extras ? `<span class="wvolt">${esc(extras)}</span>` : '');
    // drag-to-wire: press, pull, release on another port. A no-move press
    // falls back to the classic click-click pending flow.
    d.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const sx = e.clientX, sy = e.clientY;
      let started = false;
      const move = (ev) => {
        if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) {
          started = true;
          dragWire = { fromKey: key };
          d.classList.add('pending');
        }
        if (started) {
          const r = svg.getBoundingClientRect();
          ghost = { fromKey: key, x: ev.clientX - r.left, y: ev.clientY - r.top };
          scheduleWires();
        }
      };
      const up = (ev) => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (!started) return; // plain click — the click handler takes it
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 0);
        dragWire = null; ghost = null;
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const portEl = el && el.closest && el.closest('.wport');
        if (portEl && portEl.dataset.key) connectPorts(key, portEl.dataset.key);
        else { d.classList.remove('pending'); scheduleWires(); }
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
    d.addEventListener('click', (e) => {
      e.stopPropagation();
      if (suppressClick) return;
      if (!pending) { pending = key; render(); return; }
      if (pending !== key) connectPorts(pending, key);
      pending = null; ghost = null; render();
    });
    return d;
  }

  function render() {
    if (!root) return;
    nodesEl.innerHTML = '';
    const def = ctx.getBoardDef();
    const pinStates = currentPinStates();

    // board node
    const bn = document.createElement('div');
    bn.className = 'wnode board';
    bn.style.left = (model.boardX || 20) + 'px';
    bn.style.top = (model.boardY || 30) + 'px';
    bn.innerHTML = `<div class="whead">⚡ ${esc(def.name)}</div>`;
    const cols = document.createElement('div');
    cols.className = 'wcols';
    const colA = document.createElement('div'), colB = document.createElement('div');
    def.pins.forEach((pin, i) => {
      if (pin.extra) return;   // ICSP repeats and NC: drawn on the live board, not wiring ports
      const key = 'board:' + i;
      const st = pin.tele != null ? pinStates.get(pin.tele) : null;
      const live = st ? (st.mode === 'pwm' ? 'pwm' : (st.level ? 'hi' : 'lo')) : '';
      const type = pin.power === 'gnd' ? 'neg' : pin.power ? 'pos' : 'sig';
      let extras = '';
      if (simOn && simResult && simResult.netOf.has(key)) {
        const v = simResult.netVolts[simResult.netOf.get(key)];
        if (v !== undefined) extras = v.toFixed(1) + 'V';
        const rd = simResult.pinReads && simResult.pinReads[key];
        if (rd) extras += (extras ? ' ' : '') + (rd === 'UNDEFINED' ? '?' : rd);
      }
      const dot = portDot(key, pin.label, type, live, extras);
      if (pin.tele != null && !pin.power) {
        dot.title = 'double-click: drive this pin (input → HIGH → LOW → INPUT_PULLUP)';
        dot.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          mutate(() => {
            const cur = model.manualPins[pin.tele];
            model.manualPins[pin.tele] = cur === 'high' ? 'low' : cur === 'low' ? 'pullup' : cur === 'pullup' ? undefined : 'high';
            if (model.manualPins[pin.tele] === undefined) delete model.manualPins[pin.tele];
          });
        });
        const manual = model.manualPins[pin.tele];
        if (manual) dot.classList.add('manual-' + manual);
      }
      (i % 2 ? colB : colA).appendChild(dot);
    });
    cols.appendChild(colA); cols.appendChild(colB);
    bn.appendChild(cols);
    draggable(bn, (x, y) => { model.boardX = x; model.boardY = y; });
    nodesEl.appendChild(bn);

    // part nodes
    for (const part of model.parts) {
      const def2 = P.defOf(part) || { ports: [] };
      const n = document.createElement('div');
      n.className = 'wnode';
      n.dataset.uid = part.uid;
      n.style.left = part.x + 'px';
      n.style.top = part.y + 'px';
      const sub = part.type === 'resistor' || part.type === 'ldr' || part.type === 'thermistor'
                    ? ` <span class="dim">${part.r || (part.type === 'resistor' ? 220 : 10000)}Ω</span>` :
                  part.type === 'button' ? ` <span class="dim">${part.closed ? 'PRESSED' : 'open'}</span>` :
                  part.type === 'psu' ? ` <span class="dim">${part.volts || 5}V${part.amps ? ' ' + part.amps + 'A' : ''}${part.watts ? ' ' + part.watts + 'W' : ''}</span>` :
                  part.type === 'fuse' ? ` <span class="dim">${part.r || 1}A</span>` :
                  part.type === 'pot' ? ` <span class="dim">${U.ohms(part.r || 10000)} @${Math.round((part.pos ?? 0.5) * 100)}%</span>` :
                  part.type === 'tmp36' || part.type === 'lm35' ? ` <span class="dim">${part.tempC ?? 25}°C</span>` :
                  part.type === 'reed' ? ` <span class="dim">${part.closed ? 'magnet' : 'open'}</span>` :
                  part.type === 'pir' ? ` <span class="dim">${part.closed ? 'MOTION' : 'still'}</span>` :
                  part.type === 'buck' || part.type === 'lm317' ? ` <span class="dim">→${part.vout ?? 5}V</span>` :
                  part.type === 'irrecv' ? ` <span class="dim">${part.closed ? 'RECEIVING' : 'idle'}</span>` :
                  part.type === 'soil' ? ` <span class="dim">${part.moisture ?? 40}% wet</span>` :
                  part.type === 'slide' ? ` <span class="dim">COM→${part.closed ? 'B' : 'A'}</span>` :
                  part.type === 'hall' ? ` <span class="dim">${part.closed ? 'magnet' : 'no field'}</span>` :
                  part.type === 'tilt' ? ` <span class="dim">${part.closed ? 'upright' : 'TIPPED'}</span>` :
                  part.type === 'solar' ? ` <span class="dim">${part.light ?? 100}% sun</span>` :
                  part.type === 'mq2' ? ` <span class="dim">gas ${part.gas ?? 0}%</span>` :
                  part.type === 'joystick' ? ` <span class="dim">X${Math.round((part.x ?? 0.5) * 100)} Y${Math.round((part.y ?? 0.5) * 100)}${part.closed ? ' ●' : ''}</span>` :
                  part.type === 'linreg' ? ` <span class="dim">→${part.vout}V</span>` :
                  part.type === 'led' && part.color ? ` <span class="dim">${esc(part.color)}</span>` : '';
      const libTag = part.lib ? ` <span class="wlib" title="${esc((part.lib.lcsc ? 'LCSC ' + part.lib.lcsc + ' · ' : '') + (part.lib.maker || '') + ' ' + (part.lib.mfr || '') + ' · ' + (part.lib.pkg || ''))}">${esc(part.lib.pkg || 'lib')}</span>` : '';
      const pst = simOn && simResult ? simResult.partState[part.uid] : null;
      const meter = pst && pst.reading ? ` <span class="wmeter">${U.si(pst.reading.value, pst.reading.unit)}</span>` :
                    (part.type === 'voltmeter' || part.type === 'ammeter') ? ' <span class="wmeter off">—</span>' : '';
      if (part.uid === selPart) n.classList.add('selected');
      n.innerHTML = `<div class="whead"><span class="wled"></span><span class="wname">${esc(part.name)}</span>${sub}${libTag}${meter}` +
                    `<span class="winfobtn wnodei" title="How it works">ⓘ</span><span class="wx" title="Remove">✕</span></div>`;
      n.querySelector('.wx').addEventListener('click', () => removePart(part.uid));
      // hover box: what this part is, with Details and buy links
      const head = n.querySelector('.whead');
      head.addEventListener('mouseenter', (e) => {
        if (!window.ElectriCADPartTip || e.buttons) return;
        ElectriCADPartTip.show(canvasPartTip(part, def2), e.clientX, e.clientY);
      });
      head.addEventListener('mouseleave', () => window.ElectriCADPartTip && ElectriCADPartTip.hideSoon());
      head.addEventListener('mousedown', () => window.ElectriCADPartTip && ElectriCADPartTip.hide());
      n.querySelector('.whead').addEventListener('mousedown', () => {
        if (selPart !== part.uid) {
          selPart = part.uid;
          nodesEl.querySelectorAll('.wnode.selected').forEach((x) => x.classList.remove('selected'));
          n.classList.add('selected');
        }
      });
      n.querySelector('.whead').addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const cm = window.electricadContextMenu;
        if (!cm) return;
        cm(e.clientX, e.clientY, [
          ...(editors[part.type] ? [{ label: { button: 'Press / release', reed: 'Magnet near / away', slide: 'Slide', pir: 'Motion / still', irrecv: 'Remote button / idle', hall: 'Magnet near / away', tilt: 'Tip / stand up' }[part.type] || 'Edit values…', run: editors[part.type] }] : []),
          ...(damage.parts[part.uid] && damage.parts[part.uid].failed ? [{ label: '🔧 Repair (replace with a fresh one)', run: () => repairPart(part.uid) }] : []),
          { label: 'Rename…', run: () => renamePart(part) },
          { label: 'Duplicate', keys: 'Ctrl+D', run: () => duplicatePart(part.uid) },
          ...(SWAP_QUERY[part.type] || part.lib ? [{ label: part.lib ? 'Choose a different real part…' : 'Choose a real part (JLCPCB / LCSC)…', run: () => chooseRealPart(part) }] : []),
          { label: part.lib ? 'Datasheet, specs and pinout' : 'How it works', run: () => (part.lib && window.electricadPartDetails ? window.electricadPartDetails(part) : showPartInfo(part.type, part.name !== (def2 && def2.name) ? part.name : null)) },
          '-',
          { label: 'Delete', keys: 'Del', danger: true, run: () => removePart(part.uid) }
        ]);
      });
      if (def2.ports.length > 10) n.classList.add('wnode-wide');
      n.querySelector('.wnodei').addEventListener('click', (e) => {
        e.stopPropagation();
        if (part.lib && window.electricadPartDetails) { window.electricadPartDetails(part); return; }
        showPartInfo(part.type, part.name !== (def2 && def2.name) ? part.name : null);
      });
      // interactive parts (window.electricadDialog — Electron has no prompt())
      const ask = window.electricadDialog;
      const oneNum = (title, label, cur, min, apply) => async () => {
        const r = await ask({ title, fields: [{ key: 'v', label, value: cur, type: 'number' }] });
        if (r && r.v !== '') mutate(() => apply(Math.max(min, Number(r.v) || min)));
      };
      const editors = {
        button: () => { mutate(() => { part.closed = !part.closed; }); },
        reed: () => { mutate(() => { part.closed = !part.closed; }); },
        slide: () => { mutate(() => { part.closed = !part.closed; }); },
        pir: () => { mutate(() => { part.closed = !part.closed; }); },
        irrecv: () => { mutate(() => { part.closed = !part.closed; }); },
        hall: () => { mutate(() => { part.closed = !part.closed; }); },
        tilt: () => { mutate(() => { part.closed = !part.closed; }); },
        solar: oneNum('Solar panel', 'Sunlight (%), 0 = dark … 100 = full sun', part.light ?? 100, 0, (v) => { part.light = Math.min(100, v); }),
        mq2: async () => {
          const r = await ask({ title: 'MQ-2 gas sensor', okLabel: 'Set', fields: [
            { key: 'g', label: 'Gas level (0 = clean air … 100 = heavy smoke)', value: part.gas ?? 0, type: 'number' },
            { key: 't', label: 'DOUT threshold (trimpot, 0 … 100)', value: part.threshold ?? 50, type: 'number' }] });
          if (r) mutate(() => { part.gas = Math.max(0, Math.min(100, Number(r.g) || 0)); part.threshold = Math.max(0, Math.min(100, Number(r.t) || 0)); });
        },
        joystick: async () => {
          const r = await ask({ title: 'Joystick', okLabel: 'Set', fields: [
            { key: 'x', label: 'X position (0 … 100 %, 50 = centre)', value: Math.round((part.x ?? 0.5) * 100), type: 'number' },
            { key: 'y', label: 'Y position (0 … 100 %, 50 = centre)', value: Math.round((part.y ?? 0.5) * 100), type: 'number' },
            { key: 'p', label: 'Button', value: part.closed ? 'pressed' : 'released', options: ['released', 'pressed'] }] });
          if (r) mutate(() => { part.x = Math.max(0, Math.min(100, Number(r.x))) / 100; part.y = Math.max(0, Math.min(100, Number(r.y))) / 100; part.closed = r.p === 'pressed'; });
        },
        lm317: oneNum('LM317', 'Output voltage (V), 1.25 … 37', part.vout ?? 5, 1.25, (v) => { part.vout = Math.min(37, v); }),
        soil: oneNum('Soil moisture', 'Moisture (%), 0 = dry air … 100 = water', part.moisture ?? 40, 0, (v) => { part.moisture = Math.min(100, v); }),
        buck: oneNum('Buck converter', 'Output voltage (V), 1.25 … 35', part.vout ?? 5, 1.25, (v) => { part.vout = Math.min(35, v); }),
        lm35: oneNum('LM35', 'Temperature (°C), 2 … 150', part.tempC ?? 25, 0, (v) => { part.tempC = Math.min(150, v); }),
        resistor: async () => {
          const r = await ask({ title: 'Resistor', okLabel: 'Set', fields: [
            { key: 'r', label: 'Resistance (Ω)', value: part.r || 220, type: 'number' },
            { key: 'w', label: 'Power rating — the simulator burns it past this', options: ['0.125', '0.25', '0.5', '1', '2', '5'], value: String(part.watts || 0.25) }] });
          if (r) mutate(() => { part.r = Math.max(1, Number(r.r) || 220); part.watts = Number(r.w) || 0.25; });
        },
        ldr: oneNum('LDR', 'Resistance right now (Ω) — bright ≈ 1k, dark ≈ 100k', part.r || 10000, 1, (v) => { part.r = v; }),
        thermistor: oneNum('Thermistor', 'Resistance right now (Ω)', part.r || 10000, 1, (v) => { part.r = v; }),
        fuse: oneNum('Fuse', 'Rating (A)', part.r || 1, 0.05, (v) => { part.r = v; }),
        capE: oneNum('Electrolytic capacitor', 'Voltage rating (V)', part.vr || 16, 1, (v) => { part.vr = v; }),
        capC: oneNum('Ceramic capacitor', 'Voltage rating (V)', part.vr || 50, 1, (v) => { part.vr = v; }),
        tmp36: oneNum('TMP36', 'Temperature (°C), −40 … 125', part.tempC ?? 25, -40, (v) => { part.tempC = Math.min(125, v); }),
        pot: async () => {
          const r = await ask({ title: 'Potentiometer', okLabel: 'Set', fields: [
            { key: 'r', label: 'Total resistance (Ω)', value: part.r || 10000, type: 'number' },
            { key: 'pos', label: 'Wiper position (0 … 100 %)', value: Math.round((part.pos ?? 0.5) * 100), type: 'number' }
          ] });
          if (!r) return;
          mutate(() => {
            part.r = Math.max(10, Number(r.r) || 10000);
            part.pos = Math.min(1, Math.max(0, (Number(r.pos) || 0) / 100));
          });
        },
        led: async () => {
          const r = await ask({ title: 'LED', fields: [{ key: 'c', label: 'Color',
            options: ['red', 'orange', 'yellow', 'green', 'blue', 'white'], value: part.color || 'red' }] });
          if (r) mutate(() => { part.color = r.c; });
        },
        psu: async () => {
          const r = await ask({ title: 'Power supply', okLabel: 'Set', fields: [
            { key: 'volts', label: 'Voltage (V) — required', value: part.volts ?? 5, type: 'number' },
            { key: 'amps', label: 'Current capacity (A) — blank = unlimited', value: part.amps ?? 1, type: 'number' },
            { key: 'watts', label: 'Power (W) — optional, overrides amps', value: part.watts ?? '', type: 'number' }
          ] });
          if (!r || r.volts === '') return;
          mutate(() => {
            part.volts = Math.max(0.1, Number(r.volts) || 5);
            part.amps = r.amps === '' ? undefined : Math.max(0.01, Number(r.amps) || 1);
            part.watts = r.watts === '' ? undefined : Math.max(0.1, Number(r.watts));
            if (part.watts) part.amps = part.watts / part.volts;
          });
        }
      };
      if (part.type === 'pot') {
        n.querySelector('.whead').addEventListener('wheel', (e) => {
          e.preventDefault(); e.stopPropagation();
          part.pos = Math.min(1, Math.max(0, (part.pos ?? 0.5) + (e.deltaY < 0 ? 0.05 : -0.05)));
          const d = n.querySelector('.whead .dim');
          if (d) d.textContent = `${U.ohms(part.r || 10000)} @${Math.round(part.pos * 100)}%`;
          if (simOn) runSim();
          saveViewSoon();
        }, { passive: false });
      }
      if (editors[part.type]) {
        n.querySelector('.whead').addEventListener('dblclick', editors[part.type]);
        n.title = part.type === 'button' ? 'double-click: press/release · right-click: more'
          : part.type === 'pot' ? 'double-click: edit · scroll on the title: turn the knob'
          : 'double-click: edit values · right-click: more';
      }
      for (const port of def2.ports) {
        const key = 'part:' + part.uid + ':' + port.id;
        let extras = '';
        if (simOn && simResult && simResult.netOf.has(key)) {
          const v = simResult.netVolts[simResult.netOf.get(key)];
          if (v !== undefined) extras = v.toFixed(1) + 'V';
        }
        n.appendChild(portDot(key, port.label, port.type, '', extras));
      }
      draggable(n, (x, y) => { part.x = x; part.y = y; });
      nodesEl.appendChild(n);
    }
    applyView();
    requestAnimationFrame(() => { drawWires(); paintParts(); });
  }

  const STAGES = ['hot', 'stressed', 'smoking', 'destroyed'];
  const SRC_TYPES = new Set(['psu', 'bat9v', 'bat4aa', 'lipo', 'cr2032', 'solar', 'usbuart', 'ch341a']);
  function paintParts() {
    if (!nodesEl) return;
    // damage: a class per stage and per look, so the node itself shows it
    for (const part of model.parts) {
      const node = nodesEl.querySelector(`[data-uid="${part.uid}"]`);
      if (!node) continue;
      const d = damage.parts[part.uid];
      const stage = d ? (d.failed ? 'destroyed' : d.stage) : 'ok';
      for (const s of STAGES) node.classList.toggle('dmg-' + s, (simOn || s === 'destroyed') && stage === s);
      for (const l of ['char', 'darken', 'smoke', 'bulge', 'crack', 'swell', 'flash']) node.classList.toggle('look-' + l, !!(d && d.look === l && (d.failed || d.stage === 'smoking' || d.stage === 'stressed')));
      let tag = node.querySelector('.wdmg');
      const st = simOn && simResult ? simResult.partState[part.uid] : null;
      const text = d && d.failed ? (d.mode === 'short' ? 'FAILED SHORT' : 'BURNED OUT') :
        d && simOn && d.ratio > 0.85 ? Math.round(d.ratio * 100) + '% of rating' : '';
      if (text) {
        if (!tag) { tag = document.createElement('div'); tag.className = 'wdmg'; node.appendChild(tag); }
        tag.textContent = (d.failed ? '💀 ' : d.ratio > 1 ? '🔥 ' : '♨ ') + text;
        tag.title = d.failed ? (d.why || 'failed') + ' · right-click → Repair' : 'Running at ' + Math.round(d.ratio * 100) + '% of what it is rated for';
        tag.classList.toggle('over', d.failed || d.ratio > 1);
      } else if (tag) tag.remove();
      // supply total on every source
      let sup = node.querySelector('.wsupply');
      if (st && SRC_TYPES.has(part.type) && st.current > 1e-4) {
        if (!sup) { sup = document.createElement('span'); sup.className = 'wsupply'; node.querySelector('.whead').insertBefore(sup, node.querySelector('.wnodei')); }
        sup.textContent = '⚡ ' + (U.si ? U.si(st.current, 'A') : (st.current * 1000).toFixed(0) + ' mA');
        sup.title = 'Total current drawn from ' + part.name;
      } else if (sup) sup.remove();
    }
    // the board: per-pin load bars, burned-out pins, a fried chip
    const bn = nodesEl.querySelector('.wnode.board');
    if (bn) {
      bn.classList.toggle('dmg-fried', !!damage.boardDead);
      const def = ctx.getBoardDef();
      def.pins.forEach((pin, i) => {
        const port = bn.querySelector(`[data-key="board:${i}"]`);
        if (!port || pin.tele == null) return;
        const dead = damage.pins[pin.tele] && damage.pins[pin.tele].failed;
        port.classList.toggle('pin-dead', !!dead || !!damage.boardDead);
        let bar = port.querySelector('.wload');
        const I0 = simOn && simResult && simResult.pinCurrents ? simResult.pinCurrents[pin.tele] : null;
        if (I0 != null && I0 > 1e-4) {
          if (!bar) { bar = document.createElement('span'); bar.className = 'wload'; bar.innerHTML = '<i></i>'; port.appendChild(bar); }
          const f = Math.min(1, I0 / 0.04);
          bar.firstChild.style.width = Math.round(f * 100) + '%';
          bar.className = 'wload' + (I0 > 0.04 ? ' over' : I0 > 0.02 ? ' warn' : '');
          bar.title = `Pin load ${(I0 * 1000).toFixed(1)} mA of the 40 mA absolute maximum (20 mA recommended)`;
        } else if (bar) bar.remove();
      });
      let rail = bn.querySelector('.wrails');
      const rc = simOn && simResult ? (simResult.railCurrents || []).filter((r) => r.current > 1e-4) : [];
      if (rc.length || damage.boardDead) {
        if (!rail) { rail = document.createElement('div'); rail.className = 'wrails'; bn.querySelector('.whead').after(rail); }
        const byV = new Map();
        for (const r of rc) byV.set(r.volts, (byV.get(r.volts) || 0) + r.current);
        rail.textContent = (damage.boardDead ? '💀 Chip fried · ' : '') + [...byV].map(([v, a]) => `${v} V rail ${U.si ? U.si(a, 'A') : (a * 1000).toFixed(0) + ' mA'}`).join(' · ');
      } else if (rail) rail.remove();
    }
    for (const part of model.parts) {
      const el = nodesEl.querySelector(`[data-uid="${part.uid}"] .wled`);
      if (!el) continue;
      const st = simOn && simResult ? simResult.partState[part.uid] : null;
      const meter = nodesEl.querySelector(`[data-uid="${part.uid}"] .wmeter`);
      if (meter) {
        const rd = st && st.reading;
        meter.textContent = rd ? U.si(rd.value, rd.unit) : '—';
        meter.classList.toggle('off', !rd);
      }
      if (st && st.on) {
        const bright = Math.min(1, st.current / 0.02);
        const LEDC = { red: '#ff5c5c', green: '#3fd07a', blue: '#4aa3ff', yellow: '#ffd94a',
                       white: '#ffffff', orange: '#ff9d3f' };
        const c = part.type === 'led' ? (LEDC[part.color] || '#ff5c5c') : '#3fd07a';
        el.style.background = c;
        el.style.boxShadow = `0 0 ${4 + bright * 10}px ${c}`;
        el.title = (st.current * 1000).toFixed(1) + ' mA';
      } else if (st && st.reversed) {
        el.style.background = '#ff5c5c';
        el.style.boxShadow = 'none';
        el.title = 'reversed — no current';
      } else {
        el.style.background = '#333';
        el.style.boxShadow = 'none';
        el.title = '';
      }
    }
  }

  function draggable(el, onMove) {
    const head = el.querySelector('.whead');
    head.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.classList.contains('wx') || e.target.classList.contains('winfobtn')) return;
      const z = model.view.z;
      const sx = e.clientX, sy = e.clientY;
      const startL = el.offsetLeft, startT = el.offsetTop;
      let moved = false;
      const move = (ev) => {
        moved = true;
        el.style.left = (ev.altKey ? Math.round(startL + (ev.clientX - sx) / z) : snapW(startL + (ev.clientX - sx) / z)) + 'px';
        el.style.top = (ev.altKey ? Math.round(startT + (ev.clientY - sy) / z) : snapW(startT + (ev.clientY - sy) / z)) + 'px';
        scheduleWires();
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (moved) {
          hist.push(snapshot());          // pre-move state — one undo step per drag
          onMove(el.offsetLeft, el.offsetTop);
          save();
        }
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  }

  function portCenter(key) {
    const el = nodesEl.querySelector(`[data-key="${key}"] .dot`);
    if (!el) return null;
    const r = el.getBoundingClientRect(), c = svg.getBoundingClientRect();
    return { x: r.left + r.width / 2 - c.left, y: r.top + r.height / 2 - c.top };
  }

  let wireRaf = 0;
  function scheduleWires() {
    if (wireRaf) return;
    wireRaf = requestAnimationFrame(() => { wireRaf = 0; drawWires(); });
  }

  function wireTitle(w, i, sim) {
    const vf = simResult.netVolts[simResult.netOf.get(w.from)] || 0;
    const vt = simResult.netVolts[simResult.netOf.get(w.to)] || 0;
    const supply = (simResult.railCurrents || []).reduce((t, r) => t + r.current, 0) +
      Object.values(simResult.pinCurrents || {}).reduce((t, x) => t + x, 0);
    const share = supply > 1e-6 ? ` · ${Math.min(100, Math.round(sim.current / supply * 100))}% of the board's supply current` : '';
    const over = sim.current > WIRE_SAFE_AMPS ? ' · OVER a jumper wire\'s safe ~1 A, it will get hot' : '';
    return `${U.si ? U.si(sim.current, 'A') : (sim.current * 1000).toFixed(1) + ' mA'} ${sim.dir >= 0 ? '→' : '←'} · ${vf.toFixed(2)} V to ${vt.toFixed(2)} V${share}${over}`;
  }

  function drawWires() {
    if (!svg) return;
    svg.innerHTML = '';
    const geo = [];
    model.wires.forEach((w, i) => {
      const a = portCenter(w.from), b = portCenter(w.to);
      if (!a || !b) return;
      const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
      const sim = simOn && simResult ? simResult.wireCurrents[i] : null;
      const mA = sim ? sim.current * 1000 : 0;
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', w.color || defaultColor(w.from, w.to));
      path.setAttribute('stroke-width', i === selWire ? 4 : (mA > 1 ? Math.min(5, 2 + mA / 40) : 2.2));
      path.setAttribute('stroke-linecap', 'round');
      path.style.cursor = 'pointer';
      if (i === selWire) path.setAttribute('stroke-dasharray', '6 4');
      else if (mA > 0.5 && !fx) {
        path.setAttribute('stroke-dasharray', '7 5');
        path.classList.add(sim.dir >= 0 ? 'flow-f' : 'flow-r');
      }
      if (sim && fx) {
        geo.push({ a, b, dx, current: sim.current, dir: sim.dir, rating: WIRE_SAFE_AMPS, index: i });
        if (simOn && mA < 0.01) path.setAttribute('opacity', '0.45');   // dead branch: dim and still
      }
      const title = document.createElementNS(NS, 'title');
      title.textContent = sim ? wireTitle(w, i, sim) : 'wire';
      path.appendChild(title);
      path.addEventListener('click', (e) => {
        e.stopPropagation();
        selWire = i;
        root.querySelector('#wiringColors').classList.remove('hidden');
        // running: also trace the loop this wire's current belongs to
        loopHighlight = simOn ? traceLoop(i) : null;
        if (simOn && loopHighlight) {
          const ia = simResult.wireCurrents[i].current;
          ctx.toast(`Loop traced: ${loopHighlight.size} wire${loopHighlight.size === 1 ? '' : 's'} · ${U.si ? U.si(ia, 'A') : (ia * 1000).toFixed(1) + ' mA'} in this wire. Click empty canvas to clear.`, 3000);
        }
        drawWires();
      });
      path.addEventListener('contextmenu', (e) => {
        e.preventDefault(); e.stopPropagation();
        selWire = -1;
        root.querySelector('#wiringColors').classList.add('hidden');
        mutate(() => { model.wires.splice(i, 1); });
        ctx.toast('Wire removed — Ctrl+Z restores it', 1600);
      });
      svg.appendChild(path);
    });
    // ghost preview while wiring
    if (ghost) {
      const a = portCenter(ghost.fromKey);
      if (a) {
        const path = document.createElementNS(NS, 'path');
        const dx = Math.max(30, Math.abs(ghost.x - a.x) / 2);
        path.setAttribute('d', `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${ghost.x - dx} ${ghost.y}, ${ghost.x} ${ghost.y}`);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', '#ff6500');
        path.setAttribute('stroke-width', 2);
        path.setAttribute('stroke-dasharray', '4 4');
        path.setAttribute('opacity', '0.75');
        path.style.pointerEvents = 'none';
        svg.appendChild(path);
      }
    }
    if (fx) pushFx(geo);
  }

  // hand the effects layer this frame's geometry: wires, paths through parts,
  // and every part's heat and damage
  function pushFx(geo) {
    if (!simOn || !simResult) { fx.update({ wires: [], flows: [], parts: [] }); paintVoltMap(); return; }
    const c = svg.getBoundingClientRect();
    const flows = [];
    const parts = [];
    const nowS = damage.t;
    // the busiest wire of each net carries a current badge
    const best = new Map();
    geo.forEach((g) => {
      const n = simResult.netOf.get(model.wires[g.index].from);
      if (g.current > 1e-3 && (!best.has(n) || best.get(n).current < g.current)) best.set(n, g);
    });
    for (const g of best.values()) g.badge = true;
    for (const part of model.parts) {
      const st = simResult.partState[part.uid];
      const el = nodesEl.querySelector(`[data-uid="${part.uid}"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const d = damage.parts[part.uid] || {};
      parts.push({ x: r.left - c.left, y: r.top - c.top, w: r.width, h: r.height,
        stage: d.stage || (d.failed ? 'destroyed' : 'ok'), ratio: d.ratio || 0, look: d.look, failed: !!d.failed,
        fire: !!(d.fireUntil && d.fireUntil > nowS), flashKey: d.failed && d.at ? part.uid + ':' + d.at : null,
        failedAt: d.at, sinceFail: d.at != null ? nowS - d.at : null });
      for (const f of (st && st.flows) || []) {
        if (Math.abs(f.i) < 2e-4) continue;
        const a = portCenter(f.a), b = portCenter(f.b);
        if (a && b) flows.push({ a, b, current: Math.abs(f.i), dir: f.i >= 0 ? 1 : -1 });
      }
    }
    fx.update({ wires: geo, flows, parts, highlight: loopHighlight });
    paintBadges(geo.filter((g) => g.badge));
    paintVoltMap();
  }
  function paintBadges(list) {
    if (!svg) return;
    for (const g of list) {
      const mx = (g.a.x + g.b.x) / 2, my = (g.a.y + g.b.y) / 2;
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', mx); t.setAttribute('y', my - 8);
      t.setAttribute('class', 'wbadge' + (g.current > WIRE_SAFE_AMPS ? ' over' : ''));
      t.setAttribute('text-anchor', 'middle');
      t.textContent = U.si ? U.si(g.current, 'A') : (g.current * 1000).toFixed(1) + ' mA';
      svg.appendChild(t);
    }
  }
  // voltage map: every port dot tinted from 0 V (blue) to the circuit's peak
  function paintVoltMap() {
    if (!nodesEl) return;
    const on = !!(fxPrefs.heatmap && simOn && simResult);
    const vmax = on ? Math.max(0.1, ...simResult.netVolts.map((v) => Math.abs(v || 0))) : 1;
    nodesEl.querySelectorAll('.wport[data-key]').forEach((p) => {
      const dot = p.querySelector('.dot');
      if (!dot) return;
      const key = p.getAttribute('data-key');
      if (!on || !simResult.netOf.has(key)) { dot.style.removeProperty('--vmap'); dot.classList.remove('vmap'); return; }
      const v = simResult.netVolts[simResult.netOf.get(key)] || 0;
      const f = Math.max(0, Math.min(1, v / vmax));
      dot.style.setProperty('--vmap', `hsl(${Math.round(220 - f * 220)}, 90%, 55%)`);
      dot.classList.add('vmap');
    });
  }

  async function exportHeader() {
    const dir = ctx.getProjectDir();
    if (!dir) return ctx.toast('Open a project first');
    const def = ctx.getBoardDef();
    const text = U.buildPinsHeader(model, def);
    if (!/#define/.test(text)) return ctx.toast('Wire a part to a board pin first: nothing to export yet', 2600);
    const path = dir + sep(dir) + 'pins.h';
    if (await ctx.api.file.exists(path)) {
      const cur = await ctx.api.file.read(path).catch(() => '');
      if (cur && !/ElectriCAD/.test(cur)) {
        const ok = await window.electricadConfirm('pins.h exists',
          'Your project already has a pins.h that ElectriCAD did not write. Overwrite it?',
          [{ label: 'Cancel', value: false }, { label: 'Overwrite', value: true, danger: true }]);
        if (!ok) return;
      }
    }
    await ctx.api.file.write(path, text);
    ctx.toast('pins.h written — #include "pins.h" in your sketch');
    if (ctx.onFilesChanged) ctx.onFilesChanged();
  }

  async function exportBom() {
    if (!model.parts.length) return ctx.toast('The canvas is empty');
    const ids = [...new Set(model.parts.map((p) => p.catalogId).filter(Boolean))];
    const prices = {};
    for (const id of ids) {
      try { const item = await ctx.api.catalog.get(id); if (item && item.price != null) prices[id] = item.price; } catch (e) {}
    }
    const bom = U.buildBom(model, prices);
    const dir = ctx.getProjectDir();
    const p = await ctx.api.file.saveDialog({ defaultPath: (dir ? dir + sep(dir) : '') + 'bom.csv',
      filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (!p) return;
    await ctx.api.file.write(p, bom.csv);
    ctx.toast(`BOM: ${bom.rows.length} line${bom.rows.length === 1 ? '' : 's'}` + (bom.total ? ` · $${bom.total.toFixed(2)} known` : ''), 3000);
    if (ctx.onFilesChanged) ctx.onFilesChanged();
  }

  // a pixel-exact PNG of what's on screen (Electron captures the region)
  async function exportImage() {
    if (!model.parts.length) return ctx.toast('The canvas is empty');
    const dir = ctx.getProjectDir();
    const p = await ctx.api.file.saveDialog({ defaultPath: (dir ? dir + sep(dir) : '') + 'circuit.png',
      filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (!p) return;
    const r = canvasEl.getBoundingClientRect();
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    await ctx.api.app.capture({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }, p);
    ctx.toast('Saved ' + p.split(/[\\/]/).pop(), 2200);
    if (ctx.onFilesChanged) ctx.onFilesChanged();
  }

  return {
    exportImage,
    flushSave,
    async init(host, context) { ctx = context; build(host); await load(); render(); },
    async onProjectChange() { if (root) { await load(); setSim(false); render(); } },
    refreshLive() {
      // telemetry sync while simulating: real pin states drive the circuit
      if (root && root.offsetParent && simOn) runSim();
    },
    isActive() { return !!(root && root.offsetParent); },
    // live sim + damage picture of one part, for its details panel
    partLive(uid) {
      const part = model && model.parts.find((x) => x.uid === Number(uid));
      if (!part) return null;
      const d = damage.parts[part.uid] || null;
      const st = simOn && simResult ? simResult.partState[part.uid] : null;
      return { running: simOn, damage: d, bars: st ? DMG.stressBars(part, st, simResult) : [] };
    },
    // a compact picture of the canvas and the running sim, for the copilot
    copilotContext,
    previewCopilotChanges,
    wiredPinLabels,
    designInfo,
    repairAll,
    // the pins as the running simulation drives them (the ones set by hand on
    // the canvas), for the live board when no real board is streaming
    simPinStates() { return simOn && model ? currentPinStates() : null; },
    placeCatalogItem,
    placeLibPart,
    swapLibPart,
    swapInfo,
    showPartInfo,
    // the hover box for a canvas part, for the PCB view
    partTip(uid) { const p = model && model.parts.find((x) => x.uid === Number(uid)); return p ? canvasPartTip(p, P.defOf(p) || partDef(p.type)) : null; }
  };
})();
