// ElectriCAD copilot: the parts that turn a model's reply into something the
// app can act on, kept pure so they can be tested without Electron.
//
// The model describes circuit changes in one fenced block:
//
//   ```electricad-changes
//   { "summary": "Add a 220 Ω resistor in series with LED1",
//     "add":    [{ "name": "R9", "type": "resistor", "r": 220 }],
//     "set":    [{ "part": "R1", "r": 330 }],
//     "remove": ["R3"],
//     "unwire": [{ "from": "board.D9", "to": "LED1.anode" }],
//     "wire":   [{ "from": "board.D9", "to": "R9.a" }, { "from": "R9.b", "to": "LED1.anode" }] }
//   ```
//
// Ports are "<part name>.<port id>" or "board.<pin label>". Nothing is
// applied until the user presses Apply, and the whole change is one undo.
(function (root) {
  const SETTABLE = ['r', 'color', 'vf', 'vr', 'vz', 'watts', 'volts', 'amps', 'vout', 'dropout', 'ifmax', 'icmax',
    'closed', 'pos', 'tempC', 'light', 'gas', 'threshold', 'moisture', 'coilV', 'name'];
  const MAX_ADDS = 40;

  function parseReply(text) {
    const out = { changes: [], files: [] };
    const re = /```([\w+.-]*)([^\n]*)\n([\s\S]*?)```/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      const lang = m[1].toLowerCase();
      const info = m[2].trim();
      const body = m[3];
      if (lang === 'electricad-changes' || lang === 'electricad') {
        try {
          const j = JSON.parse(body);
          out.changes.push(j);
        } catch (e) {
          out.changes.push({ error: 'The copilot sent a change block that is not valid JSON: ' + e.message });
        }
        continue;
      }
      const fm = /(?:^|\s)file=("?)([^"\s]+)\1/.exec(info);
      if (fm) out.files.push({ lang, file: fm[2], code: body.replace(/\n$/, '') });
    }
    return out;
  }

  // resolve "R1.a" / "board.D9" against the canvas. boardPins: [{label, key}]
  function makeResolver(model, boardPins, defOf, added) {
    const byName = new Map();
    for (const p of model.parts) byName.set(String(p.name || '').toLowerCase(), p);
    for (const p of added) byName.set(String(p.name || '').toLowerCase(), p);
    return function resolve(ref) {
      const s = String(ref || '').trim();
      const dot = s.lastIndexOf('.');
      if (dot <= 0) throw new Error(`"${s}" is not a port (use Part.port or board.PIN)`);
      const who = s.slice(0, dot), port = s.slice(dot + 1);
      if (who.toLowerCase() === 'board') {
        const want = port.toUpperCase();
        const pin = boardPins.find((b) => String(b.label).toUpperCase() === want) ||
          boardPins.find((b) => String(b.label).toUpperCase() === want.replace(/^D(?=\d)/, '')) ||
          boardPins.find((b) => 'D' + String(b.label).toUpperCase() === want);
        if (!pin) throw new Error(`the board has no pin "${port}"`);
        return pin.key;
      }
      const part = byName.get(who.toLowerCase());
      if (!part) throw new Error(`there is no part named "${who}"`);
      const def = defOf(part);
      const ids = def ? def.ports.map((p) => p.id) : [];
      const id = ids.find((x) => x.toLowerCase() === port.toLowerCase()) ||
        (def ? (def.ports.find((p) => String(p.label || '').toLowerCase() === port.toLowerCase()) || {}).id : null);
      if (!id) throw new Error(`${who} has no port "${port}" (it has ${ids.join(', ') || 'none'})`);
      return 'part:' + part.uid + ':' + id;
    };
  }

  // Turn one change block into concrete operations, or explain why not.
  // Returns { summary, add: [part], set: [{uid, patch}], remove: [uid],
  //           wire: [{from,to}], unwire: [{from,to}], errors: [] }
  function plan(change, model, boardPins, { defOf, knownTypes, nextUid, at }) {
    const errors = [];
    const res = { summary: String(change.summary || 'Circuit changes'), add: [], set: [], remove: [], wire: [], unwire: [], errors };
    if (change.error) { errors.push(change.error); return res; }
    let uid = nextUid;
    const pos = at || { x: 300, y: 120 };
    (change.add || []).slice(0, MAX_ADDS).forEach((a, i) => {
      if (!a || !knownTypes.has(a.type)) { errors.push(`unknown part type "${a && a.type}"`); return; }
      const name = String(a.name || a.type).slice(0, 40);
      if (model.parts.some((p) => String(p.name).toLowerCase() === name.toLowerCase()) ||
          res.add.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
        errors.push(`a part named "${name}" already exists`); return;
      }
      const part = { uid: uid++, type: a.type, name, x: Math.round(pos.x + (i % 4) * 170), y: Math.round(pos.y + Math.floor(i / 4) * 140) };
      for (const k of SETTABLE) if (k !== 'name' && a[k] !== undefined) part[k] = a[k];
      res.add.push(part);
    });
    const resolve = makeResolver(model, boardPins, defOf, res.add);
    for (const s of change.set || []) {
      const part = model.parts.find((p) => String(p.name).toLowerCase() === String(s.part || '').toLowerCase());
      if (!part) { errors.push(`there is no part named "${s.part}" to change`); continue; }
      const patch = {};
      for (const k of SETTABLE) if (s[k] !== undefined) patch[k] = k === 'name' ? String(s[k]).slice(0, 40) : s[k];
      if (!Object.keys(patch).length) { errors.push(`nothing to change on ${s.part}`); continue; }
      res.set.push({ uid: part.uid, name: part.name, patch });
    }
    for (const r of change.remove || []) {
      const part = model.parts.find((p) => String(p.name).toLowerCase() === String(r).toLowerCase());
      if (!part) errors.push(`there is no part named "${r}" to remove`);
      else res.remove.push(part.uid);
    }
    for (const kind of ['unwire', 'wire']) {
      for (const w of change[kind] || []) {
        try {
          const from = resolve(w.from), to = resolve(w.to);
          if (from === to) { errors.push(`${w.from} → ${w.to} connects a port to itself`); continue; }
          if (kind === 'wire' && w.color && /^#[0-9a-f]{6}$/i.test(w.color)) res.wire.push({ from, to, color: w.color });
          else res[kind].push({ from, to });
        } catch (e) { errors.push(e.message); }
      }
    }
    return res;
  }

  // apply a plan to a model in place (the caller wraps it in one undo step)
  function applyPlan(model, p) {
    const same = (w, x) => (w.from === x.from && w.to === x.to) || (w.from === x.to && w.to === x.from);
    model.wires = model.wires.filter((w) => !p.unwire.some((x) => same(w, x)));
    for (const uid of p.remove) {
      model.parts = model.parts.filter((q) => q.uid !== uid);
      model.wires = model.wires.filter((w) => !w.from.startsWith('part:' + uid + ':') && !w.to.startsWith('part:' + uid + ':'));
    }
    for (const s of p.set) {
      const part = model.parts.find((q) => q.uid === s.uid);
      if (part) Object.assign(part, s.patch);
    }
    for (const a of p.add) model.parts.push(a);
    for (const w of p.wire) if (!model.wires.some((x) => same(x, w))) model.wires.push(w);
    return model;
  }

  // one line per change, for the preview card
  function describePlan(p, nameOf) {
    const lines = [];
    for (const a of p.add) lines.push(`➕ Add ${a.name} (${a.type}${a.r != null ? ', ' + a.r + ' Ω' : ''})`);
    for (const s of p.set) lines.push(`✎ ${s.name}: ` + Object.entries(s.patch).map(([k, v]) => `${k} = ${v}`).join(', '));
    for (const uid of p.remove) lines.push(`🗑 Remove ${nameOf(uid)}`);
    for (const w of p.unwire) lines.push(`✂ Unwire ${nameOf(w.from)} — ${nameOf(w.to)}`);
    for (const w of p.wire) lines.push(`〰 Wire ${nameOf(w.from)} → ${nameOf(w.to)}`);
    return lines;
  }

  // the canvas as compact text for the model: parts, values, wires, and the
  // running simulation (currents, warnings, damage). Capped in size.
  function circuitText({ board, parts, wires, portName, sim, damageLog, partLive }, limit) {
    const L = [];
    L.push(`Board on the canvas: ${board}`);
    L.push('Parts (name: type, values, ports):');
    for (const p of parts) {
      const vals = SETTABLE.filter((k) => k !== 'name' && p[k] !== undefined).map((k) => `${k}=${p[k]}`).join(' ');
      const live = partLive ? partLive(p) : '';
      L.push(`- ${p.name}: ${p.type}${vals ? ' ' + vals : ''}; ports ${p.ports.join(', ')}${live ? ' | ' + live : ''}`);
    }
    L.push('Wires:');
    for (const w of wires) L.push(`- ${portName(w.from)} — ${portName(w.to)}${w.current != null ? ` (${(w.current * 1000).toFixed(1)} mA)` : ''}`);
    if (sim) {
      L.push(`Simulator: ${sim.running ? 'RUNNING' : 'stopped'}`);
      for (const w of sim.warnings || []) L.push(`- [${w.level}] ${w.msg}`);
    }
    if (damageLog && damageLog.length) {
      L.push('Damage so far (newest last):');
      for (const e of damageLog.slice(-12)) L.push('- ' + e.msg);
    }
    let text = L.join('\n');
    if (limit && text.length > limit) text = text.slice(0, limit) + '\n… (circuit truncated)';
    return text;
  }

  // the changed lines between two texts, for the code preview (LCS on lines,
  // small files; large ones fall back to a whole-file replacement)
  function lineDiff(a, b) {
    const A = String(a).split('\n'), B = String(b).split('\n');
    if (A.length * B.length > 4e6) return [{ op: '-', text: `(${A.length} lines)` }, { op: '+', text: `(${B.length} lines)` }];
    const n = A.length, m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { out.push({ op: ' ', text: A[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: '-', text: A[i++] });
      else out.push({ op: '+', text: B[j++] });
    }
    while (i < n) out.push({ op: '-', text: A[i++] });
    while (j < m) out.push({ op: '+', text: B[j++] });
    return out;
  }

  // pins the sketch uses that the wiring does not connect, and the reverse
  function pinMismatch(code, wiredLabels) {
    const used = new Set();
    const src = String(code || '').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /\b(?:pinMode|digitalWrite|digitalRead|analogWrite|analogRead|tone|noTone)\s*\(\s*(A?\d+)\b/g;
    let m;
    while ((m = re.exec(src))) used.add(m[1].toUpperCase());
    const defs = /#define\s+\w+\s+(A?\d+)\b|const\s+(?:int|uint8_t|byte)\s+\w+\s*=\s*(A?\d+)\s*;/g;
    while ((m = defs.exec(src))) used.add((m[1] || m[2]).toUpperCase());
    const wired = new Set([...wiredLabels].map((x) => String(x).toUpperCase().replace(/^D(?=\d)/, '')));
    return {
      inCodeNotWired: [...used].filter((p) => !wired.has(p)).sort(),
      wiredNotInCode: [...wired].filter((p) => !used.has(p) && /^A?\d+$/.test(p)).sort()
    };
  }

  const INSTRUCTIONS = `When you propose changes to the user's circuit on the wiring canvas, put them in ONE fenced block with the language electricad-changes containing JSON:
{"summary": "...", "add": [{"name":"R9","type":"resistor","r":220}], "set": [{"part":"R1","r":330}], "remove": ["R3"], "unwire": [{"from":"board.9","to":"LED1.anode"}], "wire": [{"from":"board.9","to":"R9.a"}]}
Ports are PartName.portId exactly as listed in the circuit, or board.<pin label>. Only use part types and ports you were shown. The user previews the change and presses Apply; never claim it is already done.
When you change a source file, give the WHOLE new file in one fenced block whose info string names it, e.g. \`\`\`cpp file=sketch.ino — the user sees a diff and presses Apply.
Never place PCB orders, upload firmware, or flash boards yourself; tell the user which button to press.`;

  const api = { parseReply, plan, applyPlan, describePlan, circuitText, lineDiff, pinMismatch, INSTRUCTIONS, SETTABLE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADCopilot = api;
})(typeof window !== 'undefined' ? window : globalThis);
