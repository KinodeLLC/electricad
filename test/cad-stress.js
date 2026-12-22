// Strength estimates against textbook answers.
const assert = require('assert');
const S = require('../renderer/cad/stress');
const block = (nx, ny, nz, h) => ({ h, dim: [nx, ny, nz], org: [0, 0, 0], count: nx * ny * nz, solid: new Uint8Array(nx * ny * nz).fill(1) });
const near = (got, want, part, what) => assert.ok(Math.abs(got / want - 1) < part, `${what}: got ${got}, expected about ${want}`);
const mat = { E: 2000, nu: 0.3, yield: 50, layer: 1, density: 1.2 };

// a bar pulled along its length stretches F·L / (E·A)
{
  const r = S.solve(block(20, 4, 4, 1), Object.assign({ fixed: (p) => p[0] < 0.01, load: (p) => p[0] > 19.99, force: [160, 0, 0] }, mat, { nu: 0 }));
  assert.ok(r.converged);
  near(r.bend, (160 * 20) / (2000 * 16), 0.02, 'stretch');
  near(r.maxStress, 10, 0.02, 'pull stress');
  near(r.safety, 5, 0.02, 'safety factor');
}
// a cantilever bends F·L³ / (3·E·I) and its root sees 6·F·L / (b·t²)
{
  const L = 60, b = 6, t = 4, F = 5, I = (b * t ** 3) / 12;
  const r = S.solve(block(L, b, t, 1), Object.assign({ fixed: (p) => p[0] < 0.01, load: (p) => p[0] > L - 0.01, force: [0, 0, -F] }, mat));
  assert.ok(r.converged);
  near(r.bend, (F * L ** 3) / (3 * 2000 * I), 0.05, 'cantilever bend');
  near(r.maxStress, (6 * F * L) / (b * t * t), 0.2, 'cantilever root stress');
  assert.ok(r.maxAt[0] < 2, 'the worst spot is at the root');
}
// a thin plate, big enough for the block solver, gives the same answer as the plain one
{
  const L = 80, b = 24, t = 2, F = 1, I = (b * t ** 3) / 12, load = Object.assign({ fixed: (p) => p[0] < 0.01, load: (p) => p[0] > L - 0.01, force: [0, 0, -F] }, mat, { nu: 0 });
  const r = S.solve(block(L, b, t, 1), load);
  assert.ok(r.converged && r.iterations < 400, 'settles quickly: ' + r.iterations);
  near(r.bend, (F * L ** 3) / (3 * 2000 * I), 0.05, 'plate bend');
}
// printed layers pulled apart are the weak direction
{
  const o = { fixed: (p) => p[2] < 0.01, load: (p) => p[2] > 11.99, force: [0, 0, 160] };
  const r = S.solve(block(4, 4, 12, 1), Object.assign(o, mat, { nu: 0, layer: 0.5 }));
  near(r.safety, 2.5, 0.02, 'pull across the layers');
}
assert.throws(() => S.solve(block(4, 4, 4, 1), Object.assign({ fixed: () => false, force: [0, 0, 1] }, mat)), /hold/);
// screws and clips
near(S.screwLoad(0.5, 3, 5.5, 50).force, 833, 0.01, 'M3 pull at 0.5 N·m');
near(S.snapFit({ length: 10, thickness: 2, width: 5, bend: 1, material: { E: 2000, strain: 0.04 } }).strain, 0.03, 0.001, 'clip strain 1.5·t·y / L²');
assert.ok(S.caseHeat({ watts: 2, area: 20000, ventArea: 200 }).rise < S.caseHeat({ watts: 2, area: 20000, ventArea: 0 }).rise, 'vents cool');
console.log('Strength estimate checks passed');
