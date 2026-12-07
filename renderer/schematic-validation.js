// Checks the wiring model without changing it. Port keys match wiring.json.
(function (root) {
  'use strict';

  function validate(model, boardDef, partDefs) {
    const parts = Array.isArray(model && model.parts) ? model.parts : [];
    const wires = Array.isArray(model && model.wires) ? model.wires : [];
    const pins = Array.isArray(boardDef && boardDef.pins) ? boardDef.pins : [];
    const issues = [];
    const byPort = {};
    const byPart = {};
    const ports = new Set();
    const partByUid = new Map();
    const explicitRefs = new Map();
    const connected = new Set();
    const parent = new Map();
    const add = (severity, code, message, keys = [], uid) =>
      issues.push({ severity, code, message, keys, ...(uid == null ? {} : { uid }) });
    const find = (key) => {
      if (!parent.has(key)) parent.set(key, key);
      let p = parent.get(key);
      if (p !== key) { p = find(p); parent.set(key, p); }
      return p;
    };
    const unite = (a, b) => parent.set(find(b), find(a));
    const defOf = (part) => typeof partDefs === 'function' ? partDefs(part)
      : partDefs && typeof partDefs.defOf === 'function' ? partDefs.defOf(part)
        : Array.isArray(partDefs) ? partDefs.find((d) => d.type === part.type) : null;

    for (let i = 0; i < pins.length; i++) {
      if (!pins[i] || pins[i].extra) continue;
      ports.add('board:' + i);
    }
    for (const part of parts) {
      const uid = Number(part && part.uid);
      if (!Number.isSafeInteger(uid) || uid < 0) {
        add('error', 'invalid-uid', 'A part has an invalid ID');
        continue;
      }
      if (partByUid.has(uid)) {
        add('error', 'duplicate-uid', `Two parts share ID ${uid}`, [], uid);
        continue;
      }
      partByUid.set(uid, part);
      const ref = String(part.ref || '').trim().toUpperCase();
      if (ref) {
        if (explicitRefs.has(ref)) add('error', 'duplicate-ref', `Two parts use reference ${ref}`, [], uid);
        else explicitRefs.set(ref, uid);
      }
      const def = defOf(part);
      if (!def || !Array.isArray(def.ports)) {
        add('warning', 'unknown-part', `No pin definition for ${part.name || part.type || 'part ' + uid}`, [], uid);
        continue;
      }
      for (const port of def.ports) {
        if (!port || typeof port.id !== 'string' || !port.id) continue;
        ports.add(`part:${uid}:${port.id}`);
      }
    }

    const seenWires = new Set();
    for (let i = 0; i < wires.length; i++) {
      const wire = wires[i] || {};
      const a = wire.from, b = wire.to;
      if (typeof a !== 'string' || typeof b !== 'string' || !ports.has(a) || !ports.has(b)) {
        const bad = [a, b].filter((key) => !ports.has(key));
        add('error', 'invalid-wire-end', `Wire ${i + 1} refers to missing pin${bad.length === 1 ? '' : 's'}: ${bad.join(', ')}`, [a, b].filter((key) => typeof key === 'string'));
        continue;
      }
      if (a === b) {
        add('warning', 'self-wire', `Wire ${i + 1} joins ${a} to itself`, [a]);
        continue;
      }
      const pair = [a, b].sort().join('\u0000');
      if (seenWires.has(pair)) add('info', 'duplicate-wire', `Wire ${i + 1} duplicates an existing connection`, [a, b]);
      else seenWires.add(pair);
      connected.add(a); connected.add(b);
      unite(a, b);
    }

    for (const [uid, part] of partByUid) {
      const def = defOf(part);
      if (!def || !Array.isArray(def.ports)) continue;
      for (const port of def.ports) {
        const key = `part:${uid}:${port.id}`;
        if (!ports.has(key) || connected.has(key)) continue;
        const severity = def.required || port.required ? 'warning' : 'info';
        add(severity, 'unconnected-pin', `${part.name || def.name || part.type || 'Part ' + uid}: ${port.label || port.id} is unconnected`, [key], uid);
      }
    }

    const groups = new Map();
    for (const key of [...ports].sort()) {
      const p = find(key);
      if (!groups.has(p)) groups.set(p, []);
      groups.get(p).push(key);
    }
    const nets = [...groups.values()].sort((a, b) => a[0].localeCompare(b[0])).map((keys, i) => {
      const id = 'N' + (i + 1);
      const partUids = [...new Set(keys.filter((k) => k.startsWith('part:')).map((k) => Number(k.split(':')[1])))];
      const boardPins = keys.filter((k) => k.startsWith('board:')).map((k) => Number(k.split(':')[1]));
      for (const key of keys) byPort[key] = id;
      for (const uid of partUids) (byPart[uid] ||= []).push(id);
      return { id, ports: keys, partUids, boardPins };
    });
    return { issues, nets, byPort, byPart };
  }

  const api = { validate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADSchematic = api;
})(typeof window !== 'undefined' ? window : globalThis);
