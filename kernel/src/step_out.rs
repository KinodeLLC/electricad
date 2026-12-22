//! Writes solids as STEP (ISO 10303-21, AP214) with true surfaces and curves.
use crate::arrange::{winding, Map};
use crate::math::*;
use crate::solid::{Edge, Shape, Solid};
use crate::surf::Surf;
use std::fmt::Write;

pub struct Part<'a> {
    pub solid: &'a Solid,
    pub name: String,
    pub color: Option<[f64; 3]>,
}
struct Out {
    text: String,
    n: u32,
}
fn num(x: f64) -> String {
    let x = if x.abs() < 1e-12 { 0. } else { x };
    let mut s = format!("{:.10}", x);
    while s.ends_with('0') {
        s.pop();
    }
    s
}
fn refs(l: &[u32]) -> String {
    l.iter().map(|i| format!("#{i}")).collect::<Vec<_>>().join(",")
}
fn quote(s: &str) -> String {
    let mut o = String::from("'");
    for c in s.chars() {
        match c {
            '\'' => o.push_str("''"),
            '\\' => o.push_str("\\\\"),
            ' '..='~' => o.push(c),
            _ => {
                let mut b = [0u16; 2];
                o.push_str("\\X2\\");
                for u in c.encode_utf16(&mut b) {
                    let _ = write!(o, "{u:04X}");
                }
                o.push_str("\\X0\\");
            }
        }
    }
    o.push('\'');
    o
}
impl Out {
    fn put(&mut self, s: String) -> u32 {
        self.n += 1;
        let _ = writeln!(self.text, "#{}={};", self.n, s);
        self.n
    }
    fn point(&mut self, p: V3) -> u32 {
        self.put(format!("CARTESIAN_POINT('',({},{},{}))", num(p.x), num(p.y), num(p.z)))
    }
    fn dir(&mut self, p: V3) -> u32 {
        self.put(format!("DIRECTION('',({},{},{}))", num(p.x), num(p.y), num(p.z)))
    }
    fn place(&mut self, o: V3, z: V3, x: V3) -> u32 {
        let l = [self.point(o), self.dir(z), self.dir(x)];
        self.put(format!("AXIS2_PLACEMENT_3D('',{})", refs(&l)))
    }
    fn line(&mut self, a: V3, b: V3) -> u32 {
        let d = self.dir((b - a).unit());
        let w = self.put(format!("VECTOR('',#{d},1.)"));
        let p = self.point(a);
        self.put(format!("LINE('',#{p},#{w})"))
    }
    /// A cubic through the points with the given directions at each of them.
    fn cubic(&mut self, p: &[V3], t: &[V3]) -> u32 {
        let mut c = vec![self.point(p[0])];
        let mut knots = vec![0.];
        for i in 0..p.len() - 1 {
            let l = (p[i + 1] - p[i]).len();
            // handles that match a circular arc between these directions
            let turn = t[i].cross(t[i + 1]).len().atan2(t[i].dot(t[i + 1]));
            let h = if turn > 1e-4 { 2. / 3. * (turn / 4.).tan() / (turn / 2.).sin() * l } else { l / 3. };
            c.push(self.point(p[i] + t[i] * h));
            c.push(self.point(p[i + 1] - t[i + 1] * h));
            c.push(self.point(p[i + 1]));
            knots.push(knots[i] + l);
        }
        let many: Vec<String> =
            (0..knots.len()).map(|i| if i == 0 || i == knots.len() - 1 { "4".into() } else { "3".into() }).collect();
        let ks: Vec<String> = knots.iter().map(|k| num(*k)).collect();
        self.put(format!(
            "B_SPLINE_CURVE_WITH_KNOTS('',3,({}),.UNSPECIFIED.,.F.,.F.,({}),({}),.UNSPECIFIED.)",
            refs(&c),
            many.join(","),
            ks.join(",")
        ))
    }
}

pub fn write(parts: &[Part], stamp: &str) -> Result<String, String> {
    let mut o = Out { text: String::new(), n: 0 };
    let app = o.put("APPLICATION_CONTEXT('core data for automotive mechanical design processes')".into());
    o.put(format!(
        "APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#{app})"
    ));
    let pc = o.put(format!("PRODUCT_CONTEXT('',#{app},'mechanical')"));
    let dc = o.put(format!("PRODUCT_DEFINITION_CONTEXT('part definition',#{app},'design')"));
    let mm = o.put("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))".into());
    let rad = o.put("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))".into());
    let sr = o.put("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())".into());
    let un = o.put(format!("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-04),#{mm},'distance_accuracy_value','')"));
    let cx = o.put(format!(
        "(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#{un}))\
         GLOBAL_UNIT_ASSIGNED_CONTEXT((#{mm},#{rad},#{sr}))REPRESENTATION_CONTEXT('',''))"
    ));
    let mut styles = vec![];
    for p in parts {
        let origin = o.place(ZERO, v(0., 0., 1.), v(1., 0., 0.));
        let bodies = solids(&mut o, p.solid)?;
        let name = quote(&p.name);
        let mut items = vec![origin];
        items.extend(&bodies);
        let rep = o.put(format!("ADVANCED_BREP_SHAPE_REPRESENTATION({name},({}),#{cx})", refs(&items)));
        let pr = o.put(format!("PRODUCT({name},{name},'',(#{pc}))"));
        o.put(format!("PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#{pr}))"));
        let f = o.put(format!("PRODUCT_DEFINITION_FORMATION('','',#{pr})"));
        let d = o.put(format!("PRODUCT_DEFINITION('design','',#{f},#{dc})"));
        let s = o.put(format!("PRODUCT_DEFINITION_SHAPE('','',#{d})"));
        o.put(format!("SHAPE_DEFINITION_REPRESENTATION(#{s},#{rep})"));
        if let Some(c) = p.color {
            let c = o.put(format!("COLOUR_RGB('',{},{},{})", num(c[0]), num(c[1]), num(c[2])));
            let a = o.put(format!("FILL_AREA_STYLE_COLOUR('',#{c})"));
            let a = o.put(format!("FILL_AREA_STYLE('',(#{a}))"));
            let a = o.put(format!("SURFACE_STYLE_FILL_AREA(#{a})"));
            let a = o.put(format!("SURFACE_SIDE_STYLE('',(#{a}))"));
            let a = o.put(format!("SURFACE_STYLE_USAGE(.BOTH.,#{a})"));
            let a = o.put(format!("PRESENTATION_STYLE_ASSIGNMENT((#{a}))"));
            for b in &bodies {
                styles.push(o.put(format!("STYLED_ITEM('color',(#{a}),#{b})")));
            }
        }
    }
    if !styles.is_empty() {
        o.put(format!("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',({}),#{cx})", refs(&styles)));
    }
    let title = quote(parts.first().map_or("part", |p| &p.name));
    Ok(format!(
        "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ElectriCAD model'),'2;1');\n\
         FILE_NAME({title},{},(''),(''),'','ElectriCAD','');\n\
         FILE_SCHEMA(('AUTOMOTIVE_DESIGN {{ 1 0 10303 214 1 1 1 1 }}'));\nENDSEC;\nDATA;\n{}ENDSEC;\nEND-ISO-10303-21;\n",
        quote(stamp),
        o.text
    ))
}

/// Splits a solid into bodies, each with the hollows inside it.
pub fn bodies(s: &Solid, side: &[[u32; 3]]) -> Vec<(u32, Vec<u32>)> {
    let (body, n) = s.bodies(side);
    let mut one: Vec<Solid> = vec![Solid::default(); n];
    for (i, b) in body.iter().enumerate() {
        one[*b as usize].t.push(s.t[i]);
    }
    let mut size = vec![0.; n];
    for (i, o) in one.iter_mut().enumerate() {
        o.v = s.v.clone();
        size[i] = o.volume6();
    }
    let mut out: Vec<(u32, Vec<u32>)> = (0..n as u32).filter(|i| size[*i as usize] > 0.).map(|i| (i, vec![])).collect();
    for i in 0..n {
        if size[i] > 0. {
            continue;
        }
        let p = s.v[one[i].t[0][0] as usize];
        let home = out
            .iter()
            .enumerate()
            .filter(|(_, b)| winding(&one[b.0 as usize], p, &[]) > 0.5)
            .min_by(|a, b| size[a.1 .0 as usize].total_cmp(&size[b.1 .0 as usize]))
            .map(|x| x.0);
        if let Some(h) = home {
            out[h].1.push(i as u32);
        }
    }
    out
}

fn solids(o: &mut Out, s: &Solid) -> Result<Vec<u32>, String> {
    let side = s.sides();
    let (face, count) = s.faces(&side);
    let edges = s.edges(&side, &face);
    let (body, _) = s.bodies(&side);
    let mut first = vec![usize::MAX; count];
    let mut tris: Vec<Vec<usize>> = vec![vec![]; count];
    for (i, f) in face.iter().enumerate() {
        first[*f as usize] = first[*f as usize].min(i);
        tris[*f as usize].push(i);
    }
    let mut vert: Map<u32, u32> = Default::default();
    let mut seg: Map<(u32, u32), u32> = Default::default();
    let mut round: Map<u32, Vec<(u32, bool)>> = Default::default();
    let mut corner = |o: &mut Out, x: u32| -> u32 {
        *vert.entry(x).or_insert_with(|| {
            let p = o.point(s.v[x as usize]);
            o.put(format!("VERTEX_POINT('',#{p})"))
        })
    };
    let surf = |f: u32| s.s[s.f[first[f as usize]] as usize];
    // a face without a formula is written triangle by triangle, so its edges
    // have to be straight pieces on both sides
    let mut curve = vec![0; edges.len()];
    let mut straight = |o: &mut Out, a: u32, b: u32, corner: &mut dyn FnMut(&mut Out, u32) -> u32| -> (u32, bool) {
        let k = (a.min(b), a.max(b));
        let e = *seg.entry(k).or_insert_with(|| {
            let (p, q) = (corner(o, k.0), corner(o, k.1));
            let l = o.line(s.v[k.0 as usize], s.v[k.1 as usize]);
            o.put(format!("EDGE_CURVE('',#{p},#{q},#{l},.T.)"))
        });
        (e, a < b)
    };
    for (i, e) in edges.iter().enumerate() {
        for f in e.faces {
            round.entry(f).or_default().push((i as u32, f == e.faces[0]));
        }
        if e.faces.iter().any(|f| surf(*f).is_free()) {
            continue;
        }
        let (a, b) = (e.path[0], e.path[e.path.len() - 1]);
        let c = edge_curve(o, s, e, [surf(e.faces[0]), surf(e.faces[1])]);
        let (p, q) = (corner(o, a), corner(o, b));
        curve[i] = o.put(format!("EDGE_CURVE('',#{p},#{q},#{c},.T.)"));
    }
    let mut made: Vec<Vec<u32>> = vec![vec![]; count];
    for f in 0..count {
        let q = surf(f as u32);
        if q.is_free() {
            for &i in &tris[f] {
                let t = s.t[i];
                let mut l = vec![];
                for j in 0..3 {
                    let (e, up) = straight(o, t[j], t[(j + 1) % 3], &mut corner);
                    l.push(o.put(format!("ORIENTED_EDGE('',*,*,#{e},.{}.)", if up { 'T' } else { 'F' })));
                }
                let l = o.put(format!("EDGE_LOOP('',({}))", refs(&l)));
                let b = o.put(format!("FACE_OUTER_BOUND('',#{l},.T.)"));
                let n = s.normal(i).unit();
                let a = o.place(s.v[t[0] as usize], n, (s.v[t[1] as usize] - s.v[t[0] as usize]).unit());
                let p = o.put(format!("PLANE('',#{a})"));
                made[f].push(o.put(format!("ADVANCED_FACE('',(#{b}),#{p},.T.)")));
            }
            continue;
        }
        let i = first[f];
        let t = s.t[i].map(|x| s.v[x as usize]);
        let mid = (t[0] + t[1] + t[2]) * (1. / 3.);
        let out = q.dist(mid).unwrap().1.dot(s.normal(i)) > 0.;
        let sf = surface(o, s, &q, &tris[f]);
        let mut bounds = vec![];
        let mut left = round.remove(&(f as u32)).unwrap_or_default();
        let ends = |(e, up): (u32, bool)| {
            let p = &edges[e as usize].path;
            if up {
                (p[0], p[p.len() - 1])
            } else {
                (p[p.len() - 1], p[0])
            }
        };
        while let Some(h) = left.pop() {
            let mut list = vec![h];
            let (start, mut end) = ends(h);
            while end != start {
                let k = left.iter().position(|x| ends(*x).0 == end).ok_or("a face outline does not close")?;
                let n = left.swap_remove(k);
                end = ends(n).1;
                list.push(n);
            }
            let mut l = vec![];
            for (e, up) in list {
                if curve[e as usize] != 0 {
                    l.push((curve[e as usize], up));
                } else {
                    let mut p = edges[e as usize].path.clone();
                    if !up {
                        p.reverse();
                    }
                    for w in p.windows(2) {
                        l.push(straight(o, w[0], w[1], &mut corner));
                    }
                }
            }
            bounds.push(edge_loop(o, &l));
        }
        if bounds.is_empty() {
            bounds.push(seams(o, &q)?);
        }
        let b: Vec<u32> = bounds.iter().map(|l| o.put(format!("FACE_BOUND('',#{l},.T.)"))).collect();
        made[f].push(o.put(format!("ADVANCED_FACE('',({}),#{sf},.{}.)", refs(&b), if out { 'T' } else { 'F' })));
    }
    let mut result = vec![];
    for (b, holes) in bodies(s, &side) {
        let shell = |o: &mut Out, b: u32| {
            let l: Vec<u32> = (0..count).filter(|f| body[first[*f]] == b).flat_map(|f| made[f].clone()).collect();
            o.put(format!("CLOSED_SHELL('',({}))", refs(&l)))
        };
        let main = shell(o, b);
        if holes.is_empty() {
            result.push(o.put(format!("MANIFOLD_SOLID_BREP('',#{main})")));
        } else {
            let l: Vec<u32> = holes
                .iter()
                .map(|h| {
                    let h = shell(o, *h);
                    o.put(format!("ORIENTED_CLOSED_SHELL('',*,#{h},.T.)"))
                })
                .collect();
            result.push(o.put(format!("BREP_WITH_VOIDS('',#{main},({}))", refs(&l))));
        }
    }
    Ok(result)
}
fn edge_loop(o: &mut Out, l: &[(u32, bool)]) -> u32 {
    let l: Vec<u32> =
        l.iter().map(|(e, up)| o.put(format!("ORIENTED_EDGE('',*,*,#{e},.{}.)", if *up { 'T' } else { 'F' }))).collect();
    o.put(format!("EDGE_LOOP('',({}))", refs(&l)))
}
/// Whole spheres and rings have no edges, but the format wants an outline.
fn seams(o: &mut Out, q: &Surf) -> Result<u32, String> {
    let (x, z) = (v(1., 0., 0.), v(0., 0., 1.));
    let vert = |o: &mut Out, p: V3| {
        let p = o.point(p);
        o.put(format!("VERTEX_POINT('',#{p})"))
    };
    let circle = |o: &mut Out, c: V3, n: V3, to: V3, r: f64| {
        let a = o.place(c, n, to);
        o.put(format!("CIRCLE('',#{a},{})", num(r)))
    };
    match *q {
        Surf::Sphere { o: c, r } => {
            let (a, b) = (vert(o, c - z * r), vert(o, c + z * r));
            let k = circle(o, c, v(0., -1., 0.), -z, r);
            let e = o.put(format!("EDGE_CURVE('',#{a},#{b},#{k},.T.)"));
            Ok(edge_loop(o, &[(e, true), (e, false)]))
        }
        Surf::Torus { o: c, a, big, r } => {
            let x = if a.cross(x).len() > 0.1 { (x - a * a.dot(x)).unit() } else { a.any_perp() };
            let p = vert(o, c + x * (big + r));
            let k = circle(o, c, a, x, big + r);
            let m = circle(o, c + x * big, x.cross(a), x, r);
            let e = o.put(format!("EDGE_CURVE('',#{p},#{p},#{k},.T.)"));
            let f = o.put(format!("EDGE_CURVE('',#{p},#{p},#{m},.T.)"));
            Ok(edge_loop(o, &[(e, true), (f, true), (e, false), (f, false)]))
        }
        _ => Err("a face has no outline".into()),
    }
}
fn surface(o: &mut Out, s: &Solid, q: &Surf, tris: &[usize]) -> u32 {
    let side = |a: V3| {
        let x = v(1., 0., 0.);
        if a.cross(x).len() > 0.1 {
            (x - a * a.dot(x)).unit()
        } else {
            a.any_perp()
        }
    };
    match *q {
        Surf::Plane { n, d } => {
            let a = o.place(n * d, n, side(n));
            o.put(format!("PLANE('',#{a})"))
        }
        Surf::Cyl { o: c, a, r } => {
            let p = o.place(c, a, side(a));
            o.put(format!("CYLINDRICAL_SURFACE('',#{p},{})", num(r)))
        }
        Surf::Cone { o: c, a, s: sn, c: cs } => {
            let far = tris.iter().flat_map(|i| s.t[*i]).map(|x| (s.v[x as usize] - c).dot(a)).fold(0f64, f64::max);
            let p = o.place(c + a * far, a, side(a));
            o.put(format!("CONICAL_SURFACE('',#{p},{},{})", num(far * sn / cs), num(sn.atan2(cs))))
        }
        Surf::Sphere { o: c, r } => {
            let p = o.place(c, v(0., 0., 1.), v(1., 0., 0.));
            o.put(format!("SPHERICAL_SURFACE('',#{p},{})", num(r)))
        }
        Surf::Torus { o: c, a, big, r } => {
            let p = o.place(c, a, side(a));
            o.put(format!("TOROIDAL_SURFACE('',#{p},{},{})", num(big), num(r)))
        }
        Surf::Free(_) => 0,
    }
}
fn edge_curve(o: &mut Out, s: &Solid, e: &Edge, q: [Surf; 2]) -> u32 {
    let p: Vec<V3> = e.path.iter().map(|x| s.v[*x as usize]).collect();
    match e.shape {
        Shape::Line => o.line(p[0], p[p.len() - 1]),
        Shape::Circle { o: c, a, r } => {
            let up = (p[0] - c).cross(p[1] - c).dot(a) > 0.;
            let x = p[0] - c;
            let x = (x - a * x.dot(a)).unit();
            let l = o.place(c, if up { a } else { -a }, x);
            o.put(format!("CIRCLE('',#{l},{})", num(r)))
        }
        Shape::Curve => {
            let n = p.len();
            let t: Vec<V3> = (0..n)
                .map(|i| {
                    let (a, b) = if e.closed && (i == 0 || i == n - 1) {
                        (p[n - 2], p[1])
                    } else {
                        (p[i.max(1) - 1], p[(i + 1).min(n - 1)])
                    };
                    let way = (b - a).unit();
                    let g = [0, 1].map(|k| q[k].dist(p[i]).map_or(ZERO, |d| d.1));
                    let t = g[0].cross(g[1]);
                    if t.len() < 0.02 {
                        way
                    } else if t.dot(way) < 0. {
                        -t.unit()
                    } else {
                        t.unit()
                    }
                })
                .collect();
            o.cubic(&p, &t)
        }
    }
}
