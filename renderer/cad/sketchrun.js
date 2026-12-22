// Runs the everyday part of an Arduino sketch, so it can move the 3D model:
// variables, arrays, functions, if / for / while / switch, millis and delay,
// digitalWrite, analogWrite, Servo. It is a preview, not a chip emulator:
// anything it does not know stops with a clear message instead of a guess.
(function (root) {
  'use strict';
  const TYPES = new Set(['int', 'long', 'float', 'double', 'bool', 'boolean', 'byte', 'char', 'void', 'unsigned', 'short', 'word', 'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'int32_t', 'size_t', 'String', 'Servo', 'auto']);
  const FLOATS = new Set(['float', 'double']);
  const OPS = ['<<=', '>>=', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '|=', '&=', '<<', '>>'];
  function tokens(src) {
    const defs = {};
    let s = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
    s = s.replace(/^[ \t]*#[ \t]*define[ \t]+(\w+)[ \t]+([^\n]+)$/gm, (m, k, v) => { defs[k] = v.trim(); return ''; }).replace(/^[ \t]*#[^\n]*$/gm, '');
    const out = [];
    const scan = (text, line0, depth) => {
      const re = /\s+|0x[\da-f]+[uUlL]*|0b[01]+|\d+\.?\d*(?:e[+-]?\d+)?[fFuUlL]*|\.\d+[fF]?|[A-Za-z_]\w*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'|[\s\S]/gi;
      let m, line = line0;
      while ((m = re.exec(text))) {
        let t = m[0];
        if (/^\s/.test(t)) { line += (t.match(/\n/g) || []).length; continue; }
        if (/^[^\w\s"'.]/.test(t)) { const w = OPS.find((o) => text.startsWith(o, m.index)); if (w) { t = w; re.lastIndex = m.index + w.length; } }
        if (Object.prototype.hasOwnProperty.call(defs, t) && depth < 8) { scan(defs[t], line, depth + 1); continue; }
        out.push({ t, line });
      }
    };
    scan(s, 1, 0);
    return out;
  }
  function parse(src) {
    const T = tokens(src);
    let i = 0;
    const cur = () => (T[i] ? T[i].t : null), line = () => (T[i] || T[T.length - 1] || { line: 0 }).line;
    const fail = (m) => { throw new Error(`Line ${line()}: ${m}`); };
    const eat = (t) => { if (cur() !== t) fail(`expected ${t}${cur() ? ` but found ${cur()}` : ''}`); i++; };
    const isType = () => cur() === 'const' || cur() === 'static' || cur() === 'volatile' || TYPES.has(cur());
    function type() { let base = 'int'; while (isType()) { if (!['const', 'static', 'volatile', 'unsigned'].includes(cur())) base = cur(); i++; } return base; }
    function decl(global) {
      const st = cur() === 'static', ty = type(), out = [], ln = line();
      for (;;) {
        if (cur() === '*' || cur() === '&') fail('pointers are not supported in the motion preview');
        const name = cur(); if (!/^[A-Za-z_]/.test(name || '')) fail(`expected a name but found ${name}`);
        i++;
        if (global && cur() === '(' && !out.length) return fn(name);
        const d = { name, ty, dims: [], init: null };
        while (cur() === '[') { i++; d.dims.push(cur() === ']' ? null : expr()); eat(']'); }
        if (cur() === '=') { i++; d.init = cur() === '{' ? braces() : assign(); }
        out.push(d);
        if (cur() === ',') { i++; continue; }
        eat(';');
        return { k: 'decl', st, list: out, line: ln };
      }
    }
    function braces() { eat('{'); const a = []; while (cur() !== '}') { a.push(cur() === '{' ? braces() : assign()); if (cur() === ',') i++; } eat('}'); return { k: 'list', a }; }
    function fn(name) {
      eat('('); const args = [];
      while (cur() !== ')') { if (cur() === 'void' && T[i + 1] && T[i + 1].t === ')') { i++; break; } const ty = type(); if (cur() === '&' || cur() === '*') fail('pointers are not supported in the motion preview'); if (!/^[A-Za-z_]/.test(cur() || '')) fail('a ) is missing'); args.push({ ty, name: cur() }); i++; if (cur() === '[') { i++; eat(']'); } if (cur() === ',') i++; }
      eat(')');
      if (cur() === ';') { i++; return { k: 'none' }; }
      return { k: 'fn', name, args, body: block() };
    }
    function block() { eat('{'); const a = []; while (cur() !== '}') { if (cur() == null) fail('a } is missing'); a.push(stmt()); } eat('}'); return { k: 'block', a }; }
    function stmt() {
      const ln = line(), t = cur();
      const S = (o) => Object.assign(o, { line: ln });
      if (t === '{') return block();
      if (t === ';') { i++; return { k: 'none' }; }
      if (isType()) return decl(false);
      if (t === 'if') { i++; eat('('); const c = expr(); eat(')'); const a = stmt(); let b = null; if (cur() === 'else') { i++; b = stmt(); } return S({ k: 'if', c, a, b }); }
      if (t === 'while') { i++; eat('('); const c = expr(); eat(')'); return S({ k: 'while', c, a: stmt() }); }
      if (t === 'do') { i++; const a = stmt(); eat('while'); eat('('); const c = expr(); eat(')'); eat(';'); return S({ k: 'do', c, a }); }
      if (t === 'for') { i++; eat('('); const init = cur() === ';' ? (i++, null) : isType() ? decl(false) : (() => { const e = expr(); eat(';'); return { k: 'expr', e }; })(); const c = cur() === ';' ? null : expr(); eat(';'); const u = cur() === ')' ? null : expr(); eat(')'); return S({ k: 'for', init, c, u, a: stmt() }); }
      if (t === 'switch') { i++; eat('('); const c = expr(); eat(')'); eat('{'); const cases = []; while (cur() !== '}') { if (cur() === 'case') { i++; const v = expr(); eat(':'); cases.push({ v, a: [] }); } else if (cur() === 'default') { i++; eat(':'); cases.push({ v: null, a: [] }); } else if (cases.length) cases[cases.length - 1].a.push(stmt()); else fail('expected case'); } eat('}'); return S({ k: 'switch', c, cases }); }
      if (t === 'break' || t === 'continue') { i++; eat(';'); return { k: t }; }
      if (t === 'return') { i++; const e = cur() === ';' ? null : expr(); eat(';'); return S({ k: 'return', e }); }
      const e = expr(); eat(';'); return S({ k: 'expr', e });
    }
    function expr() { let e = assign(); while (cur() === ',') { i++; e = { k: 'seq', a: e, b: assign() }; } return e; }
    function assign() {
      const l = cond(), t = cur();
      if (['=', '+=', '-=', '*=', '/=', '%=', '|=', '&=', '<<=', '>>='].includes(t)) { if (l.k !== 'var' && l.k !== 'idx') fail('cannot assign to that'); i++; return { k: 'set', op: t.slice(0, -1), l, r: assign() }; }
      return l;
    }
    function cond() { const c = bin(0); if (cur() === '?') { i++; const a = assign(); eat(':'); return { k: '?', c, a, b: assign() }; } return c; }
    const LV = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
    function bin(n) { if (n === LV.length) return unary(); let a = bin(n + 1); while (LV[n].includes(cur())) { const op = cur(); i++; a = { k: 'bin', op, a, b: bin(n + 1) }; } return a; }
    function unary() {
      const t = cur();
      if (t === '!' || t === '-' || t === '+' || t === '~') { i++; return { k: 'un', op: t, e: unary() }; }
      if (t === '++' || t === '--') { i++; const l = unary(); return { k: 'set', op: t[0], l, r: { k: 'num', v: 1, f: false } }; }
      if (t === '(' && T[i + 1] && TYPES.has(T[i + 1].t)) { i++; const ty = type(); eat(')'); return { k: 'cast', ty, e: unary() }; }
      return post();
    }
    function args() { eat('('); const a = []; while (cur() !== ')') { a.push(assign()); if (cur() === ',') i++; else if (cur() !== ')') fail(`expected ) but found ${cur()}`); } eat(')'); return a; }
    function post() {
      let e = prim();
      for (;;) {
        const t = cur();
        if (t === '[') { i++; const x = expr(); eat(']'); e = { k: 'idx', a: e, x }; }
        else if (t === '.') { i++; const m = cur(); i++; e = { k: 'method', o: e, m, args: cur() === '(' ? args() : null, line: line() }; }
        else if (t === '++' || t === '--') { i++; e = { k: 'postinc', op: t[0], l: e }; }
        else return e;
      }
    }
    function prim() {
      const t = cur(), ln = line();
      if (t == null) fail('the sketch ends too early');
      i++;
      if (t === '(') { const e = expr(); eat(')'); return e; }
      if (/^[\d.]/.test(t) && t !== '.') { const hex = /^0[xb]/i.test(t); return { k: 'num', v: Number(t.replace(hex ? /[uUlL]+$/ : /[fFuUlL]+$/, '')), f: !hex && /[.e]|\d[fF]/.test(t) }; }
      if (t[0] === '"') return { k: 'str', v: t.slice(1, -1) };
      if (t[0] === "'") return { k: 'num', v: ({ '\\n': 10, '\\0': 0, '\\r': 13, '\\t': 9 })[t.slice(1, -1)] ?? t.charCodeAt(1), f: false };
      if (TYPES.has(t) && cur() === '(') return { k: 'cast', ty: t, e: args()[0] || { k: 'num', v: 0 } };
      if (/^[A-Za-z_]/.test(t)) return cur() === '(' ? { k: 'call', name: t, args: args(), line: ln } : { k: 'var', name: t, line: ln };
      i--; return fail(`did not expect ${t}`);
    }
    const out = [];
    while (cur() != null) { if (cur() === ';') { i++; continue; } if (!isType()) fail(`the motion preview does not know ${cur()}`); out.push(decl(true)); }
    return out;
  }
  const BREAK = { b: 1 }, CONT = { c: 1 };
  // io: {pins: {}, servos: {}, read(pin), analog(pin)}. Call run(ms) to move time on.
  function create(src, io) {
    const ast = parse(src), G = new Map(), F = new Map();
    let now = 0, budget = 0;
    const pinName = (n) => { const m = /^A(\d+)$/.exec(n); return m ? 14 + Number(m[1]) : null; };
    const K = { HIGH: 1, LOW: 0, OUTPUT: 1, INPUT: 0, INPUT_PULLUP: 2, true: 1, false: 0, LED_BUILTIN: 13, PI: Math.PI, HALF_PI: Math.PI / 2, TWO_PI: Math.PI * 2 };
    const at = (n, m) => new Error((n && n.line ? `Line ${n.line}: ` : '') + m);
    const fix = (ty, v) => { if (FLOATS.has(ty) || typeof v !== 'number') return v; v = Math.trunc(v); switch (ty) { case 'byte': case 'uint8_t': return v & 255; case 'char': case 'int8_t': return (v << 24) >> 24; case 'bool': case 'boolean': return v ? 1 : 0; case 'uint16_t': case 'word': return v & 65535; default: return v; } };
    // each value is {v, f}: f marks a decimal, so 7 / 2 stays 3 as it would on the board
    const N = (v, f) => ({ v, f: !!f });
    const find = (env, name) => { for (let e = env; e; e = e.up) if (e.m.has(name)) return e.m.get(name); return null; };
    const tick = (n) => { if (++budget > 400000) throw at(n, 'the sketch loops forever without a delay'); };
    function* make(d, env) {
      const dims = [];
      for (const x of d.dims) dims.push(x ? (yield* ev(x, env)).v : null);
      const f = FLOATS.has(d.ty);
      if (d.ty === 'Servo') { const one = () => ({ servo: true, pin: null, angle: 90 }); return dims.length ? { ty: 'Servo', arr: Array.from({ length: dims[0] }, one) } : { ty: 'Servo', v: one() }; }
      if (dims.length) {
        const fill = function* (init, k) {
          const n = dims[k] == null ? (init && init.k === 'list' ? init.a.length : 0) : dims[k], a = [];
          for (let q = 0; q < n; q++) {
            const e = init && init.k === 'list' ? init.a[q] : null;
            a.push(k + 1 < dims.length ? yield* fill(e, k + 1) : e ? fix(d.ty, (yield* ev(e, env)).v) : 0);
          }
          return a;
        };
        return { ty: d.ty, f, arr: yield* fill(d.init, 0) };
      }
      return { ty: d.ty, f, v: d.init ? fix(d.ty, (yield* ev(d.init, env)).v) : 0 };
    }
    function* slot(l, env) {
      if (l.k === 'var') { const s = find(env, l.name); if (!s) throw at(l, `${l.name} is not defined`); return { get: () => (s.arr ? s.arr : s.v), set: (v) => { s.v = fix(s.ty, v); }, f: s.f }; }
      if (l.k === 'idx') { const b = yield* slot(l.a, env), x = (yield* ev(l.x, env)).v, a = b.get(); if (!Array.isArray(a) || x < 0 || x >= a.length) throw at(l.a, 'reads past the end of a list'); return { get: () => a[x], set: (v) => { a[x] = b.f ? v : Math.trunc(v); }, f: b.f }; }
      throw at(l, 'cannot use that here');
    }
    const op2 = (n, op, a, b) => {
      const f = a.f || b.f, x = a.v, y = b.v;
      if (typeof x === 'string' || typeof y === 'string') return op === '+' ? N(String(x) + y) : N(op === '==' ? +(x === y) : +(x !== y));
      switch (op) {
        case '+': return N(x + y, f); case '-': return N(x - y, f); case '*': return N(x * y, f);
        case '/': if (!y) throw at(n, 'divides by zero'); return N(f ? x / y : Math.trunc(x / y), f);
        case '%': if (!y) throw at(n, 'divides by zero'); return N(x % y); case '<': return N(+(x < y)); case '>': return N(+(x > y)); case '<=': return N(+(x <= y)); case '>=': return N(+(x >= y));
        case '==': return N(+(x === y)); case '!=': return N(+(x !== y)); case '|': return N(x | y); case '&': return N(x & y); case '^': return N(x ^ y); case '<<': return N(x << y); default: return N(x >> y);
      }
    };
    function* ev(n, env) {
      switch (n.k) {
        case 'num': return N(n.v, n.f);
        case 'str': return N(n.v);
        case 'var': { const s = find(env, n.name); if (s) return N(s.arr || s.v, s.f); if (n.name in K) return N(K[n.name], /PI/.test(n.name)); const p = pinName(n.name); if (p != null) return N(p); throw at(n, `${n.name} is not defined`); }
        case 'idx': { const s = yield* slot(n, env); return N(s.get(), s.f); }
        case 'seq': yield* ev(n.a, env); return yield* ev(n.b, env);
        case '?': return (yield* ev(n.c, env)).v ? yield* ev(n.a, env) : yield* ev(n.b, env);
        case 'cast': { const e = yield* ev(n.e, env); return N(fix(n.ty, e.v), FLOATS.has(n.ty)); }
        case 'un': { const e = yield* ev(n.e, env); return n.op === '!' ? N(+!e.v) : n.op === '-' ? N(-e.v, e.f) : n.op === '~' ? N(~e.v) : e; }
        case 'bin': { const a = yield* ev(n.a, env); if (n.op === '&&') return N(+!!(a.v && (yield* ev(n.b, env)).v)); if (n.op === '||') return N(+!!(a.v || (yield* ev(n.b, env)).v)); return op2(n.a, n.op, a, yield* ev(n.b, env)); }
        case 'set': { const r = yield* ev(n.r, env), s = yield* slot(n.l, env); const v = n.op ? op2(n.l, n.op, N(s.get(), s.f), r).v : r.v; s.set(v); return N(s.get(), s.f); }
        case 'postinc': { const s = yield* slot(n.l, env), v = s.get(); s.set(n.op === '+' ? v + 1 : v - 1); return N(v, s.f); }
        case 'method': return yield* method(n, env);
        case 'call': return yield* call(n, env);
        default: throw at(n, 'cannot work that out');
      }
    }
    function* method(n, env) {
      const a = [];
      for (const q of n.args || []) a.push((yield* ev(q, env)).v);
      if (n.o.k === 'var' && !find(env, n.o.name)) { if (/^(Serial\d?|Wire|SPI)$/.test(n.o.name)) return N(0); throw at(n, `the motion preview does not know ${n.o.name}`); }
      const o = (yield* ev(n.o, env)).v;
      if (o && o.servo) {
        const show = () => { if (o.pin != null) io.servos[o.pin] = o.angle; };
        switch (n.m) {
          case 'attach': o.pin = a[0]; show(); return N(1);
          case 'detach': if (o.pin != null) delete io.servos[o.pin]; o.pin = null; return N(0);
          case 'write': o.angle = a[0] > 200 ? ((a[0] - 544) / 1856) * 180 : Math.max(0, Math.min(180, a[0])); show(); return N(0);
          case 'writeMicroseconds': o.angle = Math.max(0, Math.min(180, ((a[0] - 544) / 1856) * 180)); show(); return N(0);
          case 'read': return N(Math.round(o.angle)); case 'attached': return N(+(o.pin != null));
        }
      }
      if (typeof o === 'string' && n.m === 'length') return N(o.length);
      throw at(n, `the motion preview does not know .${n.m}()`);
    }
    const LIB = {
      pinMode: () => 0, digitalWrite: (p, v) => { io.pins[p] = v ? 255 : 0; return 0; }, analogWrite: (p, v) => { io.pins[p] = Math.max(0, Math.min(255, v)); return 0; },
      digitalRead: (p) => (io.read ? +!!io.read(p) : 0), analogRead: (p) => (io.analog ? io.analog(p < 14 ? p + 14 : p) : 512), millis: () => Math.floor(now), micros: () => Math.floor(now * 1000),
      map: (v, a, b, c, d) => Math.trunc(((v - a) * (d - c)) / (b - a) + c), constrain: (v, a, b) => Math.min(Math.max(v, a), b), min: Math.min, max: Math.max, abs: Math.abs, random: (a, b) => (b == null ? Math.floor(Math.random() * a) : a + Math.floor(Math.random() * (b - a))),
      randomSeed: () => 0, tone: () => 0, noTone: () => 0, sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, pow: Math.pow, radians: (d) => (d * Math.PI) / 180, degrees: (r) => (r * 180) / Math.PI, round: Math.round, floor: Math.floor, ceil: Math.ceil, atan2: Math.atan2, noInterrupts: () => 0, interrupts: () => 0
    };
    const DEC = new Set(['sin', 'cos', 'tan', 'sqrt', 'pow', 'radians', 'degrees', 'atan2', 'floor', 'ceil']);
    function* call(n, env) {
      const a = [];
      for (const q of n.args) a.push(yield* ev(q, env));
      tick(n);
      if (n.name === 'delay' || n.name === 'delayMicroseconds') { yield Math.max(0, a[0].v / (n.name === 'delay' ? 1 : 1000)); return N(0); }
      const f = F.get(n.name);
      if (f) {
        const e = { m: new Map(), up: { m: G, up: null } };
        f.args.forEach((p, k) => { const q = a[k] || N(0); e.m.set(p.name, Array.isArray(q.v) ? { ty: p.ty, f: FLOATS.has(p.ty), arr: q.v } : { ty: p.ty, f: FLOATS.has(p.ty), v: q.v && q.v.servo ? q.v : fix(p.ty, q.v) }); });
        const r = yield* run(f.body, e);
        return r && r.ret ? r.ret : N(0);
      }
      if (Object.prototype.hasOwnProperty.call(LIB, n.name)) return N(LIB[n.name](...a.map((q) => q.v)), DEC.has(n.name) || (['min', 'max', 'abs', 'constrain'].includes(n.name) && a.some((q) => q.f)));
      throw at(n, `the motion preview does not know ${n.name}()`);
    }
    function* run(n, env) {
      tick(n);
      switch (n.k) {
        case 'none': case 'fn': return null;
        case 'expr': yield* ev(n.e, env); return null;
        case 'decl': for (const d of n.list) { if (n.st && env.m !== G) { if (!d.keep) d.keep = yield* make(d, env); env.m.set(d.name, d.keep); } else env.m.set(d.name, yield* make(d, env)); } return null;
        case 'block': { const e = { m: new Map(), up: env }; for (const s of n.a) { const r = yield* run(s, e); if (r) return r; } return null; }
        case 'if': return (yield* ev(n.c, env)).v ? yield* run(n.a, env) : n.b ? yield* run(n.b, env) : null;
        case 'while': while ((yield* ev(n.c, env)).v) { const r = yield* run(n.a, env); if (r === BREAK) break; if (r && r.ret) return r; tick(n); } return null;
        case 'do': do { const r = yield* run(n.a, env); if (r === BREAK) break; if (r && r.ret) return r; tick(n); } while ((yield* ev(n.c, env)).v); return null;
        case 'for': { const e = { m: new Map(), up: env }; if (n.init) yield* run(n.init, e); while (!n.c || (yield* ev(n.c, e)).v) { const r = yield* run(n.a, e); if (r === BREAK) break; if (r && r.ret) return r; if (n.u) yield* ev(n.u, e); tick(n); } return null; }
        case 'switch': { const v = (yield* ev(n.c, env)).v; let on = false; for (const pass of [0, 1]) { for (const c of n.cases) { if (!on) { if (pass ? c.v == null : c.v != null && (yield* ev(c.v, env)).v === v) on = true; else continue; } for (const s of c.a) { const r = yield* run(s, env); if (r === BREAK) return null; if (r) return r; } } if (on) break; } return null; }
        case 'break': return BREAK; case 'continue': return CONT;
        case 'return': return { ret: n.e ? yield* ev(n.e, env) : N(0) };
        default: throw at(n, 'cannot run that');
      }
    }
    for (const d of ast) if (d.k === 'fn') F.set(d.name, d);
    if (!F.has('loop')) throw new Error('This sketch has no loop()');
    function* main() {
      const g = { m: G, up: null };
      for (const d of ast) if (d.k === 'decl') yield* run(d, g);
      if (F.has('setup')) yield* run(F.get('setup').body, g);
      for (;;) { yield* run(F.get('loop').body, g); yield 1; }        // a pass of loop() counts as 1 ms
    }
    const it = main();
    let wait = 0;
    return {
      get time() { return now; },
      run(ms) {
        const end = now + ms;
        for (;;) {
          if (wait > end - now + 1e-9) { wait -= end - now; now = end; return; }
          now += wait; wait = 0; budget = 0;
          wait = it.next().value;
          if (!(wait > 0)) wait = 0.001;
        }
      }
    };
  }
  const api = { create, parse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ElectriCADSketchRun = api;
})(typeof window !== 'undefined' ? window : globalThis);
