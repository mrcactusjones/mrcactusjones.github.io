// Pill-O-Matic 3000 geometry: the sleeve that slides over a pharmacy vial, the two-colour
// slide-in labels, and the Bambu Studio print plan. No DOM, so it also runs in Node
// (tools/make-stl.mjs uses it to write the base STL). All lengths are millimetres.
//
// Sleeve frame: bottle axis = +Z, the label face points +Y.
// Label frame (as printed): face up (+Z), text reads along +X, the label's top edge is +Y.
import earcut from '../lib/earcut.js';
import { Mesh, PRINTERS, stlBinary, build3MF, makeZip } from '../lib/print3d.js';
import { GLYPHS, KERN } from './glyphs.js';

export { PRINTERS, stlBinary, build3MF, makeZip };

export const DEFAULTS = {
  // shared by sleeves and labels: change these and reprint both
  labelW: 38,        // label width at its back (the wide side of the dovetail)
  labelT: 2.4,       // label body thickness (12 layers at 0.2)
  bevel: 1.2,        // dovetail undercut per side
  slideClear: 0.2,   // side clearance between label and slot
  height: 20,        // sleeve height
  stop: 2,           // solid floor under the slot that the label rests on
  // sleeve only
  bottle: 40,        // bottle outside diameter
  fit: 0.5,          // added to the bottle diameter for the bore
  wall: 1.8,         // ring wall
  floorWall: 1.4,    // material between the bore and the slot floor
  lip: 2.2,          // material beside the slot
  depthClear: 0.2,   // slot depth beyond the label thickness
  grip: 0.15,        // interference of the grip ridge on the slot floor (0 = no ridge)
  boreChamfer: 0.6,  // lead-in chamfer at both ends of the bore
  // label only
  tab: 1.5,          // how far the label sticks up out of the sleeve, to pull it out
  textH: 0.6,        // raised letters (3 layers at 0.2)
  maxCap: 12,        // largest letter height
  margin: 1.2,       // clear border around the letters
  chamfer: 0.8,      // lead-in chamfer on the label's bottom back edge
};

// Defaults overlaid with the given options (blank or non-numeric values are ignored).
export function withDefaults(opt = {}) {
  const o = { ...DEFAULTS };
  for (const [k, v] of Object.entries(opt || {})) if (k in DEFAULTS && v !== '' && v != null && Number.isFinite(+v)) o[k] = +v;
  return o;
}

// ───────────────────────────── mesh building ─────────────────────────────
const area2 = p => { let a = 0; for (let i = 0; i < p.length; i++) { const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length]; a += x0 * y1 - x1 * y0; } return a / 2; };
const ccw = p => (area2(p) < 0 ? p.slice().reverse() : p);
const cw = p => (area2(p) > 0 ? p.slice().reverse() : p);

class Builder {
  constructor() { this.map = new Map(); this.pos = []; this.tri = []; }
  v(x, y, z) {
    const k = `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
    let id = this.map.get(k);
    if (id === undefined) { id = this.pos.length / 3; this.map.set(k, id); this.pos.push(x, y, z); }
    return id;
  }
  // Side walls joining loop `lo` at z0 to loop `hi` at z1 (same length, vertex i to i).
  // A CCW loop gets outward walls, a CW loop (a hole) gets walls facing into the hole.
  wall(lo, z0, hi, z1) {
    const n = lo.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = this.v(lo[i][0], lo[i][1], z0), b = this.v(lo[j][0], lo[j][1], z0);
      const c = this.v(hi[j][0], hi[j][1], z1), d = this.v(hi[i][0], hi[i][1], z1);
      this.tri.push(a, b, c, a, c, d);
    }
  }
  // Flat cap at height z over `outer` minus `holes`, facing +Z if up, else −Z.
  cap(outer, holes, z, up) {
    const pts = [...outer], hi = [];
    for (const h of holes) { hi.push(pts.length); pts.push(...h); }
    const tris = earcut(pts.flat(), hi.length ? hi : null);
    for (const [a, b, c] of fixTJunctions(tris, pts)) {
      const s = (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
      const [p, q, r] = (s > 0) === up ? [a, b, c] : [a, c, b];
      this.tri.push(this.v(pts[p][0], pts[p][1], z), this.v(pts[q][0], pts[q][1], z), this.v(pts[r][0], pts[r][1], z));
    }
  }
  face(...ids) { for (let i = 1; i + 1 < ids.length; i++) this.tri.push(ids[0], ids[i], ids[i + 1]); }
  // A shape (CCW outer + CW holes) extruded from z0 to z1.
  extrude(shape, z0, z1) {
    const outer = ccw(shape.outer), holes = shape.holes.map(cw);
    this.wall(outer, z0, outer, z1);
    for (const h of holes) this.wall(h, z0, h, z1);
    this.cap(outer, holes, z0, false);
    this.cap(outer, holes, z1, true);
  }
  mesh() { const m = new Mesh(); m.pos = this.pos; m.tri = this.tri; return m; }
}

// earcut drops exactly collinear points; the side walls keep them. Split any triangle
// whose edge runs through one of those points so the cap and the walls share every edge.
function fixTJunctions(flat, pts) {
  const out = [], queue = [];
  for (let i = 0; i < flat.length; i += 3) {
    const [a, b, c] = [pts[flat[i]], pts[flat[i + 1]], pts[flat[i + 2]]];
    const s = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(s) > 1e-10) queue.push([flat[i], flat[i + 1], flat[i + 2]]);   // skip slivers on collinear points
  }
  const onSeg = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2;
    if (t <= 1e-9 || t >= 1 - 1e-9) return false;
    const cx = a[0] + t * dx - p[0], cy = a[1] + t * dy - p[1];
    return cx * cx + cy * cy < 1e-12;
  };
  let guard = 100000;
  while (queue.length && guard-- > 0) {
    const t = queue.pop();
    let split = false;
    for (let e = 0; e < 3 && !split; e++) {
      const a = t[e], b = t[(e + 1) % 3], c = t[(e + 2) % 3];
      for (let k = 0; k < pts.length; k++) {
        if (k === a || k === b || k === c) continue;
        if (onSeg(pts[k], pts[a], pts[b])) { queue.push([a, k, c], [k, b, c]); split = true; break; }
      }
    }
    if (!split) out.push(t);
  }
  return out;
}

export function mergeMeshes(meshes) {
  const m = new Mesh();
  const pos = [], tri = [];
  for (const s of meshes) {
    const base = pos.length / 3;
    for (const v of s.pos) pos.push(v);
    for (const i of s.tri) tri.push(base + i);
  }
  m.pos = pos; m.tri = tri;
  return m;
}

export function transformMesh(mesh, f) {
  const m = new Mesh(), pos = [];
  for (let i = 0; i < mesh.pos.length; i += 3) pos.push(...f(mesh.pos[i], mesh.pos[i + 1], mesh.pos[i + 2]));
  m.pos = pos; m.tri = Array.from(mesh.tri);
  return m;
}

// Each undirected edge used exactly twice, once each way, and positive volume.
export function checkMesh(mesh) {
  const P = mesh.pos, T = mesh.tri, edges = new Map();
  let vol = 0;
  for (let i = 0; i < T.length; i += 3) {
    const v = [T[i], T[i + 1], T[i + 2]];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      const k = a < b ? a + ',' + b : b + ',' + a;
      const s = edges.get(k) || { n: 0, d: 0 };
      s.n++; s.d += a < b ? 1 : -1;
      edges.set(k, s);
    }
    const [a, b, c] = v.map(j => [P[j * 3], P[j * 3 + 1], P[j * 3 + 2]]);
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  let bad = 0;
  for (const s of edges.values()) if (s.n !== 2 || s.d !== 0) bad++;
  return { ok: bad === 0 && vol > 0, badEdges: bad, volume: vol, triangles: T.length / 3 };
}

// ───────────────────────────── sleeve ─────────────────────────────
const arc = (cx, cy, r, a0, a1, n) => {
  const out = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return out;
};
const circle = (r, n, cx = 0, cy = 0) => arc(cx, cy, r, 0, 2 * Math.PI, n).slice(0, n);

// Key dimensions of the sleeve, shared with the preview.
export function sleeveDims(opt = {}) {
  const o = withDefaults(opt);
  const r = (o.bottle + o.fit) / 2, R = r + o.wall;
  const s = o.bevel / o.labelT;                       // slot wall slope (x per unit depth)
  const yb = r + o.floorWall;                         // slot floor
  const yf = yb + o.labelT + o.depthClear;            // pad face
  const fx = o.labelW / 2 + o.slideClear;             // slot half width at the floor
  const ox = fx - s * (yf - yb);                      // slot half width at the face
  const g = o.grip > 0 ? o.slideClear / s + o.grip : 0;   // ridge height: take up the play, then press
  const rx = fx - s * g;
  const P = fx + o.lip, ch = 1;                       // pad half width, corner chamfer
  return { o, r, R, s, yb, yf, fx, ox, g, rx, P, ch };
}

export function buildSleeve(opt = {}) {
  const d = sleeveDims(opt), { o, r, R, yb, yf, fx, ox, g, rx, P, ch } = d;
  const H = o.height, cb = o.boreChamfer;
  if (o.stop <= cb + 0.2) throw new Error('stop must be thicker than the bore chamfer');
  const C = [P, yf - ch], L = Math.hypot(C[0], C[1]);
  if (L <= R + 0.5) throw new Error('bottle too large for this label width');
  const th = Math.atan2(C[1], C[0]) - Math.acos(R / L);  // tangent point on the right
  const span = Math.PI + 2 * th;                          // arc length around the bottom (rad)
  const bottom = arc(0, 0, R, Math.PI - th, 2 * Math.PI + th, Math.max(24, Math.round(span / (2 * Math.PI) * 144)));
  const D = [P - ch, yf], O = [ox, yf], F = [fx, yb], Rr = [rx, yb + g];
  const m = ([x, y]) => [-x, y];
  const head = [C, D, O], tail = [m(O), m(D), m(C)];
  const A = [...head, ...tail, ...bottom];                                   // no slot
  const B = [...head, ...(g ? [Rr] : []), F, m(F), ...(g ? [m(Rr)] : []), ...tail, ...bottom];   // slot
  const Cr = [...head, Rr, m(Rr), ...tail, ...bottom];                       // slot with grip ridge
  const slotPoly = [O, ...(g ? [Rr] : []), F, m(F), ...(g ? [m(Rr)] : []), m(O)];
  const ridgePoly = [Rr, F, m(F), m(Rr)];
  const NB = 144;
  const bore = rr => cw(circle(rr, NB));
  const b0 = bore(r + cb), b1 = bore(r);

  const zr0 = o.stop + (H - o.stop) / 2 - 0.75, zr1 = zr0 + 1.5;
  const bld = new Builder();
  // bottom: chamfered bore, solid stop
  bld.cap(A, [b0], 0, false);
  bld.wall(A, 0, A, cb); bld.wall(b0, 0, b1, cb);
  bld.wall(A, cb, A, o.stop); bld.wall(b1, cb, b1, o.stop);
  bld.cap(slotPoly, [], o.stop, true);                     // floor of the slot (label rests here)
  const slab = (prof, z0, z1) => { bld.wall(prof, z0, prof, z1); bld.wall(b1, z0, b1, z1); };
  if (g) {
    slab(B, o.stop, zr0);
    bld.cap(ridgePoly, [], zr0, false);
    slab(Cr, zr0, zr1);
    bld.cap(ridgePoly, [], zr1, true);
    slab(B, zr1, H - cb);
  } else slab(B, o.stop, H - cb);
  bld.wall(B, H - cb, B, H); bld.wall(b1, H - cb, b0, H);
  bld.cap(B, [b0], H, true);
  return bld.mesh();
}

// ───────────────────────────── label ─────────────────────────────
export function labelDims(opt = {}) {
  const o = withDefaults(opt);
  const Lh = o.height - o.stop + o.tab;            // label height
  const a = o.labelW / 2, faceHalf = a - o.bevel;  // half widths at back and face
  return { o, Lh, a, faceHalf };
}

function buildLabelBody(opt) {
  const { o, Lh, a } = labelDims(opt);
  const t = o.labelT, s = o.bevel / t, c = o.chamfer;
  const B = new Builder();
  const V = (x, y, z) => B.v(x, y, z);
  const b0 = V(-a, c, 0), b1 = V(a, c, 0), b2 = V(a, Lh, 0), b3 = V(-a, Lh, 0);
  const am = a - s * c, at = a - s * t;
  const m0 = V(-am, 0, c), m1 = V(am, 0, c);
  const t0 = V(-at, 0, t), t1 = V(at, 0, t), t2 = V(at, Lh, t), t3 = V(-at, Lh, t);
  B.face(b0, b3, b2, b1);          // back (on the bed)
  B.face(t0, t1, t2, t3);          // face
  B.face(m0, m1, t1, t0);          // bottom end
  B.face(b0, b1, m1, m0);          // lead-in chamfer
  B.face(b3, t3, t2, b2);          // top end (the pull tab)
  B.face(b1, b2, t2, t1, m1);      // dovetail sides
  B.face(b0, m0, t0, t3, b3);
  return B.mesh();
}

// Icons, unit size (diameter 1), centred on the origin.
function sunShapes() {
  const shapes = [{ outer: circle(0.27, 48), holes: [] }];
  for (let k = 0; k < 8; k++) {
    const ang = k * Math.PI / 4 + Math.PI / 8, c = Math.cos(ang), s = Math.sin(ang);
    const q = [[0.37, -0.075], [0.5, -0.045], [0.5, 0.045], [0.37, 0.075]];
    shapes.push({ outer: q.map(([u, v]) => [u * c - v * s, u * s + v * c]), holes: [] });
  }
  return shapes;
}
function moonShapes() {
  const R1 = 0.5, R2 = 0.43, c2 = [0.24, 0.17];
  const dd = Math.hypot(c2[0], c2[1]), phi = Math.atan2(c2[1], c2[0]);
  const beta = Math.acos((R1 * R1 + dd * dd - R2 * R2) / (2 * R1 * dd));
  const outerArc = arc(0, 0, R1, phi + beta, phi - beta + 2 * Math.PI, 60);
  const pS = outerArc[0], pE = outerArc[outerArc.length - 1];
  const gS = Math.atan2(pS[1] - c2[1], pS[0] - c2[0]);
  let gE = Math.atan2(pE[1] - c2[1], pE[0] - c2[0]);
  // the cutter arc runs back from pE to pS clockwise, through the inside of the moon
  while (gE < gS) gE += 2 * Math.PI;
  const inner = arc(c2[0], c2[1], R2, gE, gS, 40).slice(1, -1);
  const poly = [...outerArc, ...inner];
  return [{ outer: ccw(poly), holes: [] }];
}

function glyphShapes(ch) {
  const g = GLYPHS[ch];
  if (!g) return [];
  const outers = g.c.filter(c => area2(c) > 0), holes = g.c.filter(c => area2(c) < 0);
  const inside = (pt, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const shapes = outers.map(o => ({ outer: o, holes: [], a: area2(o) }));
  for (const h of holes) {
    const host = shapes.filter(s => inside(h[0], s.outer)).sort((p, q) => p.a - q.a)[0];
    if (host) host.holes.push(h);
  }
  return shapes;
}

export const ICONS = { none: 'No icon', am: 'Sun (morning)', pm: 'Moon (night)', both: 'Sun + moon (twice a day)' };
export const cleanText = s => String(s || '').toUpperCase().split('').filter(c => GLYPHS[c] && c !== ' ').join('').slice(0, 4);

// 2D layout of the label face: [{ kind:'text'|'icon', outer, holes }] in label coordinates.
export function layoutLabel(text, icon = 'none', opt = {}) {
  const { o, Lh, faceHalf } = labelDims(opt);
  text = cleanText(text);
  // text at cap height 1
  const glyphs = [];
  let x = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (i) x += KERN[text[i - 1] + ch] || 0;
    glyphs.push({ ch, x });
    x += GLYPHS[ch].adv;
  }
  let minX = Infinity, maxX = -Infinity;
  for (const g of glyphs) for (const c of GLYPHS[g.ch].c) for (const [px] of c) { minX = Math.min(minX, px + g.x); maxX = Math.max(maxX, px + g.x); }
  const textW = glyphs.length ? maxX - minX : 0;
  const availW = 2 * (faceHalf - o.margin), availH = Lh - 2 * o.margin;
  const stacked = icon === 'both';
  const kinds = icon === 'am' ? ['sun'] : icon === 'pm' ? ['moon'] : stacked ? ['sun', 'moon'] : [];
  const iconSize = c => (!kinds.length ? 0 : stacked ? Math.min(0.9 * c, (availH - 1) / 2) : 0.9 * c);
  const gap = c => (kinds.length && textW ? 0.25 * c : 0);
  const width = (c, xs) => iconSize(c) + gap(c) + textW * xs * c;
  // Biggest letters that fit: full height first, then squeeze the letters up to 15 %
  // narrower, then shrink.
  const MIN_XS = 0.85;
  let cap = Math.min(o.maxCap, availH / 1.02), xs = 1;
  if (width(cap, 1) > availW) {
    xs = textW ? (availW - iconSize(cap) - gap(cap)) / (textW * cap) : 1;
    if (xs < MIN_XS) {
      xs = MIN_XS;
      let lo = 0, hi = cap;
      for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (width(mid, xs) > availW) hi = mid; else lo = mid; }
      cap = lo;
    }
  }
  if (!textW && !kinds.length) cap = 0;
  const yc = Lh / 2;
  const out = [];
  const place = (shapes, x0, y0, sx, sy, kind) => {
    const f = ([px, py]) => [x0 + px * sx, y0 + py * sy];
    for (const s of shapes) out.push({ kind, outer: s.outer.map(f), holes: s.holes.map(h => h.map(f)) });
  };
  const total = width(cap, xs);
  let cx = -total / 2;
  if (kinds.length) {
    const sz = iconSize(cap), shapes = k => (k === 'sun' ? sunShapes() : moonShapes());
    if (stacked) {
      place(shapes('sun'), cx + sz / 2, yc + sz / 2 + 0.5, sz, sz, 'icon');
      place(shapes('moon'), cx + sz / 2, yc - sz / 2 - 0.5, sz, sz, 'icon');
    } else place(shapes(kinds[0]), cx + sz / 2, yc, sz, sz, 'icon');
    cx += sz + gap(cap);
  }
  if (textW) {
    const sx = cap * xs, x0 = cx - minX * sx, base = yc - cap / 2;
    for (const g of glyphs) place(glyphShapes(g.ch), x0 + g.x * sx, base, sx, cap, 'text');
  }
  return { shapes: out, cap, squeeze: xs, Lh, faceHalf, a: o.labelW / 2 };
}

// { body, text, icons } meshes of one label (text/icons null when empty).
export function buildLabel(text, icon = 'none', opt = {}) {
  const { o } = labelDims(opt);
  const lay = layoutLabel(text, icon, opt);
  const body = buildLabelBody(opt);
  const ext = kind => {
    const shapes = lay.shapes.filter(s => s.kind === kind);
    if (!shapes.length) return null;
    const B = new Builder();
    for (const s of shapes) B.extrude(s, o.labelT, o.labelT + o.textH);
    return B.mesh();
  };
  return { body, text: ext('text'), icons: ext('icon'), layout: lay };
}

// ───────────────────────────── print plan ─────────────────────────────
// labels: [{ name, text, icon, bg, fg, copies }]  (bg/fg are filament indices, 0-based)
// opts: { printer, filaments:[{name, colour}], sleeves:{ count, slot, bottle, fit }, iconSameAsText, geom }
export function buildPlan(labels, opts) {
  const printer = PRINTERS[opts.printer] || PRINTERS.p1s;
  const geom = opts.geom || {};
  const bed = printer.bed, M = 16, GAP = 5;
  const TOWER = [35, 45];
  const warnings = [];
  const tower = [bed[0] - M - TOWER[0], M + 2];
  const blocked = [[tower[0] - 6, 0, bed[0], tower[1] + TOWER[1] + 6]];
  if (printer.exclude) { const [x, y, w, h] = printer.exclude; blocked.push([x - 2, y - 2, x + w + 2, y + h + 2]); }
  const cells = (w, h, useTower) => {
    const out = [];
    if (!(w > 0 && h > 0)) return out;
    for (let y = bed[1] - M - h / 2; y - h / 2 >= M - 1e-6; y -= h + GAP)
      for (let x = M + w / 2; x + w / 2 <= bed[0] - M + 1e-6; x += w + GAP) {
        const r = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
        const hit = (useTower ? blocked : blocked.slice(1)).some(b => r[0] < b[2] && r[2] > b[0] && r[1] < b[3] && r[3] > b[1]);
        if (!hit) out.push([x, y]);
      }
    return out;
  };
  const objects = [], plates = [];
  const fil = opts.filaments;
  const byBg = new Map();
  const seen = new Map();
  for (const L of labels) {
    const text = cleanText(L.text);
    if (!text && L.icon === 'none') continue;
    const copies = Math.max(0, Math.min(50, Math.round(+L.copies || 1)));
    if (!copies) continue;
    const key = [text, L.icon, L.bg, L.fg].join('|');
    let obj = seen.get(key);
    if (!obj) {
      const m = buildLabel(text, L.icon, geom);
      const iconSlot = opts.iconSlot >= 0 ? opts.iconSlot : L.fg;
      const vols = [{ mesh: m.body, name: 'label base', extruder: L.bg + 1 }];
      if (m.text) vols.push({ mesh: m.text, name: 'letters', extruder: L.fg + 1 });
      if (m.icons) vols.push({ mesh: m.icons, name: 'icon', extruder: iconSlot + 1 });
      if (L.bg === L.fg && m.text) warnings.push(`${text}: the letters and the base are both ${fil[L.bg].name}, so the letters won't stand out.`);
      obj = { name: `${text || L.icon} label`, extruder: L.bg + 1, volumes: vols, w: geom.labelW || DEFAULTS.labelW, h: labelDims(geom).Lh };
      seen.set(key, obj); objects.push(obj);
      if (!byBg.has(L.bg)) byBg.set(L.bg, []);
    }
    for (let i = 0; i < copies; i++) byBg.get(L.bg).push(obj);
  }
  const lw = (geom.labelW || DEFAULTS.labelW), lh = labelDims(geom).Lh;
  const lcells = cells(lw, lh, true);
  for (const [bg, list] of [...byBg.entries()].sort((p, q) => p[0] - q[0])) {
    const n = lcells.length ? Math.ceil(list.length / lcells.length) : 0;
    for (let p = 0; p < n; p++) {
      const chunk = list.slice(p * lcells.length, (p + 1) * lcells.length);
      plates.push({
        name: `${fil[bg].name} labels${n > 1 ? ' ' + (p + 1) : ''}`,
        items: chunk.map((obj, i) => ({ obj, x: lcells[i][0], y: lcells[i][1] })),
        tower,
      });
    }
  }
  const sl = opts.sleeves || {};
  const count = Math.max(0, Math.min(100, Math.round(+sl.count || 0)));
  if (count) {
    const mesh = buildSleeve({ ...geom, bottle: sl.bottle ?? geom.bottle, fit: sl.fit ?? geom.fit });
    const b = mesh.bounds();
    const obj = { name: `sleeve ${sl.bottle ?? DEFAULTS.bottle} mm`, extruder: sl.slot + 1, volumes: [{ mesh, name: 'sleeve', extruder: sl.slot + 1 }] };
    objects.push(obj);
    const sc = cells(b.max[0] - b.min[0] + 3, b.max[1] - b.min[1] + 3, false);
    const n = sc.length ? Math.ceil(count / sc.length) : 0;
    for (let p = 0; p < n; p++) {
      const k = Math.min(sc.length, count - p * sc.length);
      plates.push({ name: `Sleeves${n > 1 ? ' ' + (p + 1) : ''}`, items: sc.slice(0, k).map(([x, y]) => ({ obj, x, y })), tower: null });
    }
  }
  return { printer, plates, objects, warnings };
}
