// Strength estimates. The part is cut into small cubes and solved as a linear
// elastic body (8-node bricks with Wilson's incompatible modes, so thin walls
// bend properly), by conjugate gradients without storing a matrix.
// These are estimates for comparing designs, not certification.
(function (root) {
  'use strict';
  const G = 1 / Math.sqrt(3);
  const CORNER = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
  function elastic(E, nu) {
    const l = (E * nu) / ((1 + nu) * (1 - 2 * nu)), m = E / (2 * (1 + nu)), D = Array.from({ length: 6 }, () => new Float64Array(6));
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) D[i][j] = l; D[i][i] += 2 * m; D[i + 3][i + 3] = m; }
    return D;
  }
  // strain from the 24 corner movements and the 9 inner modes, at a point (-1…1)
  function strainRows(p, h) {
    const B = Array.from({ length: 6 }, () => new Float64Array(33)), k = 2 / h;
    const put = (c, dx, dy, dz) => {
      B[0][c] = dx; B[1][c + 1] = dy; B[2][c + 2] = dz;
      B[3][c] = dy; B[3][c + 1] = dx; B[4][c + 1] = dz; B[4][c + 2] = dy; B[5][c] = dz; B[5][c + 2] = dx;
    };
    CORNER.forEach((q, i) => put(i * 3, (k * q[0] * (1 + q[1] * p[1]) * (1 + q[2] * p[2])) / 8, (k * q[1] * (1 + q[0] * p[0]) * (1 + q[2] * p[2])) / 8, (k * q[2] * (1 + q[0] * p[0]) * (1 + q[1] * p[1])) / 8));
    for (let i = 0; i < 3; i++) put(24 + i * 3, i === 0 ? -2 * k * p[0] : 0, i === 1 ? -2 * k * p[1] : 0, i === 2 ? -2 * k * p[2] : 0);
    return B;
  }
  function solveSmall(A, R) {                      // Gauss-Jordan, A n×n, R n×m
    const n = A.length;
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [R[c], R[p]] = [R[p], R[c]];
      const d = A[c][c];
      for (let k = 0; k < n; k++) A[c][k] /= d;
      for (let k = 0; k < R[c].length; k++) R[c][k] /= d;
      for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c]; if (!f) continue; for (let k = 0; k < n; k++) A[r][k] -= f * A[c][k]; for (let k = 0; k < R[c].length; k++) R[r][k] -= f * R[c][k]; }
    }
    return R;
  }
  function element(E, nu, h) {
    const D = elastic(E, nu), K = Array.from({ length: 33 }, () => new Float64Array(33)), w = (h * h * h) / 8;
    for (const q of CORNER) {
      const B = strainRows(q.map((x) => x * G), h);
      for (let i = 0; i < 33; i++) for (let a = 0; a < 6; a++) {
        let s = 0;
        for (let b = 0; b < 6; b++) s += D[a][b] * B[b][i];
        if (s) for (let j = 0; j < 33; j++) K[j][i] += B[a][j] * s * w;
      }
    }
    // condense the inner modes away: they become a fixed mix of corner movements
    const inner = solveSmall(Array.from({ length: 9 }, (_, i) => Array.from(K[24 + i].subarray(24))), Array.from({ length: 9 }, (_, i) => Array.from(K[24 + i].subarray(0, 24))));
    const Ke = new Float64Array(576);
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) { let s = K[i][j]; for (let k = 0; k < 9; k++) s -= K[i][24 + k] * inner[k][j]; Ke[i * 24 + j] = s; }
    // stress at each corner straight from the corner movements
    const S = CORNER.map((q) => {
      const B = strainRows(q, h), out = new Float64Array(144);
      for (let a = 0; a < 6; a++) for (let j = 0; j < 24; j++) {
        let s = 0;
        for (let b = 0; b < 6; b++) { let e = B[b][j]; for (let k = 0; k < 9; k++) e -= B[b][24 + k] * inner[k][j]; s += D[a][b] * e; }
        out[a * 24 + j] = s;
      }
      return out;
    });
    return { Ke, S };
  }
  // Thin walls make plain conjugate gradients crawl. The part is also split into
  // a few hundred blocks that may each only slide and turn as a whole; solving that
  // small system exactly every round carries the load across the part at once.
  function blocks(n, E, pos, held, h, Ke, want) {
    const ne = E.length / 8, id = new Int32Array(n), group = (B) => {
      // nodes in the same B×B×B cell that are joined to each other inside it
      const cell = new Map(), of = new Int32Array(n), lo = [Infinity, Infinity, Infinity];
      for (let i = 0; i < n * 3; i++) if (pos[i] < lo[i % 3]) lo[i % 3] = pos[i];
      for (let i = 0; i < n; i++) {
        const k = [0, 1, 2].map((q) => Math.floor(Math.round((pos[i * 3 + q] - lo[q]) / h) / B)).join();
        if (!cell.has(k)) cell.set(k, cell.size);
        of[i] = cell.get(k);
      }
      const up = Int32Array.from({ length: n }, (_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
      for (let e = 0; e < ne; e++) for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) { const x = E[e * 8 + a], y = E[e * 8 + b]; if (of[x] === of[y]) up[root(x)] = root(y); }
      const seen = new Map();
      for (let i = 0; i < n; i++) { const r = root(i); if (!seen.has(r)) seen.set(r, seen.size); id[i] = seen.get(r); }
      return seen.size;
    };
    let B = Math.max(2, Math.round(Math.cbrt(n / want))), m = group(B);
    while (m > want * 1.25) m = group(++B);
    const mid = new Float64Array(m * 3), cnt = new Float64Array(m), N = m * 6;
    for (let i = 0; i < n; i++) { cnt[id[i]]++; for (let k = 0; k < 3; k++) mid[id[i] * 3 + k] += pos[i * 3 + k]; }
    for (let i = 0; i < m * 3; i++) mid[i] /= cnt[(i / 3) | 0];
    const arm = new Float64Array(n * 3);
    for (let i = 0; i < n * 3; i++) arm[i] = (pos[i] - mid[id[(i / 3) | 0] * 3 + (i % 3)]) / (h * B);
    // movement of node i for block mode c: three slides, three turns
    const mode = (i, c, out) => {
      out[0] = out[1] = out[2] = 0;
      if (held[i]) return;
      if (c < 3) { out[c] = 1; return; }
      const x = arm[i * 3], y = arm[i * 3 + 1], z = arm[i * 3 + 2];
      if (c === 3) { out[1] = -z; out[2] = y; } else if (c === 4) { out[0] = z; out[2] = -x; } else { out[0] = -y; out[1] = x; }
    };
    const A = new Float64Array(N * N), t = [0, 0, 0], col = new Float64Array(24), Kc = new Float64Array(24);
    for (let e = 0; e < ne; e++) {
      const g = [...new Set(Array.from(E.subarray(e * 8, e * 8 + 8), (i) => id[i]))];
      let any = g.length > 1;
      for (let c = 0; c < 8 && !any; c++) any = !!held[E[e * 8 + c]];
      if (!any) continue;                          // moving as a whole, a cube does not strain
      const cols = [];
      for (const b of g) for (let c = 0; c < 6; c++) {
        for (let q = 0; q < 8; q++) { const i = E[e * 8 + q]; if (id[i] === b) mode(i, c, t); else t[0] = t[1] = t[2] = 0; col[q * 3] = t[0]; col[q * 3 + 1] = t[1]; col[q * 3 + 2] = t[2]; }
        cols.push({ at: b * 6 + c, v: Float64Array.from(col) });
      }
      for (const a of cols) {
        for (let i = 0; i < 24; i++) { let s = 0; for (let j = 0; j < 24; j++) s += Ke[i * 24 + j] * a.v[j]; Kc[i] = s; }
        for (const b of cols) { if (b.at < a.at) continue; let s = 0; for (let i = 0; i < 24; i++) s += b.v[i] * Kc[i]; A[b.at * N + a.at] += s; }
      }
    }
    // Cholesky, lower half; a mode nothing resists is left out
    const first = new Int32Array(N);
    for (let i = 0; i < N; i++) {
      let s = 0; while (s < i && A[i * N + s] === 0) s++;
      first[i] = s;
      const Ri = i * N, d0 = A[Ri + i];
      for (let j = s; j < i; j++) {
        const Rj = j * N, d = A[Rj + j];
        if (!d) { A[Ri + j] = 0; continue; }
        let v = A[Ri + j];
        for (let k = Math.max(s, first[j]); k < j; k++) v -= A[Ri + k] * A[Rj + k];
        A[Ri + j] = v / d;
      }
      let v = d0;
      for (let k = s; k < i; k++) v -= A[Ri + k] * A[Ri + k];
      A[Ri + i] = v > d0 * 1e-9 && v > 0 ? Math.sqrt(v) : 0;
    }
    const w = new Float64Array(N);
    // adds the block solution for r to z
    return (r, z) => {
      w.fill(0);
      for (let i = 0; i < n; i++) {
        if (held[i]) continue;
        const b = id[i] * 6, q = i * 3, x = arm[q], y = arm[q + 1], c = arm[q + 2], a0 = r[q], a1 = r[q + 1], a2 = r[q + 2];
        w[b] += a0; w[b + 1] += a1; w[b + 2] += a2; w[b + 3] += y * a2 - c * a1; w[b + 4] += c * a0 - x * a2; w[b + 5] += x * a1 - y * a0;
      }
      for (let i = 0; i < N; i++) { const R = i * N, d = A[R + i]; if (!d) { w[i] = 0; continue; } let v = w[i]; for (let k = first[i]; k < i; k++) v -= A[R + k] * w[k]; w[i] = v / d; }
      for (let i = N - 1; i >= 0; i--) { const R = i * N, d = A[R + i]; if (!d) { w[i] = 0; continue; } const v = (w[i] /= d); for (let k = first[i]; k < i; k++) w[k] -= A[R + k] * v; }
      for (let i = 0; i < n; i++) {
        if (held[i]) continue;
        const b = id[i] * 6, q = i * 3, x = arm[q], y = arm[q + 1], c = arm[q + 2], t0 = w[b + 3], t1 = w[b + 4], t2 = w[b + 5];
        z[q] += w[b] + c * t1 - y * t2; z[q + 1] += w[b + 1] + x * t2 - c * t0; z[q + 2] += w[b + 2] + y * t0 - x * t1;
      }
    };
  }
  // vox: from mesh.voxels. fixed(x,y,z) and load(x,y,z) say which surface nodes
  // are held and which carry the force (N, split evenly). accel in m/s² adds the part's own weight.
  function solve(vox, o) {
    const [nx, ny, nz] = vox.dim, h = vox.h, solid = vox.solid;
    const nid = new Int32Array((nx + 1) * (ny + 1) * (nz + 1)).fill(-1), node = (i, j, k) => i + (nx + 1) * (j + (ny + 1) * k);
    const el = [], pos = [];
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!solid[i + nx * (j + ny * k)]) continue;
      for (const q of CORNER) {
        const a = i + (q[0] + 1) / 2, b = j + (q[1] + 1) / 2, c = k + (q[2] + 1) / 2, g = node(a, b, c);
        if (nid[g] < 0) { nid[g] = pos.length / 3; pos.push(vox.org[0] + a * h, vox.org[1] + b * h, vox.org[2] + c * h); }
        el.push(nid[g]);
      }
    }
    const n = pos.length / 3, ne = el.length / 8, dof = n * 3;
    if (!ne) throw new Error('The part is too thin for this level of detail');
    const E = Int32Array.from(el), f = new Float64Array(dof), held = new Uint8Array(n), carry = [];
    for (let i = 0; i < n; i++) {
      const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
      if (o.fixed(p)) held[i] = 1; else if (o.load && o.load(p)) carry.push(i);
    }
    // only what is joined to a held point can carry anything
    const link = new Int32Array(n).map((_, i) => i), find = (i) => { while (link[i] !== i) i = link[i] = link[link[i]]; return i; };
    for (let e = 0; e < ne; e++) for (let c = 1; c < 8; c++) link[find(E[e * 8 + c])] = find(E[e * 8]);
    const ok = new Set();
    for (let i = 0; i < n; i++) if (held[i]) ok.add(find(i));
    if (!ok.size) throw new Error('Pick a face to hold: nothing keeps the part in place');
    for (let i = 0; i < n; i++) if (!ok.has(find(i))) held[i] = 1;
    if (o.force && o.force.some(Boolean)) {
      const c = carry.filter((i) => !held[i]);
      if (!c.length) throw new Error('The loaded face is not joined to the held face');
      // a node shared by more cubes stands for more of the face
      const share = new Uint8Array(n);
      for (let q = 0; q < E.length; q++) share[E[q]]++;
      const total = c.reduce((a, i) => a + share[i], 0);
      for (const i of c) for (let k = 0; k < 3; k++) f[i * 3 + k] += (o.force[k] * share[i]) / total;
    }
    if (o.accel) { const m = (o.density * 1e-6 * h * h * h) / 8; for (let q = 0; q < E.length; q++) for (let k = 0; k < 3; k++) f[E[q] * 3 + k] += m * o.accel[k]; }   // g/cm³ → kg/mm³
    const { Ke, S } = element(o.E, o.nu, h);
    const u = new Float64Array(dof), r = new Float64Array(dof), p = new Float64Array(dof), q = new Float64Array(dof), inv = new Float64Array(dof);
    for (let e = 0; e < ne; e++) for (let c = 0; c < 8; c++) for (let k = 0; k < 3; k++) inv[E[e * 8 + c] * 3 + k] += Ke[(c * 3 + k) * 25];
    for (let i = 0; i < dof; i++) { if (held[(i / 3) | 0]) { inv[i] = 0; f[i] = 0; } else inv[i] = 1 / inv[i]; }
    const loc = new Float64Array(24);
    const mul = (x, y) => {
      y.fill(0);
      for (let e = 0; e < ne; e++) {
        const b = e * 8;
        for (let c = 0; c < 8; c++) { const g = E[b + c] * 3; loc[c * 3] = x[g]; loc[c * 3 + 1] = x[g + 1]; loc[c * 3 + 2] = x[g + 2]; }
        for (let c = 0; c < 8; c++) { const g = E[b + c] * 3; const X = c * 72, Y = X + 24, Z = X + 48; let s0 = 0, s1 = 0, s2 = 0; for (let j = 0; j < 24; j += 3) { const a = loc[j], d = loc[j + 1], t = loc[j + 2]; s0 += Ke[X + j] * a + Ke[X + j + 1] * d + Ke[X + j + 2] * t; s1 += Ke[Y + j] * a + Ke[Y + j + 1] * d + Ke[Y + j + 2] * t; s2 += Ke[Z + j] * a + Ke[Z + j + 1] * d + Ke[Z + j + 2] * t; } y[g] += s0; y[g + 1] += s1; y[g + 2] += s2; }
      }
      for (let i = 0; i < n; i++) if (held[i]) y[i * 3] = y[i * 3 + 1] = y[i * 3 + 2] = 0;
    };
    const z = new Float64Array(dof), coarse = n > 1500 ? blocks(n, E, pos, held, h, Ke, o.blocks || Math.min(500, Math.round(n / 40))) : null;
    const smooth = () => { for (let i = 0; i < dof; i++) z[i] = inv[i] * r[i]; if (coarse) coarse(r, z); };
    let rz = 0, f2 = 0, it = 0;
    for (let i = 0; i < dof; i++) { r[i] = f[i]; f2 += f[i] * f[i]; }
    if (!f2) throw new Error('Add a load: nothing is pushing on the part');
    smooth();
    for (let i = 0; i < dof; i++) { p[i] = z[i]; rz += r[i] * z[i]; }
    const max = o.iterations || 6000, goal = f2 * 1e-10;
    let rr = f2;
    for (; it < max && rr > goal; it++) {
      mul(p, q);
      let pq = 0;
      for (let i = 0; i < dof; i++) pq += p[i] * q[i];
      const a = rz / pq;
      rr = 0;
      for (let i = 0; i < dof; i++) { u[i] += a * p[i]; r[i] -= a * q[i]; rr += r[i] * r[i]; }
      smooth();
      let z2 = 0;
      for (let i = 0; i < dof; i++) z2 += r[i] * z[i];
      const b = z2 / rz; rz = z2;
      for (let i = 0; i < dof; i++) p[i] = z[i] + b * p[i];
      if (o.progress && it % 20 === 0) o.progress(it, Math.sqrt(rr / f2));
    }
    // stress shared out to the nodes
    const sig = new Float64Array(n * 6), cnt = new Uint8Array(n);
    for (let e = 0; e < ne; e++) {
      const b = e * 8;
      for (let c = 0; c < 8; c++) { const g = E[b + c] * 3; loc[c * 3] = u[g]; loc[c * 3 + 1] = u[g + 1]; loc[c * 3 + 2] = u[g + 2]; }
      for (let c = 0; c < 8; c++) { const g = E[b + c]; cnt[g]++; for (let a = 0; a < 6; a++) { let s = 0; for (let j = 0; j < 24; j++) s += S[c][a * 24 + j] * loc[j]; sig[g * 6 + a] += s; } }
    }
    const vm = new Float32Array(n), use = new Float32Array(n), move = new Float32Array(dof);
    let top = 0, topAt = null, worst = 0, worstAt = null, far = 0;
    for (let i = 0; i < n; i++) {
      const s = sig.subarray(i * 6, i * 6 + 6);
      for (let a = 0; a < 6; a++) s[a] /= cnt[i];
      vm[i] = Math.sqrt(((s[0] - s[1]) ** 2 + (s[1] - s[2]) ** 2 + (s[2] - s[0]) ** 2) / 2 + 3 * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2));
      // pulling printed layers apart is the weak direction (layers stack along z)
      const across = Math.hypot(Math.max(0, s[2]), Math.hypot(s[4], s[5]));
      use[i] = Math.max(vm[i] / o.yield, o.layer < 1 ? across / (o.yield * o.layer) : 0);
      const P = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
      if (vm[i] > top) { top = vm[i]; topAt = P; }
      if (use[i] > worst) { worst = use[i]; worstAt = P; }
      far = Math.max(far, Math.hypot(u[i * 3], u[i * 3 + 1], u[i * 3 + 2]));
      for (let k = 0; k < 3; k++) move[i * 3 + k] = u[i * 3 + k];
    }
    return { nodes: n, elements: ne, iterations: it, converged: rr <= goal * 100, maxStress: top, maxAt: topAt, use: worst, useAt: worstAt, safety: worst > 0 ? 1 / worst : Infinity, bend: far,
      field: { h, org: vox.org, dim: vox.dim, nid, vm, use, move } };
  }
  // the solved field at each vertex of the drawn mesh (nearest solved node)
  function sample(field, positions) {
    const { h, org, dim, nid, vm, use, move } = field, n = positions.length / 3, out = { vm: new Float32Array(n), use: new Float32Array(n), move: new Float32Array(n * 3) };
    const [nx, ny, nz] = dim;
    for (let v = 0; v < n; v++) {
      const g = [0, 1, 2].map((k) => (positions[v * 3 + k] - org[k]) / h);
      let best = -1, bd = Infinity;
      const c = g.map(Math.round);
      for (let R = 1; R <= 3 && best < 0; R++) for (let k = -R; k <= R; k++) for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
        const a = c[0] + i, b = c[1] + j, d = c[2] + k;
        if (a < 0 || b < 0 || d < 0 || a > nx || b > ny || d > nz) continue;
        const id = nid[a + (nx + 1) * (b + (ny + 1) * d)];
        if (id < 0) continue;
        const q = (a - g[0]) ** 2 + (b - g[1]) ** 2 + (d - g[2]) ** 2;
        if (q < bd) { bd = q; best = id; }
      }
      if (best < 0) continue;
      out.vm[v] = vm[best]; out.use[v] = use[best];
      for (let k = 0; k < 3; k++) out.move[v * 3 + k] = move[best * 3 + k];
    }
    return out;
  }
  // a cube size that keeps the job quick but gives a thin wall two cubes if it can
  function cubeSize(volume, wall, budget) {
    const quick = Math.cbrt(volume / (budget || 45000));
    return Math.max(quick, Math.min(wall ? wall / 2 : Infinity, quick * 2.2));
  }

  // ---- quick sums --------------------------------------------------------------------
  // landing from a height: how many times its own weight the part feels
  function dropLoad(heightMm, stopMm) { return heightMm / Math.max(0.2, stopMm || 1.5); }
  // a screw done up to a torque pulls with F = T / (K·d); K about 0.2 for dry steel
  function screwLoad(torqueNm, dMm, headMm, yieldMPa) {
    const F = (torqueNm * 1000) / (0.2 * dMm), A = (Math.PI * (headMm * headMm - dMm * dMm * 1.21)) / 4;
    return { force: F, pressure: F / A, use: F / A / yieldMPa };
  }
  // a cantilever clip, root thickness t, length L, bent by y; Q allows for the wall giving a little
  function snapFit({ length, thickness, width, bend, material }) {
    const strain = (1.5 * thickness * bend) / (length * length), I = (width * thickness ** 3) / 12, force = (3 * material.E * I * bend) / length ** 3;
    return { strain, use: strain / material.strain, force, ok: strain <= material.strain, bestLength: Math.sqrt((1.5 * thickness * bend) / (material.strain * 0.7)) };
  }
  // heat in a closed or vented box: still air outside, about 10 W/m²K from the walls
  function caseHeat({ watts, area, ventArea, ambient }) {
    const A = area / 1e6, V = (ventArea || 0) / 1e6, amb = ambient == null ? 25 : ambient;
    let rise = 10;
    // openings carry warm air away; the flow grows with the root of the temperature rise
    for (let i = 0; i < 60; i++) { const g = 5.5 * A + 1.2 * 1005 * 0.6 * V * 0.5 * Math.sqrt(9.81 * 0.03 * Math.max(0.1, rise) / 298); rise = 0.5 * rise + (0.5 * watts) / Math.max(1e-6, g); }
    return { rise, air: amb + rise };
  }
  // a hot part's surface above the air round it: 10 W/m²K plus a circuit board that spreads the heat
  function partHeat({ watts, area, air }) { return air + watts / (12 * (Math.max(area, 20) + 400) / 1e6); }

  const api = { solve, sample, cubeSize, dropLoad, screwLoad, snapFit, caseHeat, partHeat, element };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADStress3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
