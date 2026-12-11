// ElectriCAD simulator effects: the moving current and the damage you can
// see. One <canvas> over the wiring canvas, drawn every animation frame:
// dots run along each wire and through each part at a speed and density
// set by the real current, in its real direction; wires warm in colour as
// they carry more; hot parts glow, stressed ones shimmer, smoking ones
// smoke, burning ones burn; a failure throws sparks. The wiring layer
// hands over geometry (screen space) and solver results; nothing here
// touches the circuit.
(function (root) {
  const TAU = Math.PI * 2;

  // speed in px/s for a current in amps: log scale, so 1 mA visibly crawls
  // and 1 A races, with everything in between readable
  function speedFor(amps) {
    if (amps <= 0) return 0;
    const l = Math.log10(amps * 1000);           // 1 mA → 0, 1 A → 3
    return Math.max(14, Math.min(420, 40 + l * 110));
  }
  function spacingFor(amps) {
    const l = Math.log10(Math.max(1e-4, amps) * 1000);
    return Math.max(9, 26 - l * 5);
  }
  function radiusFor(amps) {
    const l = Math.log10(Math.max(1e-4, amps) * 1000);
    return Math.max(1.6, Math.min(4.2, 2 + l * 0.7));
  }
  // cool blue at a trickle, through yellow and orange, to white-hot
  function heatColor(load) {
    const stops = [[0, [90, 170, 255]], [0.5, [255, 230, 90]], [0.8, [255, 150, 40]], [1, [255, 60, 40]], [1.6, [255, 245, 230]]];
    const x = Math.max(0, Math.min(1.6, load));
    for (let i = 1; i < stops.length; i++) {
      if (x <= stops[i][0]) {
        const [x0, c0] = stops[i - 1], [x1, c1] = stops[i];
        const f = (x - x0) / (x1 - x0 || 1);
        return c0.map((v, k) => Math.round(v + (c1[k] - v) * f));
      }
    }
    return stops[stops.length - 1][1];
  }
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  // a cubic bezier sampled into a polyline with cumulative lengths
  function bezierPath(a, b, dx) {
    const pts = [];
    const N = 24;
    for (let i = 0; i <= N; i++) {
      const t = i / N, u = 1 - t;
      const x = u * u * u * a.x + 3 * u * u * t * (a.x + dx) + 3 * u * t * t * (b.x - dx) + t * t * t * b.x;
      const y = u * u * u * a.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t * t * t * b.y;
      pts.push({ x, y });
    }
    return withLengths(pts);
  }
  function linePath(a, b) { return withLengths([a, b]); }
  function withLengths(pts) {
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    return { pts, len, total: len[len.length - 1] };
  }
  function pointAt(path, d) {
    const { pts, len } = path;
    if (d <= 0) return pts[0];
    for (let i = 1; i < pts.length; i++) {
      if (d <= len[i]) {
        const f = (d - len[i - 1]) / (len[i] - len[i - 1] || 1);
        return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f,
                 ang: Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x) };
      }
    }
    return pts[pts.length - 1];
  }

  function create(host) {
    const cv = document.createElement('canvas');
    cv.className = 'simfx';
    host.appendChild(cv);
    const g = cv.getContext('2d');
    const opts = { speed: 1, paused: false, electron: false, reduced: false, heat: true };
    try {
      opts.reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { /* no media queries */ }
    let frame = { wires: [], flows: [], parts: [], highlight: null };
    let phase = 0;
    let last = 0;
    let raf = 0;
    let particles = [];
    const seenFlash = new Set();

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      const w = host.clientWidth, h = host.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
        cv.style.width = w + 'px'; cv.style.height = h + 'px';
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // frame.wires: [{a,b,dx,current,dir,rating?}]  (dir 1 = a→b)
    // frame.flows: [{a,b,current,dir}]             (inside parts, straight)
    // frame.parts: [{x,y,w,h,stage,ratio,look,fire,flashAt,failed}]
    function update(next) {
      frame = next || { wires: [], flows: [], parts: [] };
      for (const w of frame.wires) w.path = bezierPath(w.a, w.b, w.dx);
      for (const f of frame.flows) f.path = linePath(f.a, f.b);
      for (const p of frame.parts) {
        if (p.flashKey && !seenFlash.has(p.flashKey)) {
          seenFlash.add(p.flashKey);
          burst(p.x + p.w / 2, p.y + p.h / 2, p.look === 'flash' ? 26 : 18);
        }
      }
      if (!raf) raf = requestAnimationFrame(tick);
    }

    function burst(x, y, n) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU, v = 60 + Math.random() * 220;
        particles.push({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, life: 0.35 + Math.random() * 0.4, age: 0 });
      }
      particles.push({ kind: 'flash', x, y, life: 0.25, age: 0 });
    }

    function emit(p, dt) {
      const cx = p.x + p.w / 2, top = p.y + 4;
      // smoke: more of it, darker, the harder the part is pushed
      const smoky = p.stage === 'smoking' || (p.failed && (p.fire || (p.failedAt != null && p.sinceFail < 4)));
      if (smoky) {
        const rate = Math.min(40, 6 + (p.ratio || 1) * 5) * (p.fire ? 1.6 : 1);
        let n = rate * dt;
        while (n > 0) {
          if (n >= 1 || Math.random() < n) {
            particles.push({ kind: 'smoke', x: cx + (Math.random() - 0.5) * p.w * 0.6, y: top,
              vx: (Math.random() - 0.5) * 14, vy: -(18 + Math.random() * 26), life: 1.6 + Math.random() * 1.4, age: 0,
              r: 4 + Math.random() * 5, dark: p.fire || p.failed ? 0.55 : 0.35 });
          }
          n -= 1;
        }
      }
      if (p.fire) {
        let n = 34 * dt;
        while (n > 0) {
          if (n >= 1 || Math.random() < n) {
            particles.push({ kind: 'flame', x: cx + (Math.random() - 0.5) * p.w * 0.7, y: top + 6,
              vx: (Math.random() - 0.5) * 10, vy: -(40 + Math.random() * 50), life: 0.45 + Math.random() * 0.35, age: 0,
              r: 5 + Math.random() * 6 });
          }
          n -= 1;
        }
      }
    }

    function tick(now) {
      raf = 0;
      const dt = Math.min(0.1, last ? (now - last) / 1000 : 0.016);
      last = now;
      resize();
      const W = host.clientWidth, H = host.clientHeight;
      g.clearRect(0, 0, W, H);
      if (!opts.paused) phase += dt * opts.speed;

      // ---- parts: heat glow, shimmer, damage looks ------------------------
      for (const p of frame.parts) {
        if (opts.heat && (p.stage === 'hot' || p.stage === 'stressed' || p.stage === 'smoking' || p.fire)) {
          const k = p.fire ? 1 : p.stage === 'smoking' ? 0.8 : p.stage === 'stressed' ? 0.55 : 0.3;
          const pulse = 0.85 + 0.15 * Math.sin(now / (p.stage === 'stressed' ? 90 : 160));
          const c = heatColor(0.6 + k * 0.6);
          const R = Math.max(p.w, p.h) * (0.6 + k * 0.4);
          const grd = g.createRadialGradient(p.x + p.w / 2, p.y + p.h / 2, 4, p.x + p.w / 2, p.y + p.h / 2, R);
          grd.addColorStop(0, rgba(c, 0.38 * k * pulse));
          grd.addColorStop(1, rgba(c, 0));
          g.fillStyle = grd;
          g.fillRect(p.x - R, p.y - R, p.w + 2 * R, p.h + 2 * R);
        }
        if (!opts.paused) emit(p, dt);
      }

      // ---- wires: warm glow + moving dots ----------------------------------
      const dirSign = opts.electron ? -1 : 1;
      const hl = frame.highlight;
      for (const w of frame.wires) {
        if (!w.path || w.current < 2e-4) continue;
        const load = w.rating ? w.current / w.rating : Math.min(1, Math.log10(w.current * 1000 + 1) / 3.5);
        const c = heatColor(load);
        if (load > 0.8) {
          const pulse = load > 1 ? 0.5 + 0.5 * Math.sin(now / 80) : 1;
          strokePath(w.path, rgba(c, 0.35 * pulse), 8);
        }
        if (hl && hl.has(w.index)) strokePath(w.path, 'rgba(255,255,255,0.28)', 10);
        dots(w.path, w.current, w.dir * dirSign, c, w.phase0 || 0);
      }
      for (const f of frame.flows) {
        if (!f.path || f.current < 2e-4 || f.path.total < 4) continue;
        const c = heatColor(Math.min(1, Math.log10(f.current * 1000 + 1) / 3.5));
        dots(f.path, f.current, f.dir * dirSign, c, 0.5, 0.7);
      }

      // ---- particles ------------------------------------------------------
      const alive = [];
      for (const q of particles) {
        if (!opts.paused) {
          q.age += dt;
          if (q.vx != null) { q.x += q.vx * dt; q.y += q.vy * dt; }
          if (q.kind === 'spark') q.vy += 380 * dt;
          if (q.kind === 'smoke') { q.vx *= 0.98; q.r += 9 * dt; }
        }
        if (q.age > q.life) continue;
        const f = 1 - q.age / q.life;
        if (q.kind === 'smoke') {
          const v = Math.round(110 - q.dark * 90);
          g.fillStyle = `rgba(${v},${v},${v},${0.32 * f})`;
          g.beginPath(); g.arc(q.x, q.y, q.r, 0, TAU); g.fill();
        } else if (q.kind === 'flame') {
          const c = heatColor(1.6 - (1 - f) * 1.2);
          g.fillStyle = rgba(c, 0.75 * f);
          g.beginPath(); g.ellipse(q.x, q.y, q.r * f * 0.7, q.r * (0.6 + f), 0, 0, TAU); g.fill();
        } else if (q.kind === 'spark') {
          g.strokeStyle = `rgba(255,${180 + Math.round(70 * f)},120,${f})`;
          g.lineWidth = 1.6;
          g.beginPath(); g.moveTo(q.x, q.y); g.lineTo(q.x - q.vx * 0.02, q.y - q.vy * 0.02); g.stroke();
        } else if (q.kind === 'flash') {
          const R = 50 * (1 - f) + 12;
          const grd = g.createRadialGradient(q.x, q.y, 1, q.x, q.y, R);
          grd.addColorStop(0, `rgba(255,255,240,${0.9 * f})`);
          grd.addColorStop(1, 'rgba(255,200,120,0)');
          g.fillStyle = grd;
          g.beginPath(); g.arc(q.x, q.y, R, 0, TAU); g.fill();
        }
        alive.push(q);
      }
      particles = alive.length > 1500 ? alive.slice(-1500) : alive;

      const busy = frame.wires.some((w) => w.current >= 2e-4) || frame.flows.length || particles.length ||
        frame.parts.some((p) => p.stage !== 'ok' && p.stage !== 'destroyed' || p.fire);
      if (busy) raf = requestAnimationFrame(tick);
    }

    function strokePath(path, style, width) {
      g.strokeStyle = style; g.lineWidth = width; g.lineCap = 'round';
      g.beginPath();
      path.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.stroke();
    }

    function dots(path, amps, dir, c, phase0, scale) {
      const gap = spacingFor(amps) * (scale ? 1 / scale : 1);
      const r = radiusFor(amps) * (scale || 1);
      if (opts.reduced || opts.paused) {
        // still arrows at the midpoint show the direction
        const mid = pointAt(path, path.total / 2);
        if (mid.ang == null) return;
        const a = mid.ang + (dir < 0 ? Math.PI : 0);
        g.fillStyle = rgba(c, 0.95);
        g.beginPath();
        g.moveTo(mid.x + Math.cos(a) * 7, mid.y + Math.sin(a) * 7);
        g.lineTo(mid.x + Math.cos(a + 2.5) * 6, mid.y + Math.sin(a + 2.5) * 6);
        g.lineTo(mid.x + Math.cos(a - 2.5) * 6, mid.y + Math.sin(a - 2.5) * 6);
        g.fill();
        return;
      }
      const off = ((phase * speedFor(amps) + phase0 * gap) % gap + gap) % gap;
      g.fillStyle = rgba(c, 0.95);
      g.shadowColor = rgba(c, 0.8);
      g.shadowBlur = 6;
      for (let d = off; d < path.total; d += gap) {
        const p = pointAt(path, dir >= 0 ? d : path.total - d);
        g.beginPath(); g.arc(p.x, p.y, r, 0, TAU); g.fill();
      }
      g.shadowBlur = 0;
    }

    function setOptions(o) {
      Object.assign(opts, o);
      if (!raf) raf = requestAnimationFrame(tick);
    }
    function clear() {
      frame = { wires: [], flows: [], parts: [] };
      particles = [];
      seenFlash.clear();
      g.clearRect(0, 0, cv.width, cv.height);
    }
    function destroy() { if (raf) cancelAnimationFrame(raf); cv.remove(); }
    return { update, setOptions, clear, destroy, options: opts, canvas: cv };
  }

  const api = { create, speedFor, spacingFor, heatColor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADSimFX = api;
})(typeof window !== 'undefined' ? window : globalThis);
