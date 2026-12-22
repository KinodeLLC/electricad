// Triangle-mesh tools: ray casting, wall thickness, overhangs, voxels,
// hidden lines. Pure functions on {positions, indices}; no kernel, no DOM.
(function (root) {
  'use strict';
  // ---- a bounding-volume tree, so thousands of rays stay quick -----------------------
  function tree(mesh) {
    const P = mesh.positions, I = mesh.indices, n = I.length / 3;
    const tri = new Uint32Array(n), cen = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) { tri[t] = t; for (let k = 0; k < 3; k++) cen[t * 3 + k] = (P[I[t * 3] * 3 + k] + P[I[t * 3 + 1] * 3 + k] + P[I[t * 3 + 2] * 3 + k]) / 3; }
    const nodes = [];
    (function build(from, to) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = from; i < to; i++) for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) {
        const x = P[I[tri[i] * 3 + v] * 3 + k];
        if (x < min[k]) min[k] = x;
        if (x > max[k]) max[k] = x;
      }
      const id = nodes.push({ min, max, from, to, a: -1, b: -1 }) - 1;
      if (to - from > 6) {
        const s = [0, 1, 2].map((k) => max[k] - min[k]), ax = s.indexOf(Math.max(...s)), mid = (from + to) >> 1;
        const part = Array.from(tri.subarray(from, to)).sort((x, y) => cen[x * 3 + ax] - cen[y * 3 + ax]);
        tri.set(part, from);
        nodes[id].a = build(from, mid); nodes[id].b = build(mid, to);
      }
      return id;
    })(0, n);
    return { P, I, tri, nodes, n };
  }
  function boxHit(b, o, d, far) {
    let lo = 0, hi = far;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(d[k]) < 1e-12) { if (o[k] < b.min[k] - 1e-6 || o[k] > b.max[k] + 1e-6) return false; continue; }
      const a = (b.min[k] - 1e-6 - o[k]) / d[k], c = (b.max[k] + 1e-6 - o[k]) / d[k];
      lo = Math.max(lo, Math.min(a, c)); hi = Math.min(hi, Math.max(a, c));
      if (lo > hi) return false;
    }
    return true;
  }
  // every crossing, or only the nearest; {t, tri}
  function cast(T, o, d, from, far, all) {
    if (!T.n) return all ? [] : null;
    const { P, I } = T, hits = [], stack = [0];
    let best = null, lim = far == null ? Infinity : far;
    while (stack.length) {
      const b = T.nodes[stack.pop()];
      if (!boxHit(b, o, d, lim)) continue;
      if (b.a >= 0) { stack.push(b.a, b.b); continue; }
      for (let i = b.from; i < b.to; i++) {
        const t = T.tri[i], a = I[t * 3] * 3, e = I[t * 3 + 1] * 3, f = I[t * 3 + 2] * 3;
        const e1x = P[e] - P[a], e1y = P[e + 1] - P[a + 1], e1z = P[e + 2] - P[a + 2], e2x = P[f] - P[a], e2y = P[f + 1] - P[a + 1], e2z = P[f + 2] - P[a + 2];
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2], u = (sx * px + sy * py + sz * pz) / det;
        if (u < -1e-9 || u > 1 + 1e-9) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
        if (v < -1e-9 || u + v > 1 + 1e-9) continue;
        const s = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (s < (from || 0) || s > lim) continue;
        if (all) hits.push({ t: s, tri: t, up: det });
        else { best = { t: s, tri: t }; lim = s; }
      }
    }
    return all ? hits.sort((x, y) => x.t - y.t) : best;
  }
  const normalOf = (m, t) => {
    const P = m.positions, I = m.indices, a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
    return { n: l ? n.map((x) => x / l) : [0, 0, 0], area: l / 2, at: [0, 1, 2].map((k) => (P[a + k] + P[b + k] + P[c + k]) / 3) };
  };
  function bounds(m) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], P = m.positions;
    for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < min[k]) min[k] = P[i]; if (P[i] > max[k]) max[k] = P[i]; }
    return { min, max };
  }
  function volume(m) {
    const P = m.positions, I = m.indices;
    let v = 0;
    for (let i = 0; i < I.length; i += 3) {
      const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
      v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
    }
    return v;
  }
  // the wall behind a point on the surface, straight in
  function thickness(m, T, at, n) {
    const d = n.map((x) => -x), h = cast(T, at.map((x, i) => x + d[i] * 1e-3), d, 1e-3);
    return h ? h.t + 1e-3 : null;
  }
  // ---- print checks ---------------------------------------------------------------
  function thinWalls(m, T, limit) {
    const n = m.indices.length / 3, tris = [];
    let min = Infinity, at = null;
    for (let t = 0; t < n; t++) {
      const q = normalOf(m, t);
      if (q.area < 1e-4) continue;
      const w = thickness(m, T, q.at, q.n);
      if (w == null || w < 0.02) continue;
      // a wall is thin only if the far side faces the other way (a sharp edge is not a wall)
      const h = cast(T, q.at.map((x, i) => x - q.n[i] * 1e-3), q.n.map((x) => -x), 1e-3), back = h && normalOf(m, h.tri).n;
      if (!back || back[0] * q.n[0] + back[1] * q.n[1] + back[2] * q.n[2] > -0.8) continue;
      if (w < min) { min = w; at = q.at; }
      if (w < limit - 1e-3) tris.push(t);
    }
    return { min: Number.isFinite(min) ? min : null, at, tris };
  }
  // faces that hang in the air more than `angle` from vertical, print bed at the bottom
  function overhangs(m, angle) {
    const n = m.indices.length / 3, floor = bounds(m).min[2], lim = -Math.sin(((angle == null ? 45 : angle) * Math.PI) / 180), tris = [];
    let area = 0, at = null, big = 0;
    for (let t = 0; t < n; t++) {
      const q = normalOf(m, t);
      if (q.n[2] >= lim - 1e-3 || q.at[2] < floor + 0.05) continue;
      tris.push(t); area += q.area;
      if (q.area > big) { big = q.area; at = q.at; }
    }
    return { area, at, tris };
  }
  // ---- voxels ---------------------------------------------------------------------
  // cubes of side h whose centres are inside the mesh
  function voxels(m, T, h, pad) {
    const b = bounds(m), p = pad || 0, size = b.max.map((x, i) => x - b.min[i]);
    const dim = size.map((s) => Math.max(1, Math.round(s / h)) + 2 * p);
    const org = b.min.map((x, i) => (x + b.max[i]) / 2 - (dim[i] * h) / 2);
    const [nx, ny, nz] = dim, solid = new Uint8Array(nx * ny * nz);
    let count = 0;
    // a hair off centre, so rays do not run along edges
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const o = [org[0] + (i + 0.5) * h + h * 1.37e-4, org[1] + (j + 0.5) * h + h * 2.11e-4, b.min[2] - 1];
      const hits = cast(T, o, [0, 0, 1], 0, null, true);
      let depth = 0, c = 0;
      const z = [];
      for (const q of hits) { if (z.length && Math.abs(q.t - z[z.length - 1][0]) < 1e-6 && Math.sign(q.up) === z[z.length - 1][1]) continue; z.push([q.t, Math.sign(q.up)]); }
      for (let k = 0; k < nz; k++) {
        const t = org[2] + (k + 0.5) * h - o[2];
        while (c < z.length && z[c][0] < t) depth += z[c++][1];
        if (depth !== 0) { solid[i + nx * (j + ny * k)] = 1; count++; }
      }
    }
    return { dim, org, h, solid, count };
  }
  // join voxels into as few boxes as is easy, for collision shapes
  function voxelBoxes(v, limit) {
    const [nx, ny, nz] = v.dim, used = new Uint8Array(v.solid.length), out = [], id = (i, j, k) => i + nx * (j + ny * k);
    const free = (i, j, k) => v.solid[id(i, j, k)] && !used[id(i, j, k)];
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!free(i, j, k)) continue;
      let a = 1, b = 1, c = 1;
      while (i + a < nx && free(i + a, j, k)) a++;
      const row = (jj, kk) => { for (let q = 0; q < a; q++) if (!free(i + q, jj, kk)) return false; return true; };
      while (j + b < ny && row(j + b, k)) b++;
      const slab = (kk) => { for (let q = 0; q < b; q++) if (!row(j + q, kk)) return false; return true; };
      while (k + c < nz && slab(k + c)) c++;
      for (let z = 0; z < c; z++) for (let y = 0; y < b; y++) for (let x = 0; x < a; x++) used[id(i + x, j + y, k + z)] = 1;
      out.push({ size: [a * v.h, b * v.h, c * v.h], at: [v.org[0] + (i + a / 2) * v.h, v.org[1] + (j + b / 2) * v.h, v.org[2] + (k + c / 2) * v.h] });
      if (limit && out.length > limit) return null;
    }
    return out;
  }
  // ---- line drawings ----------------------------------------------------------------
  // edges seen from a direction, split into visible and hidden pieces
  function drawingLines(items, view) {
    const dir = view.dir, right = view.right, up = view.up, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const trees = items.map((m) => m.tree || tree(m)), seen = [], hidden = [];
    const covered = (p) => trees.some((T) => cast(T, p.map((x, i) => x + dir[i] * 0.03), dir, 1e-3));
    for (const m of items) {
      const L = m.lines;
      for (let i = 0; i + 5 < L.length; i += 6) {
        const a = [L[i], L[i + 1], L[i + 2]], b = [L[i + 3], L[i + 4], L[i + 5]], len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const A = [dot(a, right), dot(a, up)], B = [dot(b, right), dot(b, up)];
        if (len < 1e-6 || Math.hypot(A[0] - B[0], A[1] - B[1]) < 1e-4) continue;
        const n = Math.max(1, Math.min(60, Math.ceil(len / 1.5)));
        let run = 0, state = null;
        const flush = (to) => {
          if (state == null || to <= run) return;
          const f = (t) => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t], p = f(run), q = f(to);
          (state ? hidden : seen).push([p[0], p[1], q[0], q[1]]);
        };
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n, h = covered(a.map((x, j) => x + (b[j] - x) * t));
          if (h !== state) { flush(k / n); run = k / n; state = h; }
        }
        flush(1);
      }
    }
    const key = (s) => { const r = (x) => x.toFixed(2), p = r(s[0]) + ',' + r(s[1]), q = r(s[2]) + ',' + r(s[3]); return p < q ? p + q : q + p; };
    const vis = new Map(seen.map((s) => [key(s), s])), hid = new Map(hidden.map((s) => [key(s), s]).filter(([k]) => !vis.has(k)));
    return { visible: [...vis.values()], hidden: [...hid.values()] };
  }
  const api = { tree, cast, normalOf, bounds, volume, thickness, thinWalls, overhangs, voxels, voxelBoxes, drawingLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADMesh3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
