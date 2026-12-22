// The 3D view of a design: camera, floor grid, solids, picking, the move
// handles, section and explode. It draws what it is given and reports what
// was clicked; the design itself lives in view.js.
window.ElectriCADScene3D = (() => {
  'use strict';
  const HOME = { theta: -Math.PI / 2 - 0.5, phi: 0.95 };
  const VIEWS = { home: HOME, top: { theta: -Math.PI / 2, phi: 0.0005 }, bottom: { theta: Math.PI / 2, phi: Math.PI - 0.0005 }, front: { theta: -Math.PI / 2, phi: Math.PI / 2 }, back: { theta: Math.PI / 2, phi: Math.PI / 2 },
    left: { theta: Math.PI, phi: Math.PI / 2 }, right: { theta: 0, phi: Math.PI / 2 } };
  const KEYS = { 1: 'front', 2: 'back', 3: 'left', 4: 'right', 5: 'top', 6: 'bottom', h: 'home', Home: 'home' };
  const ACC = 0xff6500, SEL = 0xff8a3a;

  async function create(host, opt) {
    const THREE = await window.ElectriCADBoard3D.loadThree(), o = opt || {};
    const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    const wrap = document.createElement('div');
    wrap.className = 'cad-scene';
    host.appendChild(wrap);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.localClippingEnabled = true;
    const cv = renderer.domElement;
    cv.tabIndex = 0;
    cv.setAttribute('aria-label', '3D design view. Drag to turn, right-drag to move, wheel to zoom, 1 to 6 for straight views, H for home, F to fit.');
    wrap.appendChild(cv);
    const labels = document.createElement('div');
    labels.className = 'cad-labels';
    wrap.appendChild(labels);

    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 1, 0.5, 20000);
    scene.background = new THREE.Color(0x17181a);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x4a4a55, 1.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7); scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5); fill.position.set(80, 60, -120); scene.add(fill);
    const world = new THREE.Group(), floor = new THREE.Group(), overlay = new THREE.Group(), boardGrp = new THREE.Group(), ghostGrp = new THREE.Group();
    scene.add(world, floor, overlay, boardGrp, ghostGrp);

    let dead = false, dirty = true, raf = 0;
    const cur = { theta: HOME.theta, phi: HOME.phi, dist: 260, t: new THREE.Vector3(0, 0, 12) }, goal = { theta: HOME.theta, phi: HOME.phi, dist: 260, t: new THREE.Vector3(0, 0, 12) };
    const redraw = () => { dirty = true; };
    const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

    // ---- floor ------------------------------------------------------------------
    let floorSpan = 0;
    function drawFloor() {
      const span = Math.max(100, Math.min(1000, Math.ceil((cur.dist * 0.75) / 100) * 100));
      if (span === floorSpan) return;
      floorSpan = span;
      floor.traverse((x) => { if (x.geometry) x.geometry.dispose(); });
      floor.clear();
      const fine = span <= 200 ? 1 : span <= 500 ? 5 : 10, bold = fine * 10;
      const lines = (step, skip, color, op) => {
        const p = [];
        for (let i = -span; i <= span; i += step) { if (i === 0 || (skip && i % skip === 0)) continue; p.push(-span, i, 0, span, i, 0, i, -span, 0, i, span, 0); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false })); l.renderOrder = -2; floor.add(l);
      };
      lines(fine, bold, 0x6a6e75, 0.16);
      lines(bold, 0, 0x8d929b, 0.34);
      const ax = new THREE.BufferGeometry(); ax.setAttribute('position', new THREE.Float32BufferAttribute([-span, 0, 0, span, 0, 0, 0, -span, 0, 0, span, 0], 3));
      const al = new THREE.LineSegments(ax, new THREE.LineBasicMaterial({ color: ACC, transparent: true, opacity: 0.85, depthWrite: false })); al.renderOrder = -1; floor.add(al);
      redraw();
    }
    // the dashed box that stands in for a part that does not exist yet
    let hint = null;
    function placeholder(on) {
      if (hint) { overlay.remove(hint); hint.geometry.dispose(); hint = null; }
      if (on) {
        const b = new THREE.BoxGeometry(60, 40, 25), e = new THREE.EdgesGeometry(b);
        b.dispose();
        hint = new THREE.LineSegments(e, new THREE.LineDashedMaterial({ color: 0xa9adb5, dashSize: 3, gapSize: 2.4 }));
        hint.computeLineDistances(); hint.position.z = 12.5; overlay.add(hint);
      }
      redraw();
    }

    // ---- solids ------------------------------------------------------------------
    const items = new Map();       // id → {id, mesh, group, solid, back, lines, faces, edges, box}
    let shade = 'shaded', explode = 0, boardZ = 0, sel = [], hov = null;
    const clip = { on: false, plane: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0), axis: 0, flip: false, at: 0 };
    const planes = () => (clip.on ? [clip.plane] : []);
    function geometry(m) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
      g.setIndex(new THREE.BufferAttribute(m.indices, 1));
      return g;
    }
    function lineGeo(m) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(m.lines, 3)); return g; }
    function drop(it) { it.group.traverse((x) => { if (x.geometry) x.geometry.dispose(); if (x.material) [].concat(x.material).forEach((y) => y.dispose()); }); world.remove(it.group); }
    function setPart(p) {
      const old = items.get(p.id);
      if (old) drop(old);
      const g = geometry(p.mesh), group = new THREE.Group();
      const solid = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.62, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, clippingPlanes: planes() }));
      // seen only where the section opens a part up
      const back = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color).multiplyScalar(0.45), side: THREE.BackSide, clippingPlanes: planes() }));
      const lines = new THREE.LineSegments(lineGeo(p.mesh), new THREE.LineBasicMaterial({ color: 0x0c0e11, transparent: true, opacity: 0.75, clippingPlanes: planes() }));
      solid.userData.id = p.id;
      group.add(solid, back, lines);
      group.matrixAutoUpdate = false;
      world.add(group);
      g.computeBoundingBox();
      items.set(p.id, { id: p.id, mesh: p.mesh, group, solid, back, lines, faces: p.faces || [], edges: p.edges || [], box: g.boundingBox.clone(), color: p.color, visible: p.visible !== false, dim: false, pose: null, drag: null, field: null });
      style(p.id); arrange();
    }
    function removePart(id) { const it = items.get(id); if (it) { drop(it); items.delete(id); redraw(); } }
    function style(id) {
      const it = items.get(id);
      if (!it) return;
      const m = it.solid.material, see = shade === 'xray' || it.dim;
      m.color.set(it.field ? 0xffffff : it.color);
      m.vertexColors = !!it.field;
      m.transparent = see; m.opacity = it.dim ? 0.18 : see ? 0.32 : 1; m.depthWrite = !see;
      it.group.visible = it.visible;
      m.visible = shade !== 'wire';
      it.back.visible = clip.on && shade === 'shaded' && !it.dim;
      it.lines.material.color.set(shade === 'wire' ? it.color : 0x0c0e11);
      it.lines.material.opacity = it.dim ? 0.25 : 0.75;
      m.needsUpdate = true;
      redraw();
    }
    function look(id, k) { const it = items.get(id); if (!it) return; Object.assign(it, k); if (k.color) it.back.material.color.set(k.color).multiplyScalar(0.45); style(id); }
    function setShade(s) { shade = s; for (const id of items.keys()) style(id); }
    const M4 = (p) => new THREE.Matrix4().set(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9], p[10], p[11], 0, 0, 0, 1);
    // where each part is drawn: joint pose, then a drag in progress, then explode
    function arrange() {
      const all = new THREE.Box3();
      for (const it of items.values()) if (it.visible) all.union(it.box);
      const c = all.isEmpty() ? new THREE.Vector3() : all.getCenter(new THREE.Vector3()), n = items.size;
      let i = 0, low = 0;
      for (const it of items.values()) {
        const m = it.pose ? M4(it.pose) : new THREE.Matrix4();
        if (it.drag) m.premultiply(it.drag);
        if (explode && n > 1) {
          const d = it.box.getCenter(new THREE.Vector3()).sub(c), s = all.getSize(new THREE.Vector3());
          // stacked parts come apart upwards, side-by-side parts sideways
          if (Math.abs(d.z) * 1.2 >= Math.hypot(d.x, d.y)) d.set(0, 0, d.z || (i - n / 2) * 0.01); else d.z = 0;
          if (d.lengthSq() < 1e-6) d.set(0, 0, 1);
          m.premultiply(new THREE.Matrix4().makeTranslation(...d.clone().multiplyScalar(explode * (1.2 + (0.5 * s.z) / Math.max(1, d.length()))).toArray()));
          if (it.visible) low = Math.min(low, it.box.min.z + m.elements[14] - all.min.z);
        }
        it.group.matrix.copy(m); it.group.matrixWorldNeedsUpdate = true; i++;
      }
      // the lowest part stays on the floor and the rest, board included, goes up
      for (const it of items.values()) it.group.matrix.elements[14] -= low;
      boardGrp.position.z = boardZ - low;
      paintSel(); if (hov) paint(hovGrp, [hov], 0xffd9a8, 0.28);
      redraw();
    }
    function setPoses(p) { for (const it of items.values()) it.pose = (p && p[it.id]) || null; arrange(); }
    // keep a driving model in view, with the grid under it (the X and Y lines stay put)
    const gone = [0, 0];
    function follow(d) { for (let i = 0; i < 3; i++) goal.t.setComponent(i, goal.t.getComponent(i) + d[i]); gone[0] += d[0]; gone[1] += d[1]; floor.children.forEach((l, i) => { if (i < floor.children.length - 1) l.position.set(Math.round(gone[0] / 100) * 100, Math.round(gone[1] / 100) * 100, 0); }); redraw(); }
    function setExplode(k) { explode = k; arrange(); }
    function setSection(s) {
      Object.assign(clip, s);
      const n = [0, 0, 0]; n[clip.axis] = clip.flip ? 1 : -1;
      clip.plane.normal.set(...n); clip.plane.constant = clip.flip ? -clip.at : clip.at;
      for (const it of items.values()) for (const x of [it.solid, it.back, it.lines]) { x.material.clippingPlanes = planes(); x.material.needsUpdate = true; }
      for (const id of items.keys()) style(id);
    }
    // colour each corner of a part, and bend it, from a solved field
    function setField(id, f) { putField(id, f); paintSel(); }
    function putField(id, f) {
      const it = items.get(id);
      if (!it) return;
      it.field = f || null;
      const g = it.solid.geometry;
      if (!f) { g.setAttribute('position', new THREE.BufferAttribute(it.mesh.positions, 3)); g.deleteAttribute('color'); }
      else {
        g.setAttribute('color', new THREE.BufferAttribute(f.colors, 3));
        const p = Float32Array.from(it.mesh.positions);
        if (f.move && f.scale) for (let i = 0; i < p.length; i++) p[i] += f.move[i] * f.scale;
        g.setAttribute('position', new THREE.BufferAttribute(p, 3));
      }
      it.lines.visible = !(f && f.scale);
      style(id);
    }

    // ---- ghosts, boards, marks -------------------------------------------------------
    const empty = (g) => { g.traverse((x) => { if (x.geometry && !x.userData.keep) x.geometry.dispose(); }); g.clear(); redraw(); };
    function setGhost(list) {
      empty(ghostGrp);
      for (const p of list || []) {
        const m = new THREE.Mesh(geometry(p.mesh), new THREE.MeshStandardMaterial({ color: p.gone ? 0xff5c5c : 0x3fd07a, transparent: true, opacity: p.gone ? 0.25 : 0.55, roughness: 0.6, depthWrite: !p.gone, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
        m.raycast = () => {};
        ghostGrp.add(m, new THREE.LineSegments(lineGeo(p.mesh), new THREE.LineBasicMaterial({ color: p.gone ? 0x7c2b2b : 0x12472a })));
      }
    }
    // leave obj out to move the board that is already there
    function setBoard(obj, at) { if (obj !== undefined) { boardGrp.clear(); if (obj) boardGrp.add(obj); } boardGrp.position.set(...(at || [0, 0, 0])); boardZ = boardGrp.position.z; arrange(); }
    // a plain picture of a board from its sizes, where no detailed one exists
    function boardModel(s) {
      const g = new THREE.Group(), sh = new THREE.Shape(s.outline.map((p) => new THREE.Vector2(p[0], p[1])));
      for (const h of s.holes) { const p = new THREE.Path(); p.absarc(h.x, h.y, h.d / 2, 0, Math.PI * 2, true); sh.holes.push(p); }
      const mk = (geo, color, rough) => { const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: rough == null ? 0.6 : rough })); m.userData.board = true; return m; };
      g.add(mk(new THREE.ExtrudeGeometry(sh, { depth: s.t, bevelEnabled: false }), s.color || 0x0c6b3c, 0.5));
      for (const p of s.parts) {
        const w = Math.max(0.2, p.box[2] - p.box[0]), d = Math.max(0.2, p.box[3] - p.box[1]), h = Math.max(0.2, p.h), m = mk(new THREE.BoxGeometry(w, d, h), p.plug ? 0xb9bec6 : 0x25282d, p.plug ? 0.35 : 0.7);
        m.position.set((p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2, p.side === 'bottom' ? -h / 2 : s.t + h / 2); g.add(m);
      }
      return g;
    }
    const marks = new THREE.Group(); overlay.add(marks);
    let tags = [];
    // things: {line:[a,b], dash}, {dot:a}, {label, at}
    function setMarks(things) {
      empty(marks); labels.replaceChildren(); tags = [];
      for (const t of things || []) {
        const col = t.color || 0xffc34d;
        if (t.line) { const g = new THREE.BufferGeometry().setFromPoints(t.line.map(V)), l = new THREE.Line(g, t.dash ? new THREE.LineDashedMaterial({ color: col, dashSize: 1.5, gapSize: 1, depthTest: false }) : new THREE.LineBasicMaterial({ color: col, depthTest: false })); if (t.dash) l.computeLineDistances(); l.renderOrder = 20; marks.add(l); }
        if (t.dot) { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({ color: col, depthTest: false })); m.position.copy(V(t.dot)); m.userData.dot = t.size || 4; m.renderOrder = 21; marks.add(m); }
        if (t.tris) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(t.tris, 3)); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.75, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, clippingPlanes: planes() })); m.renderOrder = 5; marks.add(m); }
        if (t.label != null) {
          const d = document.createElement(t.onClick ? 'button' : 'div'); d.className = 'cad-tag' + (t.cls ? ' ' + t.cls : ''); d.textContent = t.label; if (t.title) d.title = t.title;
          if (t.onClick) { d.type = 'button'; d.addEventListener('click', t.onClick); }
          labels.appendChild(d); tags.push({ el: d, at: V(t.at) });
        }
      }
      redraw();
    }
    // triangles of some faces, as loose corners, for highlights
    function faceTris(id, faceIds, tris) {
      const it = items.get(id);
      if (!it) return new Float32Array(0);
      const P = it.mesh.positions, I = it.mesh.indices, out = [];
      const add = (k) => { const a = I[k] * 3; out.push(P[a], P[a + 1], P[a + 2]); };
      if (faceIds) for (const r of it.mesh.faceRanges) if (faceIds.includes(r.id)) for (let k = r.start; k < r.start + r.count; k++) add(k);
      if (tris) for (const t of tris) for (let k = 0; k < 3; k++) add(t * 3 + k);
      return new Float32Array(out);
    }
    function edgeLine(id, edgeId) {
      const it = items.get(id), r = it && it.mesh.edgeRanges.find((x) => x.id === edgeId);
      return r ? it.mesh.lines.slice(r.start * 3, (r.start + r.count) * 3) : new Float32Array(0);
    }

    // ---- selection and hover -----------------------------------------------------------
    const selGrp = new THREE.Group(), hovGrp = new THREE.Group(); overlay.add(selGrp, hovGrp);
    function paint(grp, list, color, op) {
      empty(grp);
      for (const s of list) {
        const it = items.get(s.part);
        if (!it || !it.visible) continue;
        const put = (x) => { x.matrixAutoUpdate = false; x.matrix.copy(it.group.matrix); x.raycast = () => {}; grp.add(x); };
        if (s.face != null) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(faceTris(s.part, [s.face]), 3)); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: s.color || color, transparent: true, opacity: op, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, clippingPlanes: planes() })); m.renderOrder = 4; put(m); }
        else if (s.edge != null) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(edgeLine(s.part, s.edge), 3)); const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: s.color || color, depthTest: false })); l.renderOrder = 6; put(l); }
        else { const l = new THREE.LineSegments(it.lines.geometry.clone(), new THREE.LineBasicMaterial({ color: s.color || color, transparent: true, opacity: Math.min(1, op + 0.35), clippingPlanes: planes() })); l.renderOrder = 6; put(l); }
      }
    }
    function paintSel() { paint(selGrp, sel.filter((s) => !(items.get(s.part) || {}).field), SEL, 0.5); }
    function setSelection(list) { sel = list || []; paintSel(); }
    function setHover(h) {
      const k = (x) => (x ? [x.part, x.face, x.edge].join() : '');
      if (k(h) === k(hov)) return;
      hov = h; paint(hovGrp, h ? [h] : [], 0xffd9a8, 0.28);
    }

    // ---- picking ------------------------------------------------------------------------
    const rc = new THREE.Raycaster();
    const ndc = (e) => { const r = cv.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); };
    const toScreen = (p) => { const v = p.clone().project(camera); return { x: ((v.x + 1) / 2) * cv.clientWidth, y: ((1 - v.y) / 2) * cv.clientHeight, z: v.z }; };
    // o.edges: an edge close to the pointer wins over the face under it. o.snap: also find the nearest corner, centre or middle
    function pick(e, how) {
      const q = how || {};
      place(); scene.updateMatrixWorld();
      rc.setFromCamera(ndc(e), camera);
      const list = [...items.values()].filter((it) => it.visible && !it.dim).map((it) => it.solid);
      const hit = rc.intersectObjects(list, false).find((h) => !clip.on || clip.plane.distanceToPoint(h.point) >= -1e-6);
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      let out = null;
      if (hit) {
        const it = items.get(hit.object.userData.id), k = hit.faceIndex * 3, fr = it.mesh.faceRanges.find((f) => k >= f.start && k < f.start + f.count);
        const n = hit.face.normal.clone().transformDirection(it.group.matrixWorld);
        out = { part: it.id, face: fr ? fr.id : null, tri: hit.faceIndex, point: hit.point.toArray(), normal: n.toArray(), distance: hit.distance };
        out.local = hit.point.clone().applyMatrix4(it.group.matrixWorld.clone().invert()).toArray();
      }
      if (!q.edges && !q.snap) return out;
      const lim = out ? out.distance * 1.004 + 0.3 : Infinity;
      let best = null, bd = 8, snap = null, sd = 11;
      for (const it of items.values()) {
        if (!it.visible || it.dim) continue;
        const L = it.mesh.lines, W = it.group.matrixWorld, a = new THREE.Vector3(), b = new THREE.Vector3();
        const open = (p) => (!clip.on || clip.plane.distanceToPoint(p) >= -1e-3) && p.distanceTo(camera.position) <= lim;
        for (const er of it.mesh.edgeRanges) {
          for (let i = er.start; i + 1 < er.start + er.count; i += 2) {
            a.fromArray(L, i * 3).applyMatrix4(W); b.fromArray(L, i * 3 + 3).applyMatrix4(W);
            const A = toScreen(a), B = toScreen(b), dx = B.x - A.x, dy = B.y - A.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((mx - A.x) * dx + (my - A.y) * dy) / l2)) : 0;
            const d = Math.hypot(A.x + dx * t - mx, A.y + dy * t - my);
            if (d < bd) { const p = a.clone().lerp(b, t); if (open(p)) { bd = d; best = { part: it.id, edge: er.id, point: p.toArray() }; } }
          }
        }
        if (q.snap) for (const ed of it.edges) {
          for (const [p, kind] of [[ed.start, 'corner'], [ed.end, 'corner'], [ed.type === 'line' ? ed.mid : null, 'middle'], [ed.center, 'centre']]) {
            if (!p) continue;
            const w = V(p).applyMatrix4(W), s = toScreen(w), d = Math.hypot(s.x - mx, s.y - my) + (kind === 'corner' ? 0 : 2);
            if (d < sd && (kind === 'centre' ? !clip.on || clip.plane.distanceToPoint(w) >= -1e-3 : open(w))) { sd = d; snap = { part: it.id, edge: ed.id, point: w.toArray(), kind, radius: ed.radius }; }
          }
        }
      }
      if (snap) return Object.assign({}, out, { snap, edge: snap.edge, at: snap.point, part: snap.part, face: null });
      if (best) return Object.assign({}, out, { edge: best.edge, part: best.part, at: best.point, point: best.point, face: null, onFace: out ? out.face : null });
      return out;
    }

    // ---- the move handles ----------------------------------------------------------------
    const giz = new THREE.Group(); giz.visible = false; giz.renderOrder = 30; overlay.add(giz);
    const AX = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)], COL = [0xff5a4f, 0x59c96b, 0x4aa3ff];
    let grab = null, gizCb = null;
    AX.forEach((a, i) => {
      const mat = () => new THREE.MeshBasicMaterial({ color: COL[i], depthTest: false, transparent: true, opacity: 0.95 }), q = new THREE.Quaternion().setFromUnitVectors(AX[1], a);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.8, 8), mat()), tip = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.22, 14), mat()), fat = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.95, 8), new THREE.MeshBasicMaterial({ visible: false }));
      bar.position.copy(a).multiplyScalar(0.42); tip.position.copy(a).multiplyScalar(0.92); fat.position.copy(a).multiplyScalar(0.58);
      for (const m of [bar, tip, fat]) { m.quaternion.copy(q); m.userData.g = { kind: 'move', axis: i }; m.renderOrder = 31; giz.add(m); }
      const rq = new THREE.Quaternion().setFromUnitVectors(AX[2], a), ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.013, 8, 56), mat()), rf = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.055, 6, 40), new THREE.MeshBasicMaterial({ visible: false }));
      for (const m of [ring, rf]) { m.quaternion.copy(rq); m.userData.g = { kind: 'turn', axis: i }; m.renderOrder = 30; giz.add(m); }
    });
    // cb(kind, axis, amount, done): amount in mm or degrees, already snapped
    function setGizmo(at, cb, only) { giz.visible = !!at; gizCb = cb; if (at) giz.position.set(...at); giz.children.forEach((m) => { m.visible = !only || m.userData.g.kind + m.userData.g.axis === only; }); redraw(); }
    function grabAt(e) {
      if (!giz.visible) return null;
      scene.updateMatrixWorld(); rc.setFromCamera(ndc(e), camera);
      const h = rc.intersectObjects(giz.children.filter((m) => m.visible), false)[0];
      return h ? h.object.userData.g : null;
    }
    function along(axis) {        // where the pointer's ray passes nearest the axis line
      const d = rc.ray.direction, w = rc.ray.origin.clone().sub(grab.at), b = axis.dot(d), den = 1 - b * b;
      return den < 1e-4 ? 0 : (w.dot(axis) - w.dot(d) * b) / den;
    }
    function angle(axis) {
      const p = rc.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(axis, grab.at), new THREE.Vector3());
      if (!p) return null;
      const u = AX[(grab.axis + 1) % 3], v = AX[(grab.axis + 2) % 3]; p.sub(grab.at);
      return (Math.atan2(p.dot(v), p.dot(u)) * 180) / Math.PI;
    }
    function gizMove(e, done) {
      rc.setFromCamera(ndc(e), camera);
      const a = AX[grab.axis], now = grab.kind === 'move' ? along(a) : angle(a);
      if (now != null) {
        let d = now - grab.from;
        if (grab.kind === 'turn') d = ((d + 540) % 360) - 180;
        const st = grab.kind === 'move' ? (e.shiftKey ? 0.1 : 1) : e.shiftKey ? 1 : 15;
        grab.amount = Math.round(d / st) * st;
      }
      if (grab.kind === 'move') giz.position.copy(grab.at).addScaledVector(a, grab.amount);
      if (gizCb) gizCb(grab.kind, grab.axis, +grab.amount.toFixed(3), done);
      redraw();
    }
    // shows a part moved without changing the design yet
    function dragPart(id, kind, axis, amount, about) {
      const it = items.get(id);
      if (!it) return;
      const m = new THREE.Matrix4();
      if (kind === 'move') m.makeTranslation(...AX[axis].clone().multiplyScalar(amount).toArray());
      else if (kind) m.makeTranslation(...about).multiply(new THREE.Matrix4().makeRotationAxis(AX[axis], (amount * Math.PI) / 180)).multiply(new THREE.Matrix4().makeTranslation(...about.map((x) => -x)));
      it.drag = kind ? m : null;
      arrange();
    }

    // ---- camera ---------------------------------------------------------------------------
    const clampPhi = (p) => Math.max(0.0005, Math.min(Math.PI - 0.0005, p));
    function place() {
      const s = Math.sin(cur.phi), c = Math.cos(cur.phi), d = [s * Math.cos(cur.theta), s * Math.sin(cur.theta), c];
      camera.position.set(cur.t.x + d[0] * cur.dist, cur.t.y + d[1] * cur.dist, cur.t.z + d[2] * cur.dist);
      camera.up.set(-c * Math.cos(cur.theta), -c * Math.sin(cur.theta), s);
      camera.lookAt(cur.t);
      camera.near = Math.max(0.1, cur.dist / 200); camera.far = cur.dist * 20 + 4000;
      camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      sun.position.copy(camera.position).add(new THREE.Vector3(0, 0, cur.dist * 0.6));
      const g = cur.t.distanceTo(camera.position) * 0.16;
      giz.scale.setScalar(g || 1);
    }
    const snapCam = () => { cur.theta = goal.theta; cur.phi = goal.phi; cur.dist = goal.dist; cur.t.copy(goal.t); redraw(); };
    const changed = () => { if (calm) snapCam(); redraw(); if (o.onCamera) o.onCamera(cam()); };
    const cam = () => ({ theta: goal.theta, phi: goal.phi, dist: goal.dist, t: goal.t.toArray() });
    function setCam(c) { goal.theta = c.theta; goal.phi = c.phi; goal.dist = c.dist; goal.t.set(...c.t); snapCam(); }
    function orbit(a, b) { goal.theta += a; goal.phi = clampPhi(goal.phi + b); changed(); }
    function pan(dx, dy) {
      const k = (2 * goal.dist * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, cv.clientHeight), r = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), u = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      goal.t.addScaledVector(r, -dx * k).addScaledVector(u, dy * k); changed();
    }
    function zoom(f, at) {
      const n = Math.max(4, Math.min(6000, goal.dist * f)), k = n / goal.dist;
      if (at) goal.t.lerp(at, 1 - k);
      goal.dist = n; changed();
    }
    function bounds() {
      const b = new THREE.Box3();
      scene.updateMatrixWorld();
      for (const it of items.values()) if (it.visible) b.union(it.box.clone().applyMatrix4(it.group.matrix));
      if (b.isEmpty() && boardGrp.children.length) b.expandByObject(boardGrp);
      if (ghostGrp.children.length) b.expandByObject(ghostGrp);
      return b;
    }
    function fit() {
      const b = bounds();
      if (b.isEmpty()) { goal.t.set(0, 0, 12); goal.dist = 260; return changed(); }
      const s = b.getBoundingSphere(new THREE.Sphere()), half = (camera.fov * Math.PI) / 360, asp = Math.min(1, camera.aspect);
      goal.t.copy(s.center); goal.dist = Math.max(12, (s.radius * 1.12) / Math.sin(Math.atan(Math.tan(half) * asp))); changed();
    }
    function preset(v) {
      const p = VIEWS[v];
      if (!p) return;
      goal.theta = p.theta + 2 * Math.PI * Math.round((cur.theta - p.theta) / (2 * Math.PI)); goal.phi = p.phi;
      if (v === 'home') fit(); else changed();
    }
    function focus(at, dist) { goal.t.set(...at); goal.dist = Math.min(goal.dist, dist || 60); changed(); }

    // ---- pointer ----------------------------------------------------------------------------
    let drag = null, hoverT = 0;
    const touches = new Map();
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('pointerdown', (e) => {
      cv.focus({ preventScroll: true }); cv.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch') touches.set(e.pointerId, [e.clientX, e.clientY]);
      const g = e.button === 0 && touches.size < 2 ? grabAt(e) : null;
      if (g) { rc.setFromCamera(ndc(e), camera); grab = { kind: g.kind, axis: g.axis, at: giz.position.clone(), amount: 0 }; grab.from = (g.kind === 'move' ? along(AX[g.axis]) : angle(AX[g.axis])) || 0; return; }
      drag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, pan: e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey, moved: false, button: e.button };
    });
    cv.addEventListener('pointermove', (e) => {
      if (grab) return gizMove(e, false);
      if (touches.has(e.pointerId) && touches.size > 1) {
        const mid = () => { const p = [...touches.values()]; return [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2, Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1])]; }, a = mid();
        touches.set(e.pointerId, [e.clientX, e.clientY]); const b = mid();
        if (a[2] && b[2]) zoom(a[2] / b[2]); pan(b[0] - a[0], b[1] - a[1]); if (drag) drag.moved = true; return;
      }
      if (drag) {
        const dx = e.clientX - drag.lx, dy = e.clientY - drag.ly;
        if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4) drag.moved = true;
        if (!drag.moved) return;
        drag.lx = e.clientX; drag.ly = e.clientY;
        if (drag.pan) pan(dx, dy); else orbit(-dx * 0.008, -dy * 0.008);
        snapCam(); return;
      }
      cv.style.cursor = grabAt(e) ? 'grab' : '';
      const now = performance.now();
      if (now - hoverT > 35 && o.onHover) { hoverT = now; o.onHover(e); }
    });
    const up = (e) => {
      touches.delete(e.pointerId);
      if (grab) { gizMove(e, true); grab = null; return; }
      const d = drag; drag = null;
      if (d && !d.moved && e.type === 'pointerup') { if (d.button === 0 && o.onClick) o.onClick(e); if (d.button === 2 && o.onMenu) o.onMenu(e); }
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { if (!drag && o.onLeave) o.onLeave(); });
    cv.addEventListener('dblclick', (e) => { e.preventDefault(); if (o.onDouble && o.onDouble(e)) return; fit(); });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const px = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1, dx = e.deltaX * px, dy = e.deltaY * px;
      if (!e.ctrlKey && Math.abs(dx) > Math.abs(dy) && !e.shiftKey) return orbit(-dx * 0.005, 0);
      if (e.shiftKey && !e.ctrlKey) return pan(-(dx || dy) * 0.6, 0);
      rc.setFromCamera(ndc(e), camera);
      const h = rc.intersectObjects([...items.values()].filter((i) => i.visible).map((i) => i.solid), false)[0];
      const p = h ? h.point : rc.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), goal.t), new THREE.Vector3());
      zoom(Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0015)), p);
    }, { passive: false });
    cv.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (KEYS[k]) preset(KEYS[k]); else if (k === 'f') fit();
      else if (k === 'ArrowLeft') e.shiftKey ? pan(40, 0) : orbit(-0.12, 0); else if (k === 'ArrowRight') e.shiftKey ? pan(-40, 0) : orbit(0.12, 0);
      else if (k === 'ArrowUp') e.shiftKey ? pan(0, 40) : orbit(0, -0.12); else if (k === 'ArrowDown') e.shiftKey ? pan(0, -40) : orbit(0, 0.12);
      else if (k === '+' || k === '=') zoom(0.85); else if (k === '-') zoom(1.18);
      else return;
      e.preventDefault(); e.stopPropagation();
    });

    // ---- drawing -------------------------------------------------------------------------------
    function size() { const w = wrap.clientWidth, h = wrap.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; redraw(); }
    function draw() {
      place(); drawFloor();
      for (const m of marks.children) if (m.userData.dot) m.scale.setScalar((m.position.distanceTo(camera.position) * Math.tan((camera.fov * Math.PI) / 360) * 2 * m.userData.dot) / Math.max(1, cv.clientHeight));
      renderer.render(scene, camera);
      for (const t of tags) { const p = toScreen(t.at); t.el.style.display = p.z > 1 ? 'none' : ''; t.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -130%)`; }
    }
    let last = performance.now();
    function loop(now) {
      if (dead) return;
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!wrap.offsetParent) return;
      if (o.onFrame) o.onFrame(dt);
      const k = 1 - Math.exp(-dt * 12), far = Math.abs(goal.theta - cur.theta) + Math.abs(goal.phi - cur.phi) + Math.abs(goal.dist - cur.dist) / goal.dist + goal.t.distanceTo(cur.t) / goal.dist;
      if (far > 1e-4) { cur.theta += (goal.theta - cur.theta) * k; cur.phi += (goal.phi - cur.phi) * k; cur.dist += (goal.dist - cur.dist) * k; cur.t.lerp(goal.t, k); dirty = true; }
      if (dirty) { dirty = false; draw(); }
    }
    // a picture without touching what is on screen. view: a preset name or a camera
    function picture(w, h, view, q) {
      const keep = { c: Object.assign({}, cur, { t: cur.t.clone() }), g: Object.assign({}, goal, { t: goal.t.clone() }), pr: renderer.getPixelRatio(), giz: giz.visible, hint: hint && hint.visible, bg: scene.background, floor: floor.visible, vis: [...items.values()].map((i) => [i, i.group.visible]), b: boardGrp.visible };
      const p = q || {};
      if (p.show) for (const it of items.values()) it.group.visible = p.show.includes(it.id);
      if (p.board === false) boardGrp.visible = false;
      if (p.white) scene.background = new THREE.Color(0xffffff);
      if (p.floor === false) floor.visible = false;
      giz.visible = false; if (hint) hint.visible = false;
      selGrp.visible = hovGrp.visible = !!p.selection;
      renderer.setPixelRatio(1); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
      if (typeof view === 'string') { goal.theta = VIEWS[view].theta; goal.phi = VIEWS[view].phi; }
      if (view && typeof view === 'object') Object.assign(goal, { theta: view.theta, phi: view.phi, dist: view.dist }), goal.t.set(...view.t);
      else if (view) { const vis = [...items.values()].filter((i) => i.group.visible), b = new THREE.Box3(); vis.forEach((i) => b.union(i.box.clone().applyMatrix4(i.group.matrix))); if (!b.isEmpty()) { const s = b.getBoundingSphere(new THREE.Sphere()); goal.t.copy(s.center); goal.dist = Math.max(12, (s.radius * 1.15) / Math.sin(Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.min(1, w / h)))); } }
      snapCam(); draw();
      const url = cv.toDataURL(p.jpeg ? 'image/jpeg' : 'image/png', 0.85);
      Object.assign(cur, keep.c); Object.assign(goal, keep.g); giz.visible = keep.giz; if (hint) hint.visible = keep.hint;
      selGrp.visible = hovGrp.visible = true; scene.background = keep.bg; floor.visible = keep.floor; boardGrp.visible = keep.b; keep.vis.forEach(([i, v]) => { i.group.visible = v; });
      renderer.setPixelRatio(keep.pr); size(); draw();
      return url;
    }
    const ro = new ResizeObserver(size); ro.observe(wrap); size(); raf = requestAnimationFrame(loop);
    function destroy() { dead = true; cancelAnimationFrame(raf); ro.disconnect(); items.forEach(drop); renderer.dispose(); if (renderer.forceContextLoss) renderer.forceContextLoss(); wrap.remove(); }
    return { THREE, canvas: cv, items, setPart, removePart, look, setShade, shade: () => shade, setPoses, follow, setExplode, setSection, section: () => clip, setField, setGhost, setBoard, boardModel, setMarks, faceTris, setSelection, setHover, pick, setGizmo, dragPart, dragging: () => !!grab,
      preset, fit, focus, cam, setCam, zoom, bounds, placeholder, picture, destroy, redraw, snap: snapCam, showFloor: (on) => { floor.visible = on; redraw(); }, showBoard: (on) => { boardGrp.visible = on; redraw(); }, boardShown: () => boardGrp.visible, setTheme: (light) => { scene.background = new THREE.Color(light ? 0xe9ebee : 0x17181a); redraw(); } };
  }
  return { create, VIEWS };
})();
