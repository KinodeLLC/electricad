// The boards a design is built around, and the parts that go round them:
// cases, mounts, brackets, holders. Board sizes come from the makers' files
// the app already carries, or from the user's own PCB layout.
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const M = node ? require('./model.js') : root.ElectriCADModel3D;
  const Shape = node ? require('../pcbshape.js') : root.ElectriCADPcbShape;
  const r2 = (n) => +(+n).toFixed(2);

  // Largest plug shell each socket has to let through (USB-IF limits for micro and C)
  const PLUGS = { 'usb-c': [12.4, 6.5], 'usb-micro': [10.6, 8.5], 'usb-mini': [11, 8], 'usb-b': [13, 12], jack: [11, 11] };
  const SOCKET_H = { 'usb-c': 3.2, 'usb-micro': 2.7, 'usb-mini': 3.9, 'usb-b': 10.9, jack: 11 };

  function usbKind(c, id) {
    const s = `${c.pkg || ''} ${c.mpn || ''} ${c.label || ''} ${c.name || ''} ${c.value || ''}`;
    if (/USB[-_ ]?C|CX90B|CUSB31|TYPE[-_ ]?C|C$/i.test(s.trim())) return 'usb-c';
    if (/MINI/i.test(s) || id === 'nano') return 'usb-mini';
    const w = c.box ? Math.min(c.box[2] - c.box[0], c.box[3] - c.box[1]) : 0;
    if (/PN61729|USB[-_ ]?B\b/i.test(s) || (w >= 10 && !/MICRO/i.test(s))) return 'usb-b';
    return 'usb-micro';
  }
  // a built-in board. cad: its part list from boardparts.js, heightOf: board3d.partHeight
  function fromDef(def, cad, o) {
    const g = def && def.geo, opt = o || {};
    if (!g || !g.w || !g.h) return null;
    const parts = [], list = cad ? Object.values(cad) : [];
    const add = (name, kind, box, h, side, extra) => parts.push(Object.assign({ name, kind, box: box.map(r2), h, side: side || 'top' }, extra || {}));
    for (const c of list) {
      if (!c.box) continue;
      const side = c.side || 'top';
      if (c.kind === 'usb') { const k = usbKind(c, def.id); add('USB', k, c.box, SOCKET_H[k], side, { plug: k, face: 'left' }); }
      else if (c.kind === 'jack') add('Power jack', 'jack', c.box, 11, side, { plug: 'jack', face: 'left' });
      else if (c.kind === 'button') { const big = Math.min(c.box[2] - c.box[0], c.box[3] - c.box[1]) > 4.5; add(c.ref || 'Button', 'button', c.box, big ? 4.3 : 1.9, side); }
      else if (/^JST/i.test(c.pkg || '')) { const small = /SH4/i.test(c.pkg); add(small ? 'STEMMA QT' : 'Battery plug', 'jst', c.box, small ? 4.25 : 6, side); }
      else if (c.kind !== 'led' && opt.heightOf) { const h = opt.heightOf(c); if (h > 0) add(c.ref || c.kind, c.kind, c.box, h, side); }
    }
    if (!list.some((c) => c.kind === 'usb')) for (const d of def.decor || []) if (d.kind === 'usb' && d.at && d.at.length === 4) { const k = usbKind({ label: d.label, box: d.at }, def.id); add('USB', k, d.at, SOCKET_H[k], 'top', { plug: k, face: 'left' }); }
    for (const b of opt.headers || []) add('Header', 'header', [b.x1, b.y1, b.x2, b.y2], b.male ? 11 : 8.5, 'top');
    return { name: def.title || def.name, id: def.id, w: g.w, h: g.h, t: 1.6, outline: g.outline || M.rectLoop(g.w, g.h).pts.map(([x, y]) => [x + g.w / 2, y + g.h / 2]),
      holes: (g.holes || []).map(([x, y, d]) => ({ x, y, d })), parts, below: 2.5, source: g.source || 'maker design file', color: def.mask || '#0b6f8a', assumed: [] };
  }
  // boards the app draws only roughly, from the makers' published drawings
  function extraBoards() {
    const out = {};
    out.pico = { name: 'Raspberry Pi Pico', id: 'pico', w: 51, h: 21, t: 1, outline: [[0, 0], [51, 0], [51, 21], [0, 21]], holes: [[2, 4.8], [49, 4.8], [2, 16.2], [49, 16.2]].map(([x, y]) => ({ x, y, d: 2.1 })), below: 2.5, color: '#0c6b3c',
      assumed: ['How far the USB socket sticks out (1.3 mm)', 'Header pins, if you soldered them on'], source: 'Raspberry Pi Pico datasheet',
      parts: [{ name: 'USB', kind: 'usb-micro', box: [-1.3, 6.5, 4.6, 14.5], h: 2.7, side: 'top', plug: 'usb-micro' }, { name: 'Processor', kind: 'ic', box: [22, 7, 29, 14], h: 0.9, side: 'top' }] };
    // Espressif's V4 drawing (esp32_devkitc_v4_dimensions.dxf). The module hangs 6.04 mm past the end of the board,
    // so the case is as long as board and antenna together. There are no screw holes.
    out.esp32devkitc = { name: 'ESP32-DevKitC V4 (38 pins)', id: 'esp32devkitc', w: 54.3, h: 27.94, t: 1.6, overhang: 6.04, pinsDown: true, wLabel: 'Board length with antenna', below: 8.5, color: '#1b1f24', holes: [],
      outline: M.rectLoop(48.26, 27.94, 1).pts.map(([x, y, b]) => (b ? [x + 24.13, y + 13.97, b] : [x + 24.13, y + 13.97])),
      assumed: ['This fits Espressif\'s own 38-pin board; other ESP32 boards differ', 'Board thickness (1.6 mm)', 'Pins pointing down, 8.5 mm long', 'USB socket height (2.7 mm)'], source: 'Espressif ESP32-DevKitC V4 drawing',
      parts: [{ name: 'USB', kind: 'usb-micro', box: [-0.95, 9.95, 4.6, 18.05], h: 2.7, side: 'top', plug: 'usb-micro', face: 'left' }, { name: 'ESP32 module', kind: 'ic', box: [28.8, 4.94, 54.3, 22.94], h: 3.1, side: 'top' },
        ...[1.295, 26.695].map((y, i) => ({ name: 'Pins ' + (i + 1), kind: 'header', box: [0.29, r2(y - 1), 48.01, r2(y + 1)], h: 8.5, side: 'bottom' }))] };
    const con = (name, kind, x1, y1, x2, y2, h, plug) => ({ name, kind, box: [x1, y1, x2, y2], h, side: 'top', plug: plug || kind });
    out.pi4 = { name: 'Raspberry Pi 4 Model B', id: 'pi4', w: 85, h: 56, t: 1.6, r: 3, outline: null, color: '#0c6b3c', below: 3,
      holes: [[3.5, 3.5], [61.5, 3.5], [3.5, 52.5], [61.5, 52.5]].map(([x, y]) => ({ x, y, d: 2.7 })), source: 'Raspberry Pi 4 mechanical drawing', assumed: ['How far the USB and network sockets stick out (2 to 3 mm)', 'The microSD card slot opening'],
      parts: [con('USB-C power', 'usb-c', 6.7, -1.3, 15.7, 6.2, 3.2), con('HDMI 0', 'hdmi', 22.5, -1.5, 29.5, 6.1, 3, 'hdmi'), con('HDMI 1', 'hdmi', 36, -1.5, 43, 6.1, 3, 'hdmi'), con('Audio', 'audio', 50.5, -2.5, 57.5, 12, 6, 'audio'),
        con('Network', 'rj45', 66, 37.75, 87.9, 53.75, 13.5, 'port'), con('USB', 'usb-a', 70, 20.3, 87.5, 33.7, 16, 'port'), con('USB', 'usb-a', 70, 2.3, 87.5, 15.7, 16, 'port'), { name: 'GPIO header', kind: 'header', box: [7.1, 50, 57.9, 55], h: 8.5, side: 'top' }, { name: 'Processor', kind: 'ic', box: [22, 25, 37, 40], h: 2.4, side: 'top' },
        { name: 'microSD card', kind: 'sd', box: [-2.5, 21.5, 12, 34.5], h: 1.5, side: 'bottom', plug: 'sd' }] };
    out.pi4.outline = M.rectLoop(85, 56, 3).pts.map(([x, y, b]) => (b ? [x + 42.5, y + 28, b] : [x + 42.5, y + 28]));
    Object.assign(PLUGS, { hdmi: [11.5, 7], audio: [9, 9], sd: [14, 4] });
    return out;
  }
  // body heights for parts on the user's own PCB: package standards where there is one
  function pcbHeight(c, fp) {
    const s = `${c.fp || ''} ${(fp && fp.name) || ''} ${c.name || ''} ${c.value || ''} ${c.type || ''}`;
    const rules = [[/USB.*(TYPE|_)?-?C\b|TYPE-?C/i, 3.2, 'usb-c'], [/USB.*MICRO|MICRO.*USB/i, 2.7, 'usb-micro'], [/USB.*MINI/i, 3.9, 'usb-mini'], [/USB_?B\b/i, 10.9, 'usb-b'], [/USB_?A\b/i, 7, 'port'], [/BARREL|DC-?JACK|POWER_?JACK/i, 11, 'jack'],
      [/HDMI/i, 6, 'port'], [/RJ-?45/i, 13.5, 'port'], [/TERMINAL|SCREW_?TERM/i, 10, 'port'], [/JST[-_ ]?(XH|EH)/i, 7, 'port'], [/JST[-_ ]?PH/i, 6, 'port'], [/JST[-_ ]?SH/i, 4.25, 'port'],
      [/DIP-?\d+|\bDIP/i, 5.1], [/^Nano|Arduino_Nano/i, 14], [/^Pico/i, 13], [/^H\d+\b|PinHeader/i, 11.5], [/PinSocket/i, 8.5], [/TO-?220/i, 19.5], [/TO-?92/i, 8], [/SOT-?223/i, 1.8], [/SOT|SOD/i, 1.3], [/SOIC|SOP|SSOP/i, 1.75], [/QFP/i, 1.6], [/QFN|DFN/i, 1], [/0402|0603|0805|1206|1210|2512/, 1.8],
      [/R_Axial/i, 2.6], [/D_DO-?41/i, 2.8], [/LED_5mm|LED_D5/i, 9], [/LED_3mm|LED_D3/i, 6], [/C_Disc/i, 7], [/CP_Radial/i, 12.5], [/SW_6mm|SW_PUSH/i, 5], [/WROOM|ESP32/i, 3.3]];
    for (const [re, h, plug] of rules) if (re.test(s)) return { h, plug, known: true };
    return { h: 5, known: false };
  }
  function fromPcb(layout, net, pcb, name) {
    const b = layout && layout.board;
    if (!b || !(b.w > 0) || !(b.h > 0)) return null;
    const flip = (y) => b.h - y, pts = Shape.outlinePoints(b).map(([x, y]) => [x, flip(y)]).reverse(), assumed = [], parts = [];
    for (const c of (net && net.comps) || []) {
      const pl = layout.place && layout.place[c.ref], fp = pcb.footprint(c.fp);
      if (!pl || !fp) continue;
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      const grow = (x, y, a, d) => { x1 = Math.min(x1, x - a); x2 = Math.max(x2, x + a); y1 = Math.min(y1, y - d); y2 = Math.max(y2, y + d); };
      for (const p of pcb.padsWorld(c, pl)) grow(p.x, p.y, p.w / 2, p.h / 2);
      for (const s of fp.silk || []) { if (s.l) { grow(...pcb.xform(pl, s.l[0], s.l[1]), 0, 0); grow(...pcb.xform(pl, s.l[2], s.l[3]), 0, 0); } if (s.c) grow(...pcb.xform(pl, s.c[0], s.c[1]), s.c[2], s.c[2]); }
      if (!Number.isFinite(x1)) continue;
      const H = Number(c.heightMm) > 0 ? { h: Number(c.heightMm), known: true, plug: pcbHeight(c, fp).plug } : pcbHeight(c, fp);
      if (!H.known) assumed.push(`Height of ${c.ref} (${H.h} mm)`);
      parts.push({ name: c.ref, kind: H.plug || c.type || 'part', type: c.type, uid: c.uid, box: [x1, flip(y2), x2, flip(y1)].map(r2), h: H.h, side: pl.side === 'B' ? 'bottom' : 'top', plug: H.plug });
    }
    return { name: name || 'My PCB', id: 'pcb', w: b.w, h: b.h, t: Number(layout.thickness || b.t) || 1.6, outline: pts, round: b.shape === 'circle', holes: (layout.holes || []).map((h) => ({ x: r2(h.x), y: r2(flip(h.y)), d: h.d || 3.2 })), parts, below: 3, source: 'your PCB layout', color: '#0c6b3c', assumed };
  }
  function custom(o) {
    const n = (k, d) => (Number(o[k]) > 0 ? Number(o[k]) : d), w = n('w', 50), h = n('h', 30), e = n('inset', 3), d = n('hole', 0);
    return { name: o.name || 'My board', id: 'custom', w, h, t: n('t', 1.6), outline: [[0, 0], [w, 0], [w, h], [0, h]], holes: d ? [[e, e], [w - e, e], [w - e, h - e], [e, h - e]].map(([x, y]) => ({ x, y, d })) : [], parts: [{ name: 'Tallest part', kind: 'part', box: [w * 0.2, h * 0.2, w * 0.8, h * 0.8], h: n('tall', 12), side: 'top' }], below: 3, source: 'sizes you typed', color: '#0c6b3c', assumed: [] };
  }
  // what a case must track: if this changes, the case no longer matches the board
  const fingerprint = (s) => JSON.stringify([s.w, s.h, s.t, s.outline, s.holes, s.parts.map((p) => [p.name, p.box, p.h, p.side])]);

  // which side of the board a socket opens to
  function openings(s) {
    const out = [];
    for (const p of s.parts) {
      if (!p.plug) continue;
      const [x1, y1, x2, y2] = p.box, d = { left: x1, right: s.w - x2, front: y1, back: s.h - y2 };
      const side = p.face || Object.keys(d).sort((a, b) => d[a] - d[b])[0];      // the maker's boards all face left
      if (d[side] > 5) continue;
      out.push({ part: p, side, out: -d[side], mid: side === 'left' || side === 'right' ? (y1 + y2) / 2 : (x1 + x2) / 2, w: side === 'left' || side === 'right' ? y2 - y1 : x2 - x1 });
    }
    return out;
  }
  const screwFor = (d) => (d >= 5.3 ? 'M5' : d >= 4.2 ? 'M4' : d >= 2.95 ? 'M3' : d >= 2.4 ? 'M2.5' : 'M2');

  // A case that splits level with the top of the board: the board drops into the
  // base, and every socket's opening is a notch, so nothing has to be threaded in.
  // Steps use named sizes, so the case can still be changed afterwards.
  function caseFor(s, o) {
    const opt = Object.assign({ lid: 'snap', vents: true, label: false, mount: 'none', material: 'pla' }, o || {});
    const top = s.parts.filter((p) => p.side !== 'bottom'), tallest = top.reduce((m, p) => Math.max(m, p.h), 0), under = s.parts.filter((p) => p.side === 'bottom').reduce((m, p) => Math.max(m, p.h), 0);
    const P = (value, label, min, max, step) => ({ value, label, min, max, step });
    const wallNow = opt.lid === 'snap' ? 2.8 : 2.4;      // the snap groove needs a bit more behind it
    const params = {
      board_w: P(r2(s.w), s.wLabel || 'Board length'), board_h: P(r2(s.h), 'Board width'), board_t: P(s.t, 'Board thickness'),
      clearance: P(opt.lid === 'slide' ? 1 : 1, 'Gap round the board', 0.3, 10, 0.1), wall: P(wallNow, 'Wall thickness', 1.6, 6, 0.2), floor_t: P(2, 'Floor thickness', 1, 6, 0.2), lid_t: P(2, 'Lid thickness', 1, 6, 0.2),
      standoff: P(Math.max(4, Math.ceil(Math.max(s.below || 0, under) + 1)), 'Height under the board', 2, 30, 0.5), headroom: P(Math.max(6, Math.ceil(tallest + 2)), 'Space above the board', 3, 120, 0.5),
      corner: P(4, 'Corner radius', 0.5, 20, 0.5), fit: P(opt.lid === 'friction' ? 0.12 : 0.2, 'Fit gap per side', 0.05, 0.6, 0.01), lap: P(3, 'Lid overlap', 2, 8, 0.5)
    };
    const cx = 'board_w/2', cy = 'board_h/2', W = 'board_w+2*(clearance+wall)', H = 'board_h+2*(clearance+wall)', split = 'floor_t+standoff+board_t';
    // a sliding lid runs inside the walls, so they rise past it and the space above the board stays whole
    const full = opt.lid === 'slide' ? `${split}+headroom+lid_t+1.6` : `${split}+headroom`, round = s.round, dia = 'board_w+2*clearance';
    const slab = (id, name, grow, h, at, mode, less) => (round
      ? { id, name, op: 'cylinder', d: `${dia}+${grow}`, h, at: [cx, cy, at], mode }
      : { id, name, op: 'box', size: [`board_w+2*clearance+${grow}`, `board_h+2*clearance+${grow}`, h], round: `max(corner-${less}, 0.3)`, at: [cx, cy, at], mode });
    const base = [], lid = [];
    const slide = opt.lid === 'slide', baseTop = slide ? full : split;
    base.push(slab('body', 'Outside', '2*wall', baseTop, 0, 'add', '0'));
    if (!slide) base.push(slab('tongue', 'Lip for the lid', 'wall-fit', `lap`, split, 'add', 'wall/2'));
    base.push(slab('room', 'Room inside', '0', `${full}`, 'floor_t', 'cut', 'wall'));
    // standoffs from the board's own holes, narrower where a part sits close underneath
    const holes = s.holes.filter((h) => h.d >= 1.8);
    const groups = {};
    for (const h of holes) (groups[screwFor(h.d)] = groups[screwFor(h.d)] || []).push(h);
    holes.forEach((h, i) => {
      const q = M.SCREWS[screwFor(h.d)];
      base.push({ id: 'post' + (i + 1), name: `Post ${i + 1}`, op: 'cylinder', d: r2(Math.max(q.d + 3, h.d + 2.2)), h: 'standoff+0.2', at: [h.x, h.y, 'floor_t-0.2'] });
      base.push({ id: 'screw' + (i + 1), name: `${screwFor(h.d)} hole ${i + 1}`, op: 'hole', screw: screwFor(h.d), kind: opt.inserts && screwFor(h.d) !== 'M2' ? 'insert' : 'tap', depth: 'standoff+floor_t-0.8', at: [h.x, h.y, 'floor_t+standoff'] });
    });
    if (!holes.length && s.pinsDown) {
      // pins along both long edges: hold the board by its ends, between the pin rows and clear of the socket
      const end = `board_w-${s.overhang || 0}`;
      for (const [n, y] of [['1', 6], ['2', 'board_h-6']]) base.push({ id: 'ledge' + n, name: 'Ledge ' + n, op: 'box', size: ['clearance+1.2', 4, 'standoff+0.2'], at: ['0.4-clearance/2', y, 'floor_t-0.2'] });
      base.push({ id: 'ledge3', name: 'End ledge', op: 'box', size: [2.8, 'board_h-8', 'standoff+0.2'], at: [`${end}+0.4`, cy, 'floor_t-0.2'] });
      if (s.overhang) base.push({ id: 'stop', name: 'End stop', op: 'box', size: [1.5, 'board_h-8', 'standoff+board_t'], at: [`${end}+1.05`, cy, 'floor_t-0.2'] });
    } else if (!holes.length) {
      // no screw holes: rails under the long edges and nothing to screw
      for (const [n, y] of [['1', 0.75], ['2', null]]) base.push({ id: 'rail' + n, name: 'Rail ' + n, op: 'box', size: ['board_w*0.7', '1.5+clearance', 'standoff+0.2'], at: [cx, y == null ? 'board_h-0.75+clearance/2' : '0.75-clearance/2', 'floor_t-0.2'] });
    }
    if (!slide) {
      lid.push(slab('body', 'Outside', '2*wall', 'headroom+lid_t', split, 'add', '0'));
      lid.push(slab('room', 'Room inside', '0', 'headroom+1', `${split}-1`, 'cut', 'wall'));
      lid.push(slab('recess', 'Room for the lip', 'wall+fit', 'lap+0.3+1', `${split}-1`, 'cut', 'wall/2'));
    } else {
      // grooves a flat lid slides along, open at the right-hand end
      const gz = `${full}-lid_t-1.6`;
      base.push({ id: 'groove', name: 'Groove for the lid', op: 'box', size: ['board_w+2*clearance+wall*1.5+8', 'board_h+2*clearance+wall', 'lid_t+fit*2'], round: 'max(corner-wall/2, 0.3)', at: [`${cx}+wall/4+4`, cy, gz], mode: 'cut' });
      base.push({ id: 'mouth', name: 'Lid entrance', op: 'box', size: ['wall+4', 'board_h+2*clearance', 'lid_t+4'], at: ['board_w+clearance+wall/2+1', cy, gz], mode: 'cut' });
      lid.push({ id: 'plate', name: 'Lid plate', op: 'box', size: ['board_w+2*clearance+wall*1.5-fit', 'board_h+2*clearance+wall-2*fit', 'lid_t'], round: 'max(corner-wall/2, 0.3)', at: [`${cx}+wall/4`, cy, `${gz}+fit`] });
      lid.push({ id: 'grip', name: 'Finger grip', op: 'box', size: [2, 'board_h*0.4', 1], at: ['board_w+clearance-3', cy, `${gz}+fit+lid_t-0.2`] });
    }
    // snap ridges on the lip, and the groove they click into
    if (opt.lid === 'snap' && !round) {
      const z = `${split}+lap*0.55`;
      const ridge = (extra, len, mode, id, name) => ['front', 'back'].map((side, i) => ({ id: id + (i + 1), name: `${name} ${i + 1}`, op: 'extrude', dir: 'x', h: len, mode, at: [`board_w/2-(${len})/2`, side === 'front' ? `-clearance-wall/2+fit/2` : `board_h+clearance+wall/2-fit/2`, z], sketch: { shape: 'circle', d: `0.9+${extra}` } }));
      base.push(...ridge('0', 'board_w*0.45', 'add', 'snap', 'Snap ridge'));
      lid.push(...ridge('0.1', 'board_w*0.45+1', 'cut', 'click', 'Snap groove'));
    }
    if (opt.lid === 'screw') {
      const q = M.SCREWS.M3, off = r2(q.d / 2 + 1.6), pts = [['-clearance-wall-' + off, 0.2], ['board_w+clearance+wall+' + off, 0.2], ['-clearance-wall-' + off, 0.8], ['board_w+clearance+wall+' + off, 0.8]];
      pts.forEach(([x, k], i) => {
        // keep the ears clear of the sockets
        const y = earSpot(s, i % 2 ? 'right' : 'left', k);
        const web = { op: 'box', size: [off, 7, 1] };
        base.push({ id: 'ear' + (i + 1), name: 'Screw ear ' + (i + 1), op: 'cylinder', d: 7, h: split, at: [x, y, 0] }, Object.assign({}, web, { id: 'web' + (i + 1), name: 'Ear web ' + (i + 1), size: [off + 0.6, 7, split], at: [i % 2 ? `${x}-${off / 2}` : `${x}+${off / 2}`, y, 0] }));
        base.push({ id: 'lidscrew' + (i + 1), name: 'Lid screw ' + (i + 1), op: 'hole', screw: 'M3', kind: 'csk', dir: 'z', at: [x, y, 0] });
        lid.push({ id: 'ear' + (i + 1), name: 'Screw ear ' + (i + 1), op: 'cylinder', d: 7, h: 9, at: [x, y, split] }, { id: 'web' + (i + 1), name: 'Ear web ' + (i + 1), op: 'box', size: [off + 0.6, 7, 9], at: [i % 2 ? `${x}-${off / 2}` : `${x}+${off / 2}`, y, split] });
        lid.push({ id: 'lidscrew' + (i + 1), name: 'Lid screw ' + (i + 1), op: 'hole', screw: 'M3', kind: 'tap', dir: 'z', depth: 7.5, at: [x, y, split] });
      });
    }
    // one notch per socket, through whatever wall is in the way
    openings(s).forEach((q, i) => {
      const p = q.part, plug = PLUGS[p.plug], reaches = q.out >= 1 + wallNow - 0.6, below = p.side === 'bottom';
      const w = r2(reaches || !plug ? q.w + 1 : Math.max(q.w + 1, plug[0] + 1)), hgt = r2(reaches || !plug ? p.h + 0.8 : Math.max(p.h + 0.8, p.h / 2 + plug[1] / 2 + 0.5)), sink = r2(reaches || !plug ? 0.4 : Math.max(0.4, plug[1] / 2 - p.h / 2 + 0.5));
      const dir = { left: '-x', right: 'x', front: '-y', back: 'y' }[q.side];
      const deep = 'clearance+wall+3', at = { left: [1.5, r2(q.mid)], right: ['board_w-1.5', r2(q.mid)], front: [r2(q.mid), 1.5], back: [r2(q.mid), 'board_h-1.5'] }[q.side];
      const notch = (z, h2, tail) => ({ id: 'open' + (i + 1) + tail, name: `${p.name} opening`, op: 'extrude', dir, h: `${deep}+1`, mode: 'cut', at: [...at, z], sketch: { shape: 'rect', w, h: h2, at: [0, `(${h2})/2`] } });
      if (below) base.push(notch(`floor_t+standoff-${r2(p.h + 0.6)}`, r2(p.h + 0.8), ''));
      else {
        // the base is open to its rim here, so the socket can come down past it
        base.push(notch(`${split}-${sink}`, slide ? `headroom+lid_t+${r2(sink + 3)}` : `lap+${r2(sink + 1)}`, ''));
        if (!slide) lid.push(notch(`${split}-1`, r2(hgt + 1), ''));
      }
    });
    const lidTop = slide ? `${full}-lid_t-1.6+fit+lid_t` : `${full}+lid_t`;
    if (opt.vents && s.w > 25 && s.h > 18) lid.push({ id: 'vents', name: 'Vents', op: 'vents', mode: 'cut', style: opt.ventStyle || 'slots', slot: opt.ventStyle === 'hex' ? 5 : 2, gap: 2.4, size: ['board_w*0.5', opt.label ? 'board_h*0.35' : 'board_h*0.45'], depth: 'lid_t+4', at: [cx, opt.label ? 'board_h*0.68' : cy, `${lidTop}-lid_t-2`] });
    if (opt.label) lid.push({ id: 'label', name: 'Label', op: 'text', text: String(opt.label).slice(0, 20), size: r2(Math.min(7, (s.w * 0.8) / (String(opt.label).slice(0, 20).length * 0.92))), depth: 0.8, mode: 'cut', at: [cx, 'board_h*0.24', `${lidTop}-0.6`] });
    // mounting
    if (opt.mount === 'tabs') for (const [n, x] of [['1', '-clearance-wall-6'], ['2', 'board_w+clearance+wall+6']]) {
      base.push({ id: 'tab' + n, name: 'Wall tab ' + n, op: 'box', size: [14, 16, 3], round: 3, at: [x, cy, 0] }, { id: 'tabhole' + n, name: 'Tab hole ' + n, op: 'hole', screw: 'M4', kind: 'clear', at: [n === '1' ? `${x}-1` : `${x}+1`, cy, 3] });
    }
    if (opt.mount === 'feet') base.push({ id: 'feet', name: 'Stand feet', op: 'cone', d1: 8, d2: 10, h: 3.01, at: ['8', '8', -3], repeat: { n: [2, 2], step: ['board_w-16', 'board_h-16'] } });
    const cased = [{ id: 'base', name: 'Case base', material: opt.material, color: '#2f8fb5', steps: base }, { id: 'lid', name: slide ? 'Sliding lid' : 'Case lid', material: opt.material, color: '#d8dde2', steps: lid }];
    if (opt.mount === 'din') cased.push(dinClip(cx, cy));
    return { summary: `${{ snap: 'Snap-fit', friction: 'Push-fit', screw: 'Screw-down', slide: 'Sliding-lid' }[opt.lid]} case for ${s.name}`, params, parts: cased, board: { id: s.id, at: [0, 0, 'floor_t+standoff'], print: fingerprint(s), options: opt } };
  }
  function earSpot(s, side, k) {
    const busy = openings(s).filter((q) => q.side === side).map((q) => [q.mid - q.w / 2 - 6, q.mid + q.w / 2 + 6]);
    const want = k * s.h, free = [];
    for (let y = 3; y <= s.h - 3; y += 0.5) if (!busy.some(([a, b]) => y > a && y < b) && (k < 0.5 ? y <= s.h * 0.55 : y >= s.h * 0.45)) free.push(y);
    return r2(free.sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0] || (k < 0.5 ? 3 : s.h - 3));
  }
  // 35 mm top-hat rail: one fixed hook, one springy one
  function dinClip(cx, cy) {
    return { id: 'din-clip', name: 'DIN rail clip', material: 'petg', color: '#8f98a3', steps: [
      { id: 'clip', name: 'Clip', op: 'extrude', dir: 'x', h: 12, at: [`${cx}-6`, cy, -11], sketch: { shape: 'outline', pts: [[-24, 11], [-24, 1], [-22, -1], [-15.2, -1], [-15.2, 1.2], [-18.2, 2.2], [-18.2, 4.4], [18.4, 4.4], [18.4, 3], [16, 1.6], [16, -1], [20.5, -1], [21.4, 1], [21.4, 6.6], [26, 6.6], [26, 8.6], [-8, 8.6], [-8, 11]] } }] };
  }

  // ---- things to add where you click ------------------------------------------------------
  // each returns steps placed at a point, facing out along dir. Sizes are the
  // usual ones for that part; the app says so and every number can be changed.
  const OUT = { x: [1, 0, 0], '-x': [-1, 0, 0], y: [0, 1, 0], '-y': [0, -1, 0], z: [0, 0, 1], '-z': [0, 0, -1] };
  const BACK = { x: '-x', '-x': 'x', y: '-y', '-y': 'y', z: '-z', '-z': 'z' };
  const along = (at, dir, d) => at.map((n, i) => r2(n + OUT[dir][i] * d));
  // offsets on the face: u to the side, v up, matching how dir turns a shape
  const U = { z: [[1, 0, 0], [0, 1, 0]], '-z': [[1, 0, 0], [0, -1, 0]], x: [[0, 1, 0], [0, 0, 1]], '-x': [[0, -1, 0], [0, 0, 1]], y: [[-1, 0, 0], [0, 0, 1]], '-y': [[1, 0, 0], [0, 0, 1]] };
  const shift = (at, dir, u, v) => at.map((n, i) => r2(n + U[dir][0][i] * u + U[dir][1][i] * v));
  const through = (at, dir, depth, sketch, name) => ({ name, op: 'extrude', mode: 'cut', dir: BACK[dir], h: depth + 1, at: along(at, dir, 1), sketch: mirrorSketch(sketch, dir) });
  const mirrorSketch = (sk, dir) => (dir === 'z' || dir === '-z' ? Object.assign({}, sk, sk.at ? { at: [sk.at[0], -sk.at[1]] } : {}) : Object.assign({}, sk, sk.at ? { at: [-sk.at[0], sk.at[1]] } : {}));
  const FEATURES = {
    'hole-m3': { group: 'Holes', icon: '◎', name: 'M3 screw hole', make: (at, dir) => [{ op: 'hole', screw: 'M3', at, dir: BACK[dir] }] },
    'insert-m3': { group: 'Holes', icon: '◉', name: 'M3 insert hole', make: (at, dir) => [{ op: 'hole', screw: 'M3', kind: 'insert', at, dir: BACK[dir] }] },
    'csk-m3': { group: 'Holes', icon: '⌵', name: 'M3 countersunk hole', make: (at, dir) => [{ op: 'hole', screw: 'M3', kind: 'csk', at, dir: BACK[dir] }] },
    'mount4': { group: 'Holes', icon: '⁘', name: 'Four mounting holes', make: (at, dir) => [[-10, -10], [10, -10], [10, 10], [-10, 10]].map(([u, v]) => ({ op: 'hole', screw: 'M3', at: shift(at, dir, u, v), dir: BACK[dir] })) },
    'post-m3': { group: 'Holes', icon: '▯', name: 'M3 screw post', make: (at, dir) => [{ name: 'Post', op: 'cylinder', d: 7, h: 8.2, at: along(at, dir, -0.2), dir }, { op: 'hole', screw: 'M3', kind: 'tap', depth: 7, at: along(at, dir, 8), dir: BACK[dir] }] },
    'led5': { group: 'Openings', icon: '💡', name: '5 mm LED', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 5.2 }, '5 mm LED')] },
    'led3': { group: 'Openings', icon: '💡', name: '3 mm LED', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 3.2 }, '3 mm LED')] },
    'oled': { group: 'Openings', icon: '🖥', name: '0.96" OLED window', note: 'Modules differ by a millimetre or two', make: (at, dir) => [through(at, dir, 6, { shape: 'rect', w: 25, h: 14, r: 0.5 }, 'OLED window')] },
    'lcd1602': { group: 'Openings', icon: '🖥', name: '16×2 LCD window', make: (at, dir) => [through(at, dir, 6, { shape: 'rect', w: 71.6, h: 24.6 }, 'LCD window'), ...[[-37.5, -15.5], [37.5, -15.5], [37.5, 15.5], [-37.5, 15.5]].map(([u, v]) => ({ op: 'hole', screw: 'M3', at: shift(at, dir, u, v), dir: BACK[dir] }))] },
    'button12': { group: 'Openings', icon: '⏺', name: '12 mm panel button', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 12.2 }, '12 mm button')] },
    'button16': { group: 'Openings', icon: '⏺', name: '16 mm panel button', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 16.2 }, '16 mm button')] },
    'toggle': { group: 'Openings', icon: '🔀', name: '6 mm toggle switch', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 6.4 }, 'Toggle switch')] },
    'knob': { group: 'Openings', icon: '🎛', name: 'Knob (potentiometer)', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 7.2 }, 'Knob shaft')] },
    'sonar': { group: 'Openings', icon: '📡', name: 'HC-SR04 sonar eyes', make: (at, dir) => [-13, 13].map((u, i) => through(at, dir, 6, { shape: 'circle', d: 16.4, at: [u, 0] }, 'Sonar eye ' + (i + 1))) },
    'pir': { group: 'Openings', icon: '👁', name: 'PIR sensor dome', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 23.4 }, 'PIR dome')] },
    'usbc': { group: 'Openings', icon: '🔌', name: 'USB-C plug', make: (at, dir) => [through(at, dir, 6, { shape: 'slot', l: 13, w: 7 }, 'USB-C opening')] },
    'cable': { group: 'Cables', icon: '〰', name: 'Cable hole', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 6 }, 'Cable hole')] },
    'strain': { group: 'Cables', icon: '🪢', name: 'Cable hole with tie bar', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 6 }, 'Cable hole'), ...[-7, 7].map((u, i) => through(at, dir, 6, { shape: 'slot', l: 5, w: 2.2, turn: 90, at: [u, 0] }, 'Cable tie slot ' + (i + 1)))] },
    'vent-slots': { group: 'Air', icon: '≣', name: 'Vent slots', make: (at, dir) => [{ op: 'vents', style: 'slots', size: [24, 16], slot: 2, gap: 2.4, depth: 7, mode: 'cut', dir: BACK[dir], at: along(at, dir, 1) }] },
    'vent-hex': { group: 'Air', icon: '⬡', name: 'Honeycomb grille', make: (at, dir) => [{ op: 'vents', style: 'hex', size: [28, 24], slot: 5, gap: 1.6, depth: 7, mode: 'cut', dir: BACK[dir], at: along(at, dir, 1) }] },
    'fan40': { group: 'Air', icon: '🌀', name: '40 mm fan', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 37 }, 'Fan opening'), ...[[-16, -16], [16, -16], [16, 16], [-16, 16]].map(([u, v]) => ({ op: 'hole', screw: 'M3', at: shift(at, dir, u, v), dir: BACK[dir] }))] },
    'tab': { group: 'Mounting', icon: '🔩', name: 'Screw-down tab', make: (at, dir) => [{ name: 'Tab', op: 'box', size: [16, 3, 14.2], round: 1, at: along(at, dir, -0.2), dir }, { op: 'hole', screw: 'M4', at: shift(along(at, dir, 8), dir, 0, 1.5), dir: { x: '-z', '-x': '-z', y: '-z', '-y': '-z', z: '-y', '-z': 'y' }[dir] }] },
    'keyhole': { group: 'Mounting', icon: '🗝', name: 'Keyhole to hang it', make: (at, dir) => [through(at, dir, 6, { shape: 'circle', d: 8 }, 'Keyhole'), through(at, dir, 6, { shape: 'slot', l: 12, w: 4, turn: 90, at: [0, 4] }, 'Keyhole slot')] }
  };

  // ---- ready-made parts ---------------------------------------------------------------------
  const part = (id, name, steps, extra) => Object.assign({ id, name, steps }, extra || {});
  const P = (value, label, min, max, step) => ({ value, label, min, max, step });
  const CELLS = { AA: { d: 14.5, l: 50.5 }, AAA: { d: 10.5, l: 44.5 }, 18650: { d: 18.6, l: 65.2 } };
  const TEMPLATES = {
    bracket: { group: 'Brackets', icon: '📐', name: 'Corner bracket', make: () => ({ summary: 'Corner bracket with a gusset', params: { arm: P(40, 'Arm length', 15, 200, 1), width: P(20, 'Width', 8, 100, 1), thick: P(4, 'Thickness', 2, 15, 0.5) }, parts: [part('bracket', 'Bracket', [
      { id: 'foot', name: 'Foot', op: 'box', size: ['arm', 'width', 'thick'], at: ['arm/2', 0, 0] }, { id: 'upright', name: 'Upright', op: 'box', size: ['thick', 'width', 'arm'], at: ['thick/2', 0, 0] },
      { id: 'gusset', name: 'Gusset', op: 'extrude', dir: '-y', h: 'thick', at: ['thick', 'thick/2', 'thick'], sketch: { shape: 'outline', pts: [['-0.1', '-0.1'], ['arm*0.55', '-0.1'], ['-0.1', 'arm*0.55']] } },
      ...[-1, 1].flatMap((s, i) => [{ id: 'fh' + i, op: 'hole', screw: 'M4', at: ['arm*0.75', `width*0.27*${s}`, 'thick'] }, { id: 'uh' + i, op: 'hole', screw: 'M4', dir: '-x', at: ['thick', `width*0.27*${s}`, 'arm*0.75'] }])])] }) },
    plate: { group: 'Brackets', icon: '▦', name: 'Mounting plate', make: () => ({ summary: 'Plate with a grid of holes', params: { plate_w: P(80, 'Length', 20, 400, 1), plate_h: P(60, 'Width', 20, 400, 1), thick: P(3, 'Thickness', 1.5, 12, 0.5) }, parts: [part('plate', 'Plate', [{ id: 'plate', op: 'box', size: ['plate_w', 'plate_h', 'thick'], round: 5 }, { id: 'holes', op: 'cylinder', name: 'Hole grid', d: 3.4, h: 'thick+2', at: [0, 0, -1], mode: 'cut', repeat: { n: ['floor(plate_w/10)-1', 'floor(plate_h/10)-1'], step: [10, 10], center: true } }])] }) },
    servo9g: { group: 'Brackets', icon: '⚙', name: 'Micro servo bracket (SG90)', note: 'Usual SG90 sizes; clones vary, so check yours', make: () => servo('servo-bracket', 'Micro servo bracket', 23.2, 12.6, 27.8, [0], 'M2') },
    servostd: { group: 'Brackets', icon: '⚙', name: 'Standard servo bracket (MG996R)', note: 'Usual standard-servo sizes; check yours', make: () => servo('servo-bracket', 'Standard servo bracket', 41, 20.4, 49.5, [-5, 5], 'M4') },
    ttmotor: { group: 'Brackets', icon: '⚙', name: 'TT motor bracket', note: 'Usual TT gear motor hole spacing, 17.5 mm', make: () => ({ summary: 'Bracket for a yellow TT gear motor', params: { thick: P(4, 'Thickness', 2, 10, 0.5) }, parts: [part('motor-bracket', 'TT motor bracket', [{ id: 'upright', op: 'box', size: [30, 'thick', 32], at: [0, 0, 0] }, { id: 'foot', op: 'box', size: [30, 24, 'thick'], at: [0, 'thick/2+10', 0] }, ...[-8.75, 8.75].map((z, i) => ({ id: 'm' + i, op: 'hole', screw: 'M3', dir: 'y', at: [8, '-thick/2', 19 + z] })), { id: 'shaft', name: 'Shaft boss', op: 'cylinder', d: 9, h: 'thick+2', dir: 'y', mode: 'cut', at: [-3, '-thick/2-1', 19] }, ...[-9, 9].map((x, i) => ({ id: 'f' + i, op: 'hole', screw: 'M3', at: [x, 14, 'thick'] }))])] }) },
    sonar: { group: 'Brackets', icon: '📡', name: 'HC-SR04 sensor bracket', note: 'Usual HC-SR04 sizes', make: () => ({ summary: 'Angled holder for an HC-SR04', params: { thick: P(3, 'Thickness', 2, 8, 0.5) }, parts: [part('sonar-bracket', 'Sonar bracket', [{ id: 'face', op: 'box', size: [50, 'thick', 26] }, { id: 'foot', op: 'box', size: [50, 20, 'thick'], at: [0, 'thick/2+8', 0] }, ...[-13, 13].map((x, i) => ({ id: 'eye' + i, name: 'Eye', op: 'cylinder', d: 16.4, h: 'thick+2', dir: 'y', mode: 'cut', at: [x, '-thick/2-1', 13.5] })), ...[-18, 18].map((x, i) => ({ id: 'f' + i, op: 'hole', screw: 'M3', at: [x, 11, 'thick'] }))])] }) },
    batAA: { group: 'Batteries', icon: '🔋', name: 'AA holder', make: (o) => cells('AA', (o && o.n) || 2) }, batAAA: { group: 'Batteries', icon: '🔋', name: 'AAA holder', make: (o) => cells('AAA', (o && o.n) || 2) }, bat18650: { group: 'Batteries', icon: '🔋', name: '18650 holder', make: (o) => cells('18650', (o && o.n) || 1) },
    bat9v: { group: 'Batteries', icon: '🔋', name: '9 V holder', make: () => box('battery-9v', '9 V battery holder', 26.5, 48.5, 17.5) }, lipo: { group: 'Batteries', icon: '🔋', name: 'Flat LiPo tray', note: 'Set the size printed on your pack, and leave room: packs swell', make: () => box('lipo-tray', 'LiPo tray', 34, 50, 7, 1) },
    foot: { group: 'Mounting', icon: '🦶', name: 'Stand foot', make: () => ({ summary: 'Screw-on foot', params: {}, parts: [part('foot', 'Foot', [{ op: 'cone', d1: 16, d2: 12, h: 8 }, { op: 'hole', screw: 'M3', kind: 'csk', dir: 'z', at: [0, 0, 0] }], { material: 'tpu' })] }) },
    chassis: { group: 'Robots', icon: '🤖', name: 'Two-wheel robot chassis', make: chassis }, arm: { group: 'Robots', icon: '🦾', name: 'Two-joint arm', make: arm },
    gears: { group: 'Machines', icon: '⚙', name: 'Gear pair', make: () => ({ summary: 'Two gears that mesh', params: { module: P(1, 'Gear module', 0.5, 4, 0.25), teeth_a: P(16, 'Teeth, small gear', 8, 80, 1), teeth_b: P(32, 'Teeth, large gear', 8, 120, 1), thick: P(6, 'Thickness', 2, 30, 0.5), bore: P(5, 'Shaft', 1, 20, 0.1) },
      parts: [part('gear-a', 'Small gear', [{ op: 'gear', teeth: 'teeth_a', module: 'module', h: 'thick', bore: 'bore' }]), part('gear-b', 'Large gear', [{ op: 'gear', teeth: 'teeth_b', module: 'module', h: 'thick', bore: 'bore' }, { op: 'turn', axis: 'z', angle: '180/teeth_b*(1-teeth_b+2*floor(teeth_b/2))' }, { op: 'move', by: ['module*(teeth_a+teeth_b)/2+0.1', 0, 0] }], { color: '#c9b458' })],
      joints: [{ id: 'shaft-a', name: 'Small gear shaft', type: 'wheel', a: 'ground', b: 'gear-a', at: [0, 0, 0], axis: [0, 0, 1], motor: { kind: 'dc' } }, { id: 'shaft-b', name: 'Large gear shaft', type: 'wheel', a: 'ground', b: 'gear-b', at: ['module*(teeth_a+teeth_b)/2+0.1', 0, 0], axis: [0, 0, 1], with: { joint: 'shaft-a', ratio: '-teeth_a/teeth_b' } }] }) },
    pulley: { group: 'Machines', icon: '⭕', name: 'GT2 belt pulley', make: () => ({ summary: 'Pulley for a 6 mm GT2 belt', params: { teeth: P(20, 'Teeth', 12, 120, 1), bore: P(5, 'Shaft', 2, 12, 0.1) }, parts: [part('pulley', 'Belt pulley', [{ op: 'pulley', teeth: 'teeth', h: 7, bore: 'bore' }])] }) },
    // 2 mm pitch: a pulley with n teeth carries the belt on a circle 2n/π across
    beltdrive: { group: 'Machines', icon: '➰', name: 'Belt drive', make: () => ({ summary: 'Two GT2 pulleys and the belt round them', params: { teeth_a: P(20, 'Teeth, first pulley', 12, 120, 1), teeth_b: P(40, 'Teeth, second pulley', 12, 120, 1), shafts: P(70, 'Distance between shafts', 30, 500, 0.5), bore: P(5, 'Shaft', 2, 12, 0.1), belt_len: { value: '2*shafts+teeth_a+teeth_b+(teeth_b-teeth_a)*(teeth_b-teeth_a)/(9.8696*shafts)', label: 'Belt length to buy' } },
      parts: [part('pulley-a', 'First pulley', [{ op: 'pulley', teeth: 'teeth_a', h: 7, bore: 'bore' }]), part('pulley-b', 'Second pulley', [{ op: 'pulley', teeth: 'teeth_b', h: 7, bore: 'bore', at: ['shafts', 0, 0] }], { color: '#c9b458' }),
        part('belt', 'GT2 belt, 6 mm', [{ op: 'extrude', h: 6, at: [0, 0, 1.5], sketch: { shape: 'belt', d1: 'teeth_a*0.63662+1.26', d2: 'teeth_b*0.63662+1.26', c: 'shafts', holes: [{ shape: 'belt', d1: 'teeth_a*0.63662-0.4', d2: 'teeth_b*0.63662-0.4', c: 'shafts' }] } }], { material: 'tpu', color: '#33383f' })],
      joints: [{ id: 'shaft-a', name: 'First pulley shaft', type: 'wheel', a: 'ground', b: 'pulley-a', at: [0, 0, 0], axis: [0, 0, 1], motor: { kind: 'dc' } }, { id: 'shaft-b', name: 'Second pulley shaft', type: 'wheel', a: 'ground', b: 'pulley-b', at: ['shafts', 0, 0], axis: [0, 0, 1], with: { joint: 'shaft-a', ratio: 'teeth_a/teeth_b' } }, { id: 'belt', name: 'Belt', type: 'fixed', a: 'ground', b: 'belt' }] }) },
    fingerbox: { group: 'Laser', icon: '📦', name: 'Finger-joint box', make: fingerBox }, fold: { group: 'Laser', icon: '🗺', name: 'Fold-flat card box', make: foldFlat }
  };
  function servo(id, name, l, w, pitch, rows, screw) {
    return { summary: name, params: { thick: P(3, 'Thickness', 2, 8, 0.5) }, parts: [part(id, name, [
      { id: 'top', name: 'Servo plate', op: 'box', size: [pitch + 12, w + 10, 'thick'], round: 2, at: [0, 0, 30] }, ...[-1, 1].map((s, i) => ({ id: 'leg' + i, name: 'Leg', op: 'box', size: ['thick', w + 10, 30.1], at: [`${s}*(${pitch / 2 + 6}-thick/2)`, 0, 0] })), ...[-1, 1].map((s, i) => ({ id: 'foot' + i, name: 'Foot', op: 'box', size: [14, w + 10, 'thick'], at: [s * (pitch / 2 + 12), 0, 0] })),
      { id: 'opening', name: 'Servo opening', op: 'box', size: [l, w, 'thick+2'], at: [0, 0, 29], mode: 'cut' }, ...[-1, 1].flatMap((s, i) => rows.map((y, k) => ({ id: `s${i}${k}`, op: 'hole', screw, kind: rows.length > 1 ? 'clear' : 'tap', at: [(s * pitch) / 2, y, '30+thick'] }))), ...[-1, 1].map((s, i) => ({ id: 'f' + i, op: 'hole', screw: 'M3', at: [s * (pitch / 2 + 14), 0, 'thick'] }))])] };
  }
  function cells(kind, n) {
    const c = CELLS[kind], p = c.d + 1.6;
    return { summary: `Holder for ${n} × ${kind}`, params: { cells: P(n, 'Batteries', 1, 12, 1), cell_d: P(c.d, 'Battery diameter'), cell_l: P(c.l, 'Battery length') }, parts: [part('battery-holder', `${kind} battery holder`, [
      { id: 'body', op: 'box', size: ['cell_l+9', `cells*${r2(p)}+2.4`, 'cell_d*0.72+2'], round: 2 }, { id: 'cells', name: 'Battery channels', op: 'extrude', dir: 'x', h: 'cell_l+3', mode: 'cut', at: ['-(cell_l+3)/2', 0, '2+cell_d/2'], sketch: { shape: 'circle', d: 'cell_d+0.6' }, repeat: { n: [1, 'cells'], step: [0, r2(p)], center: true } },
      { id: 'mouth', name: 'Open top', op: 'box', size: ['cell_l+3', 'cell_d*0.93', 'cell_d'], at: [0, 0, '2+cell_d*0.55'], mode: 'cut', repeat: { n: [1, 'cells'], step: [0, r2(p)], center: true } },
      { id: 'contacts', name: 'Contact slots', op: 'box', size: [1, 'cell_d*0.7', 'cell_d'], at: ['-cell_l/2-2.4', 0, 2.5], mode: 'cut', repeat: { n: [2, 'cells'], step: ['cell_l+4.8', r2(p)], center: false } }, { id: 'screw', name: 'Screw holes', op: 'hole', screw: 'M3', kind: 'csk', at: ['-cell_l/4', 0, 2.3], repeat: { n: [2], step: ['cell_l/2'] } }].map((s) => (s.id === 'contacts' ? Object.assign(s, { at: ['-cell_l/2-2.4', `-(cells-1)*${r2(p)}/2`, 2.5] }) : s)))] };
  }
  function box(id, name, w, l, h, swell) {
    return { summary: name, params: { cell_w: P(w, 'Battery width', 5, 150, 0.5), cell_l: P(l, 'Battery length', 10, 200, 0.5), cell_h: P(h, 'Battery thickness', 2, 60, 0.5) }, parts: [part(id, name, [{ id: 'body', op: 'box', size: ['cell_w+5', 'cell_l+5', `cell_h*0.8+2+${swell || 0}`], round: 2.5 }, { id: 'room', name: 'Room for the battery', op: 'box', size: ['cell_w+1', 'cell_l+1', 'cell_h*2'], round: 0.8, at: [0, 0, 2], mode: 'cut' }, { id: 'wires', name: 'Wire notch', op: 'box', size: ['cell_w*0.4', 8, 'cell_h*2'], at: [0, 'cell_l/2+3', 3], mode: 'cut' }, { id: 'strap', name: 'Strap slots', op: 'box', size: [2.5, 14, 6], at: ['-cell_w/2+3', 0, -1], mode: 'cut', repeat: { n: [2], step: ['cell_w-6'] } }])] };
  }
  function chassis() {
    const AX = '18-deck_w/2';
    const wheel = (id, name, y) => part(id, name, [{ id: 'tyre', op: 'cylinder', d: 'wheel_d', h: 10, dir: 'y', at: [AX, y, 'wheel_d/2'] }, { id: 'shaft', name: 'Shaft', op: 'box', size: [5.5, 3.8, 14], dir: 'y', mode: 'cut', at: [AX, `${y}-2`, 'wheel_d/2'] }], { material: 'tpu', color: '#33383f' });
    const at = (y) => [AX, y, 'wheel_d/2'];
    return { summary: 'Two-wheel robot with a front skid', params: { deck_w: P(120, 'Deck length', 80, 250, 1), deck_h: P(80, 'Deck width', 60, 200, 1), wheel_d: P(65, 'Wheel diameter', 30, 120, 1), thick: P(3, 'Deck thickness', 2, 8, 0.5) }, parts: [
      part('deck', 'Deck', [{ id: 'deck', op: 'box', size: ['deck_w', 'deck_h', 'thick'], round: 10, at: [0, 0, 'wheel_d/2+12'] }, { id: 'grid', name: 'Hole grid', op: 'cylinder', d: 3.4, h: 'thick+2', at: [8, 0, 'wheel_d/2+11'], mode: 'cut', repeat: { n: [8, 5], step: [10, 10], center: true } },
        ...[-1, 1].map((s, i) => ({ id: 'cheek' + i, name: 'Motor cheek', op: 'box', size: [30, 4, 26.1], at: [AX, `${s}*(deck_h/2-2)`, 'wheel_d/2-14'] })), ...[-1, 1].map((s, i) => ({ id: 'axle' + i, name: 'Shaft hole', op: 'cylinder', d: 9, h: 8, dir: 'y', mode: 'cut', at: [AX, `${s}*(deck_h/2-2)-4`, 'wheel_d/2'] })), { id: 'skid', name: 'Front skid', op: 'cylinder', d: 12, h: 'wheel_d/2+6.1', at: ['deck_w/2-14', 0, 6] }, { id: 'ball', name: 'Skid tip', op: 'sphere', d: 12, at: ['deck_w/2-14', 0, 0.2] }]),
      wheel('wheel-left', 'Left wheel', 'deck_h/2+2'), wheel('wheel-right', 'Right wheel', '-deck_h/2-12')],
      joints: [{ id: 'left', name: 'Left wheel', type: 'wheel', a: 'deck', b: 'wheel-left', at: at('deck_h/2+7'), axis: [0, 1, 0], motor: { kind: 'dc' } }, { id: 'right', name: 'Right wheel', type: 'wheel', a: 'deck', b: 'wheel-right', at: at('-deck_h/2-7'), axis: [0, 1, 0], motor: { kind: 'dc' } }] };
  }
  function arm() {
    return { summary: 'Arm with a shoulder and an elbow', params: { upper: P(80, 'Upper arm', 30, 200, 1), fore: P(70, 'Forearm', 30, 200, 1), thick: P(5, 'Thickness', 3, 12, 0.5) }, parts: [
      part('stand', 'Stand', [{ id: 'foot', op: 'cylinder', d: 80, h: 6 }, { id: 'post', name: 'Post', op: 'box', size: [26, 14, 54], at: [0, 13, 0] }, { id: 'servo', name: 'Servo pocket', op: 'box', size: [12.6, 20, 23.2], at: [0, 13, 30], mode: 'cut' }, { id: 'f', op: 'hole', screw: 'M4', at: [30, 0, 6], repeat: { ring: { n: 4, start: 45 } } }]),
      part('upper-arm', 'Upper arm', [{ id: 'bar', op: 'extrude', dir: 'y', h: 'thick', at: ['upper/2', 0, 44], sketch: { shape: 'slot', l: 'upper+22', w: 22 } }, { id: 'horn', name: 'Servo horn', op: 'cylinder', d: 7.2, h: 'thick+2', dir: 'y', at: [0, -1, 44], mode: 'cut' }, { id: 'pivot', op: 'cylinder', name: 'Elbow pivot', d: 5.2, h: 'thick+2', dir: 'y', at: ['upper', -1, 44], mode: 'cut' }], { color: '#c9b458' }),
      part('forearm', 'Forearm', [{ id: 'bar', op: 'extrude', dir: 'y', h: 'thick', at: ['upper+fore/2', '-thick-0.6', 44], sketch: { shape: 'slot', l: 'fore+18', w: 18 } }, { id: 'pin', name: 'Elbow hole', op: 'cylinder', d: 5.2, h: 'thick+2', dir: 'y', at: ['upper', '-thick-1.6', 44], mode: 'cut' }], { color: '#4bb58a' })],
      joints: [{ id: 'bolted', name: 'Stand bolted down', type: 'fixed', a: 'ground', b: 'stand' }, { id: 'shoulder', name: 'Shoulder', type: 'hinge', a: 'stand', b: 'upper-arm', at: [0, 0, 44], axis: [0, -1, 0], min: -20, max: 160, motor: { kind: 'servo', center: 0 } }, { id: 'elbow', name: 'Elbow', type: 'hinge', a: 'upper-arm', b: 'forearm', at: ['upper', 0, 44], axis: [0, -1, 0], min: -120, max: 120, motor: { kind: 'servo', center: 90 } }] };
  }
  // a box that slots together from flat sheet; edge fingers drawn as outlines
  function fingerBox(o) {
    const L = (o && o.l) || 100, W = (o && o.w) || 70, H = (o && o.h) || 45, t = (o && o.t) || 3, kerf = (o && o.kerf) || 0;
    // walk an edge: `out` decides whether fingers stick out (from 0) or are notched in
    const edge = (len, first) => { const n = Math.max(3, Math.floor(len / 12) | 1), p = len / n, a = []; for (let i = 0; i < n; i++) a.push([i * p, (i + 1) * p, (i % 2 === 0) === first]); return a; };
    const outline = (w, h, sides) => {
      const pts = [], k = kerf / 2;
      const run = (len, spec, map) => {
        if (!spec) { pts.push(map(0, 0)); return; }
        for (const [a, b, on] of edge(len, spec === 'out')) { const d = on ? 0 : t, g = on ? k : -k, x1 = a === 0 ? 0 : a - g, x2 = b >= len - 1e-6 ? len : b + g; pts.push(map(x1, d), map(x2, d)); }
      };
      run(w, sides[0], (a, d) => [a, d]); run(h, sides[1], (a, d) => [w - d, a]); run(w, sides[2], (a, d) => [w - a, h - d]); run(h, sides[3], (a, d) => [d, h - a]);
      // corners where two notches meet collapse to one point
      const q = []; for (const p of pts) if (!q.length || Math.hypot(p[0] - q[q.length - 1][0], p[1] - q[q.length - 1][1]) > 1e-6) q.push(p.map(r2));
      return clean(q, w, h, sides);
    };
    const clean = (q, w, h, sides) => { void w; void h; void sides; return fixCorners(q, t); };
    const mk = (id, name, pts, place) => part(id, name, [{ id: 'sheet', op: 'extrude', h: t, sketch: { shape: 'outline', pts } }], Object.assign({ material: 'plywood', color: '#c79a62' }, place));
    return { summary: `Finger-joint box, ${L} × ${W} × ${H} mm outside, ${t} mm sheet`, params: {}, parts: [
      mk('bottom', 'Bottom', outline(L, W, ['out', 'out', 'out', 'out']), { pos: [0, 0, 0] }),
      mk('front', 'Front', outline(L, H, ['in', 'out', null, 'out']), { pos: [0, t, 0], rot: [90, 0, 0] }), mk('back', 'Back', outline(L, H, ['in', 'out', null, 'out']), { pos: [0, W, 0], rot: [90, 0, 0] }),
      mk('left', 'Left side', outline(W, H, ['in', 'in', null, 'in']), { pos: [0, 0, 0], rot: [90, 0, 90] }), mk('right', 'Right side', outline(W, H, ['in', 'in', null, 'in']), { pos: [L - t, 0, 0], rot: [90, 0, 90] })] };
  }
  function fixCorners(q, t) {
    // two edges notched at the same corner cross over; cut that corner square
    const n = q.length, out = [];
    for (let i = 0; i < n; i++) {
      const a = q[(i + n - 1) % n], b = q[i], c = q[(i + 1) % n], d = q[(i + 2) % n];
      const axis = (p, r) => (Math.abs(p[0] - r[0]) < 1e-6 ? 1 : Math.abs(p[1] - r[1]) < 1e-6 ? 0 : 2);
      if (axis(b, c) === 2 && axis(a, b) !== 2 && axis(c, d) !== 2 && Math.hypot(b[0] - c[0], b[1] - c[1]) < t * 2) {
        const p = axis(a, b) === 0 ? [c[0], b[1]] : [b[0], c[1]];
        out.push(p); i++; continue;
      }
      out.push(b);
    }
    return out.filter((p, i) => { const r = out[(i + 1) % out.length]; return Math.hypot(p[0] - r[0], p[1] - r[1]) > 1e-6; });
  }
  function foldFlat(o) {
    const L = (o && o.l) || 90, W = (o && o.w) || 60, H = (o && o.h) || 30, t = (o && o.t) || 1.5, g = 8;
    const x0 = 0, x1 = H, x2 = H + L, x3 = 2 * H + L, y1 = H, y2 = H + W, y3 = 2 * H + W;
    const pts = [[x1, 0], [x2, 0], [x2, y1], [x3, y1], [x3, y2], [x2, y2], [x2, y3], [x1, y3], [x1, y2], [x0, y2], [x0, y1], [x1, y1]];
    const crease = (name, a, b) => { const dx = b[0] - a[0], len = Math.abs(dx || b[1] - a[1]) - 6; return { name, op: 'extrude', mode: 'cut', h: t, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, t * 0.5], sketch: { shape: 'rect', w: dx ? len : 0.8, h: dx ? 0.8 : len } }; };
    const tab = (x, y, w, h) => ({ name: 'Glue tab', op: 'box', size: [w, h, t], at: [x, y, 0] });
    return { summary: `Card box that folds up to ${L} × ${W} × ${H} mm`, params: {}, parts: [part('net', 'Folding net', [{ id: 'net', op: 'extrude', h: t, sketch: { shape: 'outline', pts } }, tab(x1 - g / 2, H / 2, g + 0.2, H - 4), tab(x2 + g / 2, H / 2, g + 0.2, H - 4), tab(x1 - g / 2, y2 + H / 2, g + 0.2, H - 4), tab(x2 + g / 2, y2 + H / 2, g + 0.2, H - 4), crease('Fold', [x1, y1], [x2, y1]), crease('Fold', [x1, y2], [x2, y2]), crease('Fold', [x1, y1], [x1, y2]), crease('Fold', [x2, y1], [x2, y2])], { material: 'acrylic', color: '#d9d5c7', note: 'Card or thin plastic sheet' })] };
  }
  const api = { fromDef, fromPcb, extraBoards, custom, openings, caseFor, fingerprint, screwFor, pcbHeight, FEATURES, TEMPLATES, CELLS, PLUGS, OUT, U };
  if (node) module.exports = api;
  else root.ElectriCADBoardCase = api;
})(typeof window !== 'undefined' ? window : globalThis);
