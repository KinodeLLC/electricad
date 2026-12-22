// Slow sums off the page: print checks, stress, voxels.
import './mesh.js';
import './stress.js';
const X = globalThis.ElectriCADMesh3D, S = globalThis.ElectriCADStress3D;
const cmds = {
  // thin walls and overhangs of each part
  checks({ parts, nozzle, angle }) {
    return parts.map((p) => {
      const T = X.tree(p.mesh);
      return { id: p.id, thin: X.thinWalls(p.mesh, T, Math.max(0.8, nozzle * 2)), hang: X.overhangs(p.mesh, angle) };
    });
  },
  drawing({ items, view }) { return X.drawingLines(items, view); },
  boxes({ parts, limit }) {
    return parts.map((p) => {
      const T = X.tree(p.mesh), b = X.bounds(p.mesh), big = Math.max(...b.max.map((x, i) => x - b.min[i]));
      for (let n = 26; n >= 6; n -= 4) {
        const v = X.voxels(p.mesh, T, big / n), r = v.count ? X.voxelBoxes(v, limit || 70) : null;
        if (r) return { id: p.id, boxes: r, bounds: b };
      }
      return { id: p.id, boxes: [{ size: b.max.map((x, i) => Math.max(0.2, x - b.min[i])), at: b.max.map((x, i) => (x + b.min[i]) / 2) }], bounds: b };
    });
  },
  // held and loaded: lists of triangles (part of picked faces)
  stress({ mesh, held, loaded, force, accel, material, volume, budget }, post) {
    const T = X.tree(mesh), P = mesh.positions, I = mesh.indices;
    const thin = X.thinWalls(mesh, T, 0).min;
    const h = S.cubeSize(volume, thin, budget), vox = X.voxels(mesh, T, h);
    // a node belongs to a face if it is within a cube of one of its triangles
    const near = (tris) => {
      const grid = new Map(), R = h * 0.75, key = (i, j, k) => i + ',' + j + ',' + k;
      for (const t of tris) {
        const v = [0, 1, 2].map((q) => { const a = I[t * 3 + q] * 3; return [P[a], P[a + 1], P[a + 2]]; });
        const L = Math.max(...[0, 1, 2].map((q) => Math.hypot(...v[q].map((x, k) => x - v[(q + 1) % 3][k])))), n = Math.max(1, Math.ceil(L / (h * 0.5)));
        for (let a = 0; a <= n; a++) for (let b = 0; b <= n - a; b++) {
          const c = n - a - b, p = [0, 1, 2].map((k) => (v[0][k] * a + v[1][k] * b + v[2][k] * c) / n), g = p.map((x) => Math.floor(x / h)), id = key(...g);
          if (!grid.has(id)) grid.set(id, []);
          grid.get(id).push(p);
        }
      }
      return (p) => {
        const g = p.map((x) => Math.floor(x / h));
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) for (const q of grid.get(key(g[0] + i, g[1] + j, g[2] + k)) || []) if (Math.abs(q[0] - p[0]) < R && Math.abs(q[1] - p[1]) < R && Math.abs(q[2] - p[2]) < R) return true;
        return false;
      };
    };
    const r = S.solve(vox, { E: material.E, nu: Math.min(material.nu, 0.42), yield: material.yield, layer: material.layer, density: material.density, fixed: near(held), load: loaded && loaded.length ? near(loaded) : null, force, accel,
      progress: (it, e) => post({ progress: Math.min(0.98, 1 - Math.log10(Math.max(e, 1e-5) * 1e5) / 5) }) });
    const at = S.sample(r.field, P);
    delete r.field;
    return Object.assign(r, { cube: h, wall: thin, coarse: thin != null && h > thin * 0.75, vm: at.vm, usage: at.use, move: at.move });
  }
};
self.onmessage = (ev) => {
  const { id, cmd, args } = ev.data;
  try { self.postMessage({ id, ok: true, result: cmds[cmd](args, (m) => self.postMessage(Object.assign({ id }, m))) }); }
  catch (e) { self.postMessage({ id, ok: false, error: e.message || String(e) }); }
};
