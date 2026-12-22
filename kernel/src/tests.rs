use crate::arrange::Op;
use crate::make::*;
use crate::math::*;
use crate::measure::*;
use crate::ops::combine;
use crate::solid::Solid;
use std::f64::consts::{PI, TAU};

fn mv(s: &Solid, x: f64, y: f64, z: f64) -> Solid {
    s.moved(&Xf::moved(v(x, y, z)))
}
fn sound(s: &Solid) {
    assert!(s.is_closed());
    assert!(s.volume6() > 0.);
}
fn near(a: f64, b: f64, rel: f64) {
    assert!((a - b).abs() <= rel * b.abs().max(1e-9), "{a} is not close to {b}");
}
fn count(s: &Solid) -> (usize, usize, usize) {
    let side = s.sides();
    let (f, n) = s.faces(&side);
    (n, s.edges(&side, &f).len(), s.bodies(&side).1)
}

#[test]
fn basic_shapes() {
    let b = block(10., 20., 30.).unwrap();
    sound(&b);
    assert_eq!(count(&b), (6, 12, 1));
    near(mass(&b).volume, 6000., 1e-12);
    let c = cylinder(5., 10.).unwrap();
    sound(&c);
    assert_eq!(count(&c), (3, 2, 1));
    near(mass(&c).volume, PI * 250., 1e-6);
    near(mass(&c).area, PI * 150., 1e-6);
    let s = sphere(7.).unwrap();
    sound(&s);
    near(mass(&s).volume, 4. / 3. * PI * 343., 1e-5);
    let k = cone(5., 2., 9.).unwrap();
    sound(&k);
    near(mass(&k).volume, PI * 9. / 3. * (25. + 10. + 4.), 1e-6);
    let k = cone(5., 0., 9.).unwrap();
    sound(&k);
    near(mass(&k).volume, PI * 9. / 3. * 25., 1e-4);
}

#[test]
fn flush_boxes() {
    let a = block(10., 10., 10.).unwrap();
    let f = combine(&a, &mv(&a, 10., 0., 0.), Op::Fuse).unwrap();
    sound(&f);
    assert_eq!((count(&f), f.t.len()), ((6, 12, 1), 12));
    near(mass(&f).volume, 2000., 1e-12);
    let c = combine(&a, &mv(&a, 5., 0., 0.), Op::Cut).unwrap();
    assert_eq!((count(&c), c.t.len()), ((6, 12, 1), 12));
    near(mass(&c).volume, 500., 1e-12);
    let i = combine(&a, &mv(&a, 3., 4., 5.), Op::Common).unwrap();
    near(mass(&i).volume, 7. * 6. * 5., 1e-12);
    assert!(combine(&a, &a, Op::Cut).unwrap().t.is_empty());
    let same = combine(&a, &a, Op::Fuse).unwrap();
    assert_eq!(count(&same), (6, 12, 1));
    // touching along an edge only: two bodies that stay apart
    let e = combine(&a, &mv(&a, 10., 10., 0.), Op::Fuse).unwrap();
    sound(&e);
    near(mass(&e).volume, 2000., 1e-12);
}

#[test]
fn hole_and_cross() {
    let a = block(20., 20., 10.).unwrap();
    let c = cylinder(4., 30.).unwrap();
    let h = combine(&a, &mv(&c, 0., 0., -10.), Op::Cut).unwrap();
    sound(&h);
    assert_eq!(count(&h), (7, 14, 1));
    near(mass(&h).volume, 4000. - PI * 160., 1e-6);
    // a blind hole that ends flush, and one drilled twice
    let again = combine(&h, &mv(&c, 0., 0., -10.), Op::Cut).unwrap();
    assert_eq!(count(&again), (7, 14, 1));
    let plug = combine(&h, &cylinder(4., 10.).unwrap(), Op::Fuse).unwrap();
    assert_eq!(count(&plug), (6, 12, 1));
    // two equal cylinders crossing: the Steinmetz solid, 16/3 r³
    let x = mv(&cylinder(5., 40.).unwrap(), 0., 0., -20.);
    let y = x.moved(&Xf::turned(90., v(1., 0., 0.), ZERO));
    let st = combine(&x, &y, Op::Common).unwrap();
    sound(&st);
    near(mass(&st).volume, 16. / 3. * 125., 2e-4);
}

#[test]
fn slanted_flush() {
    for (deg, axis) in [(17., v(1., 2., 3.)), (33.3, v(0., 0., 1.)), (71., v(-1., 0.3, 0.2))] {
        let t = Xf::turned(deg, axis, v(3., 1., 2.));
        let a = block(10., 10., 10.).unwrap();
        let b = mv(&a, 10., 0., 0.);
        let f = combine(&a.moved(&t), &b.moved(&t), Op::Fuse).unwrap();
        sound(&f);
        assert_eq!(count(&f), (6, 12, 1), "turn {deg}");
        let c = combine(&a.moved(&t), &mv(&a, 5., 5., 5.).moved(&t), Op::Cut).unwrap();
        sound(&c);
        assert_eq!(count(&c), (9, 21, 1), "turn {deg}");
        near(mass(&c).volume, 875., 1e-6);
        let g = combine(&a.moved(&t), &mv(&a, 0., 0., 10.).moved(&t), Op::Fuse).unwrap();
        let g = combine(&g, &b.moved(&t), Op::Fuse).unwrap();
        sound(&g);
        assert_eq!(count(&g).0, 8, "turn {deg}");
        near(mass(&g).volume, 3000., 1e-6);
    }
}

#[test]
fn many_random() {
    // inclusion and exclusion must balance for any pair of solids
    let mut seed = 12345u64;
    let mut rnd = || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) as f64 / (1u64 << 31) as f64
    };
    for n in 0..200 {
        let mut one = || {
            let (p, q, r) = (2. + 8. * rnd(), 2. + 8. * rnd(), 2. + 8. * rnd());
            let s = match (rnd() * 4.) as u32 {
                0 => block(p, q, r),
                1 => cylinder(p, q),
                2 => sphere(p),
                _ => cone(p, q, r),
            }
            .unwrap();
            let s = if rnd() < 0.5 {
                s
            } else {
                s.moved(&Xf::turned(360. * rnd(), v(rnd() - 0.5, rnd() - 0.5, rnd() + 0.1), ZERO))
            };
            let k = |x: f64| if n % 2 == 0 { (x * 10.).round() - 5. } else { x * 10. - 5. };
            mv(&s, k(rnd()), k(rnd()), k(rnd()))
        };
        let (a, b) = (one(), one());
        let vol = |s: &Solid| s.volume6() / 6.;
        let r = [Op::Fuse, Op::Cut, Op::Common].map(|o| {
            let s = combine(&a, &b, o).unwrap_or_else(|e| panic!("pair {n} {o:?}: {e}"));
            assert!(s.t.is_empty() || s.is_closed(), "pair {n} {o:?} open");
            s
        });
        let (u, d, i) = (vol(&r[0]), vol(&r[1]), vol(&r[2]));
        assert!((u + i - vol(&a) - vol(&b)).abs() < 2e-3 * (1. + u), "pair {n}: {u} {i} {} {}", vol(&a), vol(&b));
        assert!((d + i - vol(&a)).abs() < 2e-3 * (1. + u), "pair {n} cut");
    }
}

#[test]
fn outlines() {
    let slot = Profile {
        outer: Loop::Pts(vec![[-10., -5., 0.], [10., -5., 1.], [10., 5., 0.], [-10., 5., 1.]]),
        holes: vec![Loop::Circle { c: [0., 0.], r: 2. }],
    };
    let s = extrude(&slot, 3.).unwrap();
    sound(&s);
    near(mass(&s).volume, 3. * (200. + PI * 25. - PI * 4.), 1e-6);
    assert_eq!(count(&s), (7, 14, 1));
    let ring = Profile { outer: Loop::Circle { c: [10., 0.], r: 3. }, holes: vec![Loop::Circle { c: [10., 0.], r: 1. }] };
    let t = revolve(&ring, 360.).unwrap();
    sound(&t);
    near(mass(&t).volume, 2. * PI * 10. * PI * 8., 1e-5);
    let q = revolve(&ring, 90.).unwrap();
    sound(&q);
    near(mass(&q).volume, 0.5 * PI * 10. * PI * 8., 1e-5);
    let w = sweep(&slot, &[ZERO, v(0., 0., 30.), v(40., 0., 30.), v(40., 40., 30.)]).unwrap();
    sound(&w);
    near(mass(&w).volume, 110. * (200. + PI * 21.), 1e-3);
    let l = loft(&[(rect(10., 10.), 0.), (rect(4., 4.), 6.)]).unwrap();
    sound(&l);
    near(mass(&l).volume, 6. / 3. * (100. + 16. + 40.), 1e-9);
    let round = Profile { outer: Loop::Circle { c: [0., 0.], r: 5. }, holes: vec![] };
    sound(&loft(&[(rect(10., 10.), 0.), (round, 6.)]).unwrap());
    let bow = Profile { outer: Loop::Pts(vec![[0., 0., 0.], [10., 10., 0.], [10., 0., 0.], [0., 12., 0.]]), holes: vec![] };
    assert!(extrude(&bow, 1.).is_err());
    // overlapping holes fall back to cutting one at a time
    let two = Profile {
        outer: rect(20., 20.).outer,
        holes: vec![Loop::Circle { c: [0., 0.], r: 3. }, Loop::Circle { c: [4., 0.], r: 3. }],
    };
    sound(&extrude(&two, 2.).unwrap());
}

use crate::blend::blend;
use crate::shell::shell;
use crate::solid::Shape;
fn find(s: &Solid, f: impl Fn(V3, &Shape) -> bool) -> Vec<u32> {
    let side = s.sides();
    let e = s.edges(&side, &s.faces(&side).0);
    (0..e.len() as u32).filter(|i| f(middle(s, &e[*i as usize]), &e[*i as usize].shape)).collect()
}

#[test]
fn fillets_on_a_box() {
    let b = block(20., 20., 10.).unwrap();
    let q = 1. - PI / 4.; // what a unit fillet removes per unit length
    let one = find(&b, |m, _| m.x == 10. && m.y == 10.);
    let f = blend(&b, &one, 3., true).unwrap();
    sound(&f);
    assert_eq!(count(&f), (7, 15, 1));
    near(mass(&f).volume, 4000. - 9. * q * 10., 1e-6);
    // round the uprights, then the whole top rim in one go
    let up = find(&b, |m, _| m.z == 5.);
    let f = blend(&b, &up, 3., true).unwrap();
    assert_eq!(count(&f), (10, 24, 1));
    let rim = find(&f, |m, _| m.z == 10. && m.x == 10.);
    assert_eq!(rim.len(), 1);
    let g = blend(&f, &rim, 1., true).unwrap();
    sound(&g);
    assert_eq!(count(&g).0, 18);
    // straight runs, plus corners swept at the sliver's centroid
    let hug = (5. / 6. - PI / 4.) / q; // centroid distance from the outer wall
    near(mass(&g).volume, mass(&f).volume - q * (56. + 2. * PI * (3. - hug)), 1e-6);
    // all twelve edges with ball corners
    let all: Vec<u32> = (0..12).collect();
    let h = blend(&b, &all, 2., true).unwrap();
    sound(&h);
    assert_eq!(count(&h), (26, 48, 1));
    let want = 16. * 16. * 6. + 2. * (2. * 16. * 16. + 4. * 16. * 6.) + PI * (16. + 16. + 6.) * 4. + 4. / 3. * PI * 8.;
    near(mass(&h).volume, want, 1e-5);
    // a square rim meets in mitres
    let rim = find(&b, |m, _| m.z == 10.);
    let k = blend(&b, &rim, 1., false).unwrap();
    sound(&k);
    assert_eq!(count(&k), (10, 20, 1));
    near(mass(&k).volume, 3600. + (400. + 324. + 360.) / 3., 1e-6);
    sound(&blend(&b, &rim, 1., true).unwrap());
    assert!(blend(&b, &one, 25., true).is_err());
}

#[test]
fn fillets_on_curves() {
    let c = cylinder(10., 10.).unwrap();
    let top = find(&c, |m, _| m.z == 10.);
    let f = blend(&c, &top, 2., true).unwrap();
    sound(&f);
    assert_eq!(count(&f), (4, 3, 1));
    let q = 1. - PI / 4.;
    let hug = 2. * (5. / 6. - PI / 4.) / q;
    near(mass(&f).volume, PI * 1000. - 4. * q * 2. * PI * (10. - hug), 1e-5);
    let k = blend(&c, &top, 2., false).unwrap();
    sound(&k);
    near(mass(&k).volume, PI * (800. + 2. / 3. * (100. + 80. + 64.)), 1e-6);
    // the inside corner where a post meets a plate
    let p = combine(&block(40., 40., 5.).unwrap(), &mv(&c, 0., 0., 5.), Op::Fuse).unwrap();
    let foot = find(&p, |m, s| m.z == 5. && matches!(s, Shape::Circle { .. }));
    assert_eq!(foot.len(), 1);
    let g = blend(&p, &foot, 3., true).unwrap();
    sound(&g);
    near(mass(&g).volume, mass(&p).volume + 9. * q * 2. * PI * (10. + 1.5 * hug), 1e-5);
    // a rim with a slanted cut, where no simple surface fits
    let cut = mv(&block(60., 60., 30.).unwrap(), 0., 0., 5.).moved(&Xf::turned(20., v(1., 0., 0.), v(0., 0., 5.)));
    let e = combine(&c, &cut, Op::Cut).unwrap();
    let rim = find(&e, |m, _| m.z > 1.);
    let r = blend(&e, &rim, 1., true).unwrap();
    sound(&r);
    assert!(mass(&r).volume < mass(&e).volume);
}

#[test]
fn step_corner() {
    // an L-shaped rim: outside corners, one inside corner and mitres
    let l = Profile {
        outer: Loop::Pts(vec![[0., 0., 0.], [20., 0., 0.], [20., 10., 0.], [10., 10., 0.], [10., 20., 0.], [0., 20., 0.]]),
        holes: vec![],
    };
    let s = extrude(&l, 10.).unwrap();
    let rim = find(&s, |m, _| m.z == 10.);
    let k = blend(&s, &rim, 1., false).unwrap();
    sound(&k);
    assert_eq!(count(&k), (14, 30, 1));
    // each layer is the L moved in by x: 300 - 80x + 4x², averaged over the chamfer
    near(mass(&k).volume, 2700. + 300. - 40. + 4. / 3., 1e-6);
    sound(&blend(&s, &rim, 1., true).unwrap());
    let inner = find(&s, |m, _| m.x == 10. && m.y == 10.);
    let f = blend(&s, &inner, 2., true).unwrap();
    sound(&f);
    near(mass(&f).volume, 3000. + 4. * (1. - PI / 4.) * 10., 1e-6);
    assert_eq!(count(&f).0, 9);
}

#[test]
fn hollow() {
    let b = block(20., 30., 10.).unwrap();
    let top = |s: &Solid| {
        let side = s.sides();
        let f = s.faces(&side).0;
        let i = (0..s.t.len()).find(|i| s.normal(*i).unit().z > 0.99).unwrap();
        f[i]
    };
    let s = shell(&b, &[top(&b)], 2.).unwrap();
    sound(&s);
    assert_eq!(count(&s), (11, 24, 1));
    near(mass(&s).volume, 6000. - 16. * 26. * 8., 1e-9);
    let sealed = shell(&b, &[], 2.).unwrap();
    near(mass(&sealed).volume, 6000. - 16. * 26. * 6., 1e-9);
    let up = find(&b, |m, _| m.z == 5.);
    for r in [1.2, 5.] {
        let f = blend(&b, &up, r, true).unwrap();
        let low = find(&f, |m, _| m.z == 0.);
        let f = blend(&f, &low, 1., true).unwrap();
        let s = shell(&f, &[top(&f)], 2.).unwrap();
        sound(&s);
        let gap = if r > 2. { (4. - PI) * 9. } else { 0. };
        near(mass(&s).volume, mass(&f).volume - (16. * 26. - gap) * 8., 1e-5);
    }
    assert!(shell(&b, &[top(&b)], 12.).is_err());
    let c = cylinder(10., 20.).unwrap();
    let s = shell(&c, &[top(&c)], 1.5).unwrap();
    near(mass(&s).volume, PI * (2000. - 8.5 * 8.5 * 18.5), 1e-6);
}

fn there_and_back(s: &Solid) -> Solid {
    let p = crate::step_out::Part { solid: s, name: "it's a part".into(), color: Some([1., 0.5, 0.]) };
    let t = crate::step_out::write(&[p], "2026-01-01T00:00:00").unwrap();
    let r = crate::step_in::read(t.as_bytes()).unwrap_or_else(|e| panic!("{e} {:?}", s.s));
    sound(&r);
    near(mass(&r).volume, mass(s).volume, 2e-5);
    near(mass(&r).area, mass(s).area, 1e-4);
    assert_eq!(count(&r), count(s));
    r
}

#[test]
fn step_round_trip() {
    let b = block(20., 20., 10.).unwrap();
    there_and_back(&b);
    there_and_back(&cylinder(5., 9.).unwrap());
    there_and_back(&sphere(5.).unwrap());
    there_and_back(&cone(5., 2., 9.).unwrap());
    there_and_back(&cone(5., 0., 9.).unwrap());
    let all: Vec<u32> = (0..12).collect();
    there_and_back(&blend(&b, &all, 2., true).unwrap());
    let ring = Profile { outer: Loop::Circle { c: [10., 0.], r: 3. }, holes: vec![] };
    there_and_back(&revolve(&ring, 360.).unwrap());
    there_and_back(&revolve(&ring, 120.).unwrap());
    let c = cylinder(8., 10.).unwrap();
    let top = find(&c, |m, _| m.z == 10.);
    there_and_back(&blend(&c, &top, 2., true).unwrap());
    let x = mv(&cylinder(3., 40.).unwrap(), 0., 0., -20.).moved(&Xf::turned(90., v(1., 0., 0.), v(0., 0., 5.)));
    there_and_back(&combine(&c, &mv(&x, 0., 0., 0.), Op::Cut).unwrap());
    there_and_back(&shell(&b, &[], 2.).unwrap());
    let cap = combine(&sphere(5.).unwrap(), &mv(&block(20., 20., 20.).unwrap(), 0., 0., 7.), Op::Cut).unwrap();
    there_and_back(&cap);
}

#[test]
fn countersink_shares_its_circle() {
    let down = |s: Solid| s.moved(&Xf::moved(v(0., 0., -0.5)));
    let (big, small) = (2.95, 1.7);
    let hole = down(cylinder(small, 11.).unwrap());
    let rim = combine(&cone(big, small, big - small).unwrap(), &down(cylinder(big, 0.5).unwrap()), Op::Fuse).unwrap();
    let all = combine(&hole, &rim, Op::Fuse).unwrap();
    assert_eq!(all.faces(&all.sides()).1, 5);
}

#[test]
fn hollow_with_a_boss_and_a_pocket() {
    // walls are checked point by point: solid means within 1 mm of a kept face
    let at = |s: Solid, x: f64, y: f64, z: f64| s.moved(&Xf::moved(v(x, y, z)));
    let s = block(30., 24., 12.).unwrap();
    let s = combine(&s, &at(sphere(5.).unwrap(), 15., 0., 3.), Op::Cut).unwrap();
    let s = combine(&s, &at(cylinder(4., 6.).unwrap(), -6., 2., 10.), Op::Fuse).unwrap();
    let side = s.sides();
    let (face, _) = s.faces(&side);
    let top = (0..s.t.len()).find(|i| s.normal(*i).unit().z > 0.99 && s.v[s.t[*i][0] as usize].z > 15.9).unwrap();
    let out = crate::shell::shell(&s, &[face[top]], 1.).unwrap();
    let mut x = 1f64;
    let mut r = |a: f64, b: f64| {
        x = (x * 16807.) % 2147483647.;
        a + (b - a) * x / 2147483647.
    };
    for _ in 0..1500 {
        let p = v(r(-15., 15.), r(-12., 12.), r(0., 16.));
        if crate::arrange::winding(&s, p, &[]) < 0.5 {
            continue;
        }
        let kept = (0..s.t.len()).filter(|i| face[*i] != face[top]);
        let near = kept.map(|i| (crate::measure::nearest(p, s.t[i].map(|x| s.v[x as usize])) - p).len()).fold(9e9, f64::min);
        let wall = crate::arrange::winding(&out, p, &[]) > 0.5;
        assert!((near - 1.).abs() < 0.03 || wall == (near < 1.), "{p:?} is {near} from a kept face, wall: {wall}");
    }
}

/// Rounds the edge that runs through m; gives the change in volume
/// and in the number of faces.
fn one_edge(s: &Solid, m: V3, r: f64, round: bool) -> (f64, i32) {
    let side = s.sides();
    let (face, n) = s.faces(&side);
    let off = |e: &crate::solid::Edge| {
        let one = |w: &[u32]| {
            let (a, b) = (s.v[w[0] as usize], s.v[w[1] as usize]);
            let d = b - a;
            (a + d * ((m - a).dot(d) / d.dot(d)).clamp(0., 1.) - m).len()
        };
        e.path.windows(2).map(one).fold(9e9, f64::min)
    };
    let edges = s.edges(&side, &face);
    let k = (0..edges.len()).min_by(|a, b| off(&edges[*a]).total_cmp(&off(&edges[*b]))).unwrap();
    let out = blend(s, &[k as u32], r, round).unwrap();
    sound(&out);
    (mass(&out).volume - mass(s).volume, out.faces(&out.sides()).1 as i32 - n as i32)
}

#[test]
fn chamfer_size_is_the_distance_from_the_edge() {
    // a post of radius 1.5 half sunk into a wall: 1.5 mm is a sixth of a turn
    let wall = block(30., 10., 11.).unwrap();
    let s = combine(&wall, &mv(&cylinder(1.5, 11.).unwrap(), 0., 5., 0.), Op::Fuse).unwrap();
    let (got, faces) = one_edge(&s, v(1.5, 5., 5.5), 1.5, false);
    let bow = 1.125 * (PI / 3. - (PI / 3.).sin());
    near(got, 11. * (1.5 * 1.5 * 0.75_f64.sqrt() / 2. - bow), 2e-4);
    assert_eq!(faces, 1);
}

#[test]
fn fillet_runs_into_a_round_wall() {
    // the edge of a step ends at a round post, beside which it is cut to shape
    let s = combine(&block(30., 10., 6.).unwrap(), &mv(&cylinder(4., 12.).unwrap(), 0., -5., 0.), Op::Fuse).unwrap();
    let (got, faces) = one_edge(&s, v(9., -5., 6.), 1., true);
    // removed: the sliver's section times its length up to the post
    let n = 20000;
    let exact: f64 = (0..n)
        .map(|i| {
            let y = (i as f64 + 0.5) / n as f64;
            let depth = 1. - (1. - (1. - y) * (1. - y)).sqrt();
            (15. - (16. - y * y).sqrt()) * depth / n as f64
        })
        .sum();
    near(-got, exact, 2e-3);
    assert_eq!(faces, 1);
}

#[test]
fn narrow_ledge_is_refused() {
    // a ledge 1 mm wide below a wall has no room for a 1.5 mm chamfer
    let s = combine(&block(20., 10., 6.).unwrap(), &mv(&block(18., 10., 6.).unwrap(), 0., 0., 6.), Op::Fuse).unwrap();
    let side = s.sides();
    let (face, _) = s.faces(&side);
    let on = |x: &u32| (s.v[*x as usize] - v(10., 0., 6.)).cross(v(0., 1., 0.)).len() < 1e-6;
    let k = s.edges(&side, &face).iter().position(|e| e.path.iter().all(on)).unwrap();
    assert!(blend(&s, &[k as u32], 1.5, false).is_err());
    assert!(blend(&s, &[k as u32], 0.8, false).is_ok());
}

#[test]
fn fillet_of_a_nearly_closed_ring() {
    // a post through the rim leaves a gap of 4 mm between the two ends
    let s = combine(&cylinder(13., 8.).unwrap(), &mv(&block(4., 6., 14.).unwrap(), 0., 13., -3.), Op::Fuse).unwrap();
    let (got, faces) = one_edge(&s, v(0., -13., 0.), 1., true);
    // section area times the way its middle travels, less what the post covers
    let n = 4000;
    let exact: f64 = (0..n)
        .map(|i| {
            let x = (i as f64 + 0.5) / n as f64;
            let at: f64 = 12. + x;
            let depth = 1. - (1. - x * x).sqrt();
            depth * at * (TAU - 2. * (2. / at).asin()) / n as f64
        })
        .sum();
    near(-got, exact, 1e-3);
    assert_eq!(faces, 1);
}
