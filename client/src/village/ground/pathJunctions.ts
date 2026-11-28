// Where paths meet (owner 2026-11-29, two night shots of the temple's and the chapel's lanes: "이어지는 부분을 좀 봐봐 뭔가
// 부드럽게 이어지지 않잖아"). Each path was drawn on its own, its kerb cut where it ran over another path's paving: at a fork the
// two kerbs met in a sharp V with grass in it, at a T the kerbs stopped short of each other, and where a lane met the ring's
// sidewalk its raised edging just ended at the flush granite band.
//
// This is the plan view of a set of paved regions (closed outlines in x, z) taken as ONE surface: its outline, with every
// inside corner where two regions' edges cross rounded off by a fillet (a kerb radius, as a landscaper lays it) and the
// little wedge between the corner and the arc paved:
//  - `kerb` pieces: the outline's kerbed parts, chained end to end through the fillet arcs (one continuous line per run, the
//    pavement on its right, the kerb grows to its left), each with its kerb kind per point (an arc into a flush band blends
//    from the raised edging down to the band's height: `blend` 0..1);
//  - `fills`: the wedges (a fan from the corner over the arc) and the two regions they join;
//  - `cut`: per region, the stretches of its outline that are no longer an edge (under another paving or in a fillet), for
//    a region whose kerb is drawn elsewhere (the ring's baked band) to take out.
// Pure maths: the village's lanes (groundPaths.ts) and 케이슨랜드's pads (land/ParkWorld.tsx) both use it.

export interface P2 {
  x: number;
  z: number;
}

/** How a region's edge is finished: a raised kerb drawn here, a flush band drawn elsewhere (only cut and blended into), or nothing. */
export type KerbKind = "kerb" | "band" | "none";

export interface Region {
  id: string;
  /** the closed outline (any winding; the last point is not repeated) */
  outline: readonly P2[];
  /** per outline segment (i: outline[i] -> outline[i + 1]): how it is finished */
  kind: KerbKind | ((i: number) => KerbKind);
  /** the fillet radius this region asks for at its inside corners (the smaller of two regions' wins) */
  fillet: number;
}

export interface KerbRun {
  /** the kerb's inner line (the paving's edge), the paving on its right */
  pts: P2[];
  /** per point: 0 a raised kerb, 1 a flush band (a fillet into a band blends between) */
  blend: number[];
  closed: boolean;
  /** where the run meets a band (its light is read there), if it does */
  bandEnd?: P2;
}

export interface Fill {
  /** the corner, then the arc from one tangent point to the other: a fan from the corner */
  fan: P2[];
  /** the two regions it joins (the one with the kerbed edge first when only one has) */
  regions: [string, string];
}

export interface Junctions {
  kerbs: KerbRun[];
  fills: Fill[];
  /** per region id, the outline stretches that are no longer an edge, as runs of points along it */
  cut: Record<string, P2[][]>;
  /** each corner: where, which regions, the fillet's radius and centre (null: not rounded, the kerb just cut) */
  corners: Array<{ at: P2; a: string; b: string; r: number; centre: P2 | null }>;
}

// ───────────────────────────────────────────── helpers ─────────────────────────────────────────────

const sub = (a: P2, b: P2): P2 => ({ x: a.x - b.x, z: a.z - b.z });
const len = (a: P2): number => Math.hypot(a.x, a.z);
const lerp = (a: P2, b: P2, t: number): P2 => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
const cross = (a: P2, b: P2): number => a.x * b.z - a.z * b.x;
const dot = (a: P2, b: P2): number => a.x * b.x + a.z * b.z;

/** Twice the signed area (> 0: the outward normal of a segment is (tz, -tx), the "left" of offsetLine). */
function area2(pts: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s;
}

export function insidePolygon(poly: readonly P2[], p: P2): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) c = !c;
  }
  return c;
}

/** Distance from a spot to a polygon's outline (signed: negative inside). */
export function polygonDistance(poly: readonly P2[], p: P2): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const d = sub(b, a);
    const l2 = dot(d, d) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
    best = Math.min(best, len(sub(p, lerp(a, b, t))));
  }
  return insidePolygon(poly, p) ? -best : best;
}

/** A region's outline, wound so each segment's outward normal is (tz, -tx), with its arc length and kinds. */
interface Loop {
  id: string;
  pts: P2[];
  kinds: KerbKind[];
  cum: number[];
  total: number;
  fillet: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function makeLoop(r: Region): Loop {
  let pts = r.outline.slice();
  let kinds = pts.map((_, i) => (typeof r.kind === "function" ? r.kind(i) : r.kind));
  if (area2(pts) < 0) {
    // reversed: segment i (p[i] -> p[i+1]) becomes segment n-2-i of the reversed list; the closing one stays the closing one
    const n = pts.length;
    pts = pts.slice().reverse();
    kinds = pts.map((_, i) => kinds[(2 * n - 2 - i) % n]);
  }
  const cum = [0];
  for (let i = 0; i < pts.length; i++) cum.push(cum[i] + len(sub(pts[(i + 1) % pts.length], pts[i])));
  return {
    id: r.id,
    pts,
    kinds,
    cum,
    total: cum[pts.length],
    fillet: r.fillet,
    minX: Math.min(...pts.map((p) => p.x)),
    maxX: Math.max(...pts.map((p) => p.x)),
    minZ: Math.min(...pts.map((p) => p.z)),
    maxZ: Math.max(...pts.map((p) => p.z)),
  };
}

const segA = (l: Loop, i: number): P2 => l.pts[i];
const segB = (l: Loop, i: number): P2 => l.pts[(i + 1) % l.pts.length];
const posAt = (l: Loop, s: number): P2 => {
  s = ((s % l.total) + l.total) % l.total;
  let lo = 0;
  let hi = l.pts.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (l.cum[m] <= s) lo = m;
    else hi = m - 1;
  }
  const seg = l.cum[lo + 1] - l.cum[lo] || 1;
  return lerp(segA(l, lo), segB(l, lo), (s - l.cum[lo]) / seg);
};
const segAt = (l: Loop, s: number): number => {
  s = ((s % l.total) + l.total) % l.total;
  let i = 0;
  while (i < l.pts.length - 1 && l.cum[i + 1] <= s) i++;
  return i;
};
const tangentOf = (l: Loop, i: number): P2 => {
  const d = sub(segB(l, i), segA(l, i));
  const n = len(d) || 1;
  return { x: d.x / n, z: d.z / n };
};
const outwardOf = (t: P2): P2 => ({ x: t.z, z: -t.x });
/** The signed way along the loop from s0 to s1, the short way round (|d| <= total / 2). */
const along = (l: Loop, s0: number, s1: number): number => {
  let d = s1 - s0;
  if (d > l.total / 2) d -= l.total;
  if (d < -l.total / 2) d += l.total;
  return d;
};

/** The point of a loop nearest `p` within `reach` (arc length) of `s0`. */
function nearestOn(l: Loop, p: P2, s0: number, reach: number): { s: number; at: P2; seg: number } {
  let best = { s: s0, at: posAt(l, s0), seg: segAt(l, s0) };
  let bestD = Infinity;
  const n = l.pts.length;
  const i0 = segAt(l, s0);
  // walk both ways from s0's segment while within reach
  const visit = (i: number): void => {
    const a = segA(l, i);
    const b = segB(l, i);
    const d = sub(b, a);
    const l2 = dot(d, d) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
    const q = lerp(a, b, t);
    const dd = len(sub(p, q));
    if (dd < bestD) {
      bestD = dd;
      best = { s: l.cum[i] + t * (l.cum[i + 1] - l.cum[i]), at: q, seg: i };
    }
  };
  visit(i0);
  for (let k = 1; k < n; k++) {
    const i = (i0 + k) % n;
    if (along(l, s0, l.cum[i]) > reach) break;
    visit(i);
  }
  for (let k = 1; k < n; k++) {
    const i = (i0 - k + n) % n;
    if (-along(l, s0, l.cum[i + 1]) > reach) break;
    visit(i);
  }
  return best;
}

/** Every crossing of two loops' segments: the spot and the arc length on each. */
function crossings(A: Loop, B: Loop): Array<{ at: P2; sa: number; sb: number; ia: number; ib: number }> {
  const out: Array<{ at: P2; sa: number; sb: number; ia: number; ib: number }> = [];
  if (A.maxX < B.minX || B.maxX < A.minX || A.maxZ < B.minZ || B.maxZ < A.minZ) return out;
  for (let i = 0; i < A.pts.length; i++) {
    const a0 = segA(A, i);
    const a1 = segB(A, i);
    if (Math.max(a0.x, a1.x) < B.minX || Math.min(a0.x, a1.x) > B.maxX || Math.max(a0.z, a1.z) < B.minZ || Math.min(a0.z, a1.z) > B.maxZ) continue;
    const da = sub(a1, a0);
    for (let j = 0; j < B.pts.length; j++) {
      const b0 = segA(B, j);
      const b1 = segB(B, j);
      const db = sub(b1, b0);
      const den = cross(da, db);
      if (Math.abs(den) < 1e-12) continue;
      const w = sub(b0, a0);
      const t = cross(w, db) / den;
      const u = cross(w, da) / den;
      if (t < 0 || t >= 1 || u < 0 || u >= 1) continue;
      out.push({ at: lerp(a0, a1, t), sa: A.cum[i] + t * (A.cum[i + 1] - A.cum[i]), sb: B.cum[j] + u * (B.cum[j + 1] - B.cum[j]), ia: i, ib: j });
    }
  }
  return out;
}

/** The fillet circle's centre for two edges through `pa` / `pb` (unit outward normals na / nb): R off both, on their outward sides. */
function centreFor(pa: P2, na: P2, pb: P2, nb: P2, r: number): P2 | null {
  const det = na.x * nb.z - na.z * nb.x;
  if (Math.abs(det) < 0.05) return null; // (nearly) parallel: no corner to round
  const ca = r + dot(na, pa);
  const cb = r + dot(nb, pb);
  return { x: (ca * nb.z - na.z * cb) / det, z: (na.x * cb - ca * nb.x) / det };
}

/** Points along the part of a loop from s0 to s1 (s1 >= s0, may run past the end: it wraps). */
function piece(l: Loop, s0: number, s1: number): P2[] {
  const out: P2[] = [posAt(l, s0)];
  const startSeg = Math.floor(s0 / l.total) * l.total;
  // every vertex strictly between
  for (let k = 0; k <= 2 * l.pts.length; k++) {
    const turn = Math.floor(k / l.pts.length);
    const i = k % l.pts.length;
    const s = startSeg + turn * l.total + l.cum[i];
    if (s <= s0 + 1e-9) continue;
    if (s >= s1 - 1e-9) break;
    out.push(l.pts[i]);
  }
  out.push(posAt(l, s1));
  return out;
}

// ───────────────────────────────────────────── the network ─────────────────────────────────────────────

interface Corner {
  at: P2;
  la: Loop;
  lb: Loop;
  sxa: number;
  sxb: number;
  r: number;
  centre: P2 | null;
  /** tangent points (arc length on each loop, and the spot) */
  ta?: { s: number; at: P2 };
  tb?: { s: number; at: P2 };
}

/** A fillet's arc, from `from` to `to` round `c`, clockwise (the kerb grows towards the centre: the paving is outside the circle). */
function arcPoints(c: P2, from: P2, to: P2, maxStep = (10 * Math.PI) / 180): P2[] | null {
  const a0 = Math.atan2(from.z - c.z, from.x - c.x);
  const a1 = Math.atan2(to.z - c.z, to.x - c.x);
  let d = a1 - a0;
  while (d > 0) d -= 2 * Math.PI;
  while (d <= -2 * Math.PI) d += 2 * Math.PI;
  if (-d > Math.PI) return null; // the long way: this corner runs the other way round
  const r = (len(sub(from, c)) + len(sub(to, c))) / 2;
  const n = Math.max(3, Math.ceil(-d / maxStep));
  const out: P2[] = [];
  for (let k = 0; k <= n; k++) {
    const a = a0 + (d * k) / n;
    out.push({ x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r });
  }
  out[0] = from;
  out[n] = to;
  return out;
}

/**
 * The joined outline of `regions`: the kerb runs, the fillets' paved wedges and what each outline lost. `maxTangent` caps how
 * far (m) along an edge a fillet may reach (a very shallow fork is cut, not filled for metres).
 */
export function joinPaths(regions: readonly Region[], opts: { maxTangent?: number } = {}): Junctions {
  const maxT = opts.maxTangent ?? 8;
  const loops = regions.map(makeLoop);
  const kindAt = (l: Loop, s: number): KerbKind => l.kinds[segAt(l, s)];
  const insideOther = (p: P2, skip: ReadonlySet<Loop>): boolean =>
    loops.some((o) => !skip.has(o) && p.x >= o.minX && p.x <= o.maxX && p.z >= o.minZ && p.z <= o.maxZ && insidePolygon(o.pts, p));

  // every crossing of two outlines (each pair once)
  const corners: Corner[] = [];
  const allCross = new Map<Loop, number[]>(loops.map((l) => [l, []]));
  /** The fillet of radius r at a corner (null: none fits there). */
  const fit = (c: Corner, ia: number, ib: number, r: number): Pick<Corner, "centre" | "ta" | "tb"> | null => {
    const { la, lb } = c;
    // start from the crossing's two segments, then slide the tangent points along the curved outlines
    let ta = { s: c.sxa, at: c.at, seg: ia };
    let tb = { s: c.sxb, at: c.at, seg: ib };
    let centre: P2 | null = null;
    for (let it = 0; it < 6; it++) {
      centre = centreFor(ta.at, outwardOf(tangentOf(la, ta.seg)), tb.at, outwardOf(tangentOf(lb, tb.seg)), r);
      if (!centre) return null;
      ta = nearestOn(la, centre, c.sxa, maxT + r);
      tb = nearestOn(lb, centre, c.sxb, maxT + r);
    }
    if (!centre) return null;
    // a good fillet: both tangent points R off the centre, within reach, on unpaved ground, on edges of the right kinds
    const okR = Math.abs(len(sub(ta.at, centre)) - r) < 0.02 * r + 0.01 && Math.abs(len(sub(tb.at, centre)) - r) < 0.02 * r + 0.01;
    const reach = Math.abs(along(la, c.sxa, ta.s)) <= maxT && Math.abs(along(lb, c.sxb, tb.s)) <= maxT;
    const mid = lerp(lerp(ta.at, tb.at, 0.5), c.at, 0.02);
    const kindsOk = kindAt(la, ta.s) !== "none" || kindAt(lb, tb.s) !== "none";
    if (!okR || !reach || !kindsOk || insideOther(centre, new Set()) || insideOther(mid, new Set([la, lb]))) return null;
    return { centre, ta: { s: ta.s, at: ta.at }, tb: { s: tb.s, at: tb.at } };
  };
  const segOf = new Map<Corner, [number, number]>();
  /** The corner's fillet at the largest radius up to `r` that fits (a door's step or a near corner can leave little room). */
  const place = (c: Corner, r: number): void => {
    const [ia, ib] = segOf.get(c)!;
    for (const k of [1, 0.75, 0.55, 0.4, 0.3]) {
      const f = fit(c, ia, ib, r * k);
      if (f) {
        Object.assign(c, f);
        c.r = r * k;
        return;
      }
    }
    c.centre = null;
    c.ta = c.tb = undefined;
  };
  for (let i = 0; i < loops.length; i++)
    for (let j = i + 1; j < loops.length; j++) {
      for (const c of crossings(loops[i], loops[j])) {
        allCross.get(loops[i])!.push(c.sa);
        allCross.get(loops[j])!.push(c.sb);
        const la = loops[i];
        const lb = loops[j];
        const ka = la.kinds[c.ia];
        const kb = lb.kinds[c.ib];
        if (insideOther(c.at, new Set([la, lb]))) continue; // a corner under a third paving
        const r = Math.min(la.fillet, lb.fillet);
        const corner: Corner = { at: c.at, la, lb, sxa: c.sa, sxb: c.sb, r, centre: null };
        corners.push(corner);
        segOf.set(corner, [c.ia, c.ib]);
        if (r <= 0 || (ka !== "kerb" && kb !== "kerb")) continue;
        place(corner, r);
      }
    }
  // two fillets that reach over each other along one edge (a walk leaving a lane right by the sidewalk): both a little tighter
  // until each keeps to its own stretch (they then meet in one smooth line)
  const span = (c: Corner, l: Loop): [number, number] | null => {
    if (!c.centre || !c.ta || !c.tb) return null;
    if (c.la === l) return [c.sxa, c.sxa + along(l, c.sxa, c.ta.s)];
    if (c.lb === l) return [c.sxb, c.sxb + along(l, c.sxb, c.tb.s)];
    return null;
  };
  for (let round = 0; round < 12; round++) {
    const tight = new Set<Corner>();
    for (const l of loops) {
      const on = corners.map((c) => ({ c, s: span(c, l) })).filter((x) => x.s) as Array<{ c: Corner; s: [number, number] }>;
      for (let a = 0; a < on.length; a++)
        for (let b = a + 1; b < on.length; b++) {
          const [p0, p1] = [Math.min(...on[a].s), Math.max(...on[a].s)];
          const [q0, q1] = [Math.min(...on[b].s), Math.max(...on[b].s)];
          const gap = Math.abs(along(l, (p0 + p1) / 2, (q0 + q1) / 2)) - (p1 - p0) / 2 - (q1 - q0) / 2;
          if (gap < 0.02) {
            tight.add(on[a].c);
            tight.add(on[b].c);
          }
        }
    }
    if (!tight.size) break;
    for (const c of tight) place(c, c.r * 0.85);
  }

  // each outline's removed stretches: under another paving, not an edge, or between a corner and its tangent point
  const cut: Record<string, P2[][]> = {};
  const pieces: Array<{ pts: P2[]; blend: number[]; closed?: boolean }> = [];
  for (const l of loops) {
    const xs = [...allCross.get(l)!];
    // the kind changes too
    for (let i = 0; i < l.pts.length; i++) if (l.kinds[i] !== l.kinds[(i + l.pts.length - 1) % l.pts.length]) xs.push(l.cum[i]);
    xs.sort((a, b) => a - b);
    const marks = xs.length ? xs : [0];
    const removed: Array<[number, number]> = [];
    for (let k = 0; k < marks.length; k++) {
      const s0 = marks[k];
      const s1 = k + 1 < marks.length ? marks[k + 1] : marks[0] + l.total;
      if (s1 - s0 < 1e-9) continue;
      const mid = posAt(l, (s0 + s1) / 2);
      if (insideOther(mid, new Set([l]))) removed.push([s0, s1]);
    }
    for (const c of corners) {
      if (!c.centre || !c.ta || !c.tb) continue;
      const [sx, t] = c.la === l ? [c.sxa, c.ta.s] : c.lb === l ? [c.sxb, c.tb.s] : [NaN, NaN];
      if (Number.isNaN(sx)) continue;
      const d = along(l, sx, t);
      removed.push(d >= 0 ? [sx, sx + d] : [sx + d, sx]);
    }
    // normalise to [0, total) and merge
    const iv: Array<[number, number]> = [];
    for (const [a, b] of removed) {
      const a0 = ((a % l.total) + l.total) % l.total;
      const b0 = a0 + (b - a);
      if (b0 > l.total) iv.push([a0, l.total], [0, b0 - l.total]);
      else iv.push([a0, b0]);
    }
    iv.sort((p, q) => p[0] - q[0]);
    const merged: Array<[number, number]> = [];
    for (const v of iv) {
      const last = merged[merged.length - 1];
      if (last && v[0] <= last[1] + 1e-9) last[1] = Math.max(last[1], v[1]);
      else merged.push([v[0], v[1]]);
    }
    cut[l.id] = merged.map(([a, b]) => piece(l, a, b));
    // the kept stretches, split where the kind changes; only "kerb" ones are drawn here
    const kept: Array<[number, number]> = [];
    if (!merged.length) kept.push([0, l.total]);
    else
      for (let k = 0; k < merged.length; k++) {
        const s0 = merged[k][1];
        const s1 = k + 1 < merged.length ? merged[k + 1][0] : merged[0][0] + l.total;
        if (s1 - s0 > 1e-6) kept.push([s0, s1]);
      }
    for (const [s0, s1] of kept) {
      // split at kind changes
      const bounds = [s0];
      for (let turn = 0; turn < 2; turn++)
        for (let i = 0; i < l.pts.length; i++) {
          const s = turn * l.total + l.cum[i];
          if (s > s0 + 1e-9 && s < s1 - 1e-9 && l.kinds[i] !== l.kinds[(i + l.pts.length - 1) % l.pts.length]) bounds.push(s);
        }
      bounds.push(s1);
      bounds.sort((a, b) => a - b);
      for (let k = 0; k + 1 < bounds.length; k++) {
        const a = bounds[k];
        const b = bounds[k + 1];
        if (b - a < 1e-6) continue;
        if (kindAt(l, (a + b) / 2) !== "kerb") continue;
        const pts = piece(l, a, b);
        pieces.push({ pts, blend: pts.map(() => 0), closed: !merged.length && bounds.length === 2 });
      }
    }
  }

  // the arcs, from the incoming edge's tangent point to the outgoing one's (clockwise round the centre)
  const fills: Fill[] = [];
  for (const c of corners) {
    if (!c.centre || !c.ta || !c.tb) continue;
    let arc = arcPoints(c.centre, c.ta.at, c.tb.at);
    let blendFrom = c.la.kinds[segAt(c.la, c.ta.s)];
    let blendTo = c.lb.kinds[segAt(c.lb, c.tb.s)];
    if (!arc) {
      arc = arcPoints(c.centre, c.tb.at, c.ta.at);
      [blendFrom, blendTo] = [blendTo, blendFrom];
    }
    if (!arc) continue;
    const ka = c.la.kinds[segAt(c.la, c.ta.s)];
    const kb = c.lb.kinds[segAt(c.lb, c.tb.s)];
    fills.push({ fan: [c.at, ...arc], regions: ka === "kerb" || kb !== "kerb" ? [c.la.id, c.lb.id] : [c.lb.id, c.la.id] });
    // the kerb along the arc: raised all the way between two kerbs; into a band it eases down to the band's height
    const b0 = blendFrom === "band" ? 1 : 0;
    const b1 = blendTo === "band" ? 1 : 0;
    const blend = arc.map((_, k) => {
      const t = k / (arc!.length - 1);
      const e = t * t * (3 - 2 * t);
      return b0 + (b1 - b0) * e;
    });
    if (blendFrom === "none" || blendTo === "none") {
      // a kerb rounding into an unkerbed edge (gravel): the arc's kerb ends on it
      pieces.push({ pts: arc, blend: blend.map(() => 0) });
    } else pieces.push({ pts: arc, blend });
  }

  // chain the pieces end to start (a piece's end and the next one's start are the same tangent or cut point)
  const hasPred = new Set<number>();
  const next = pieces.map((p, i) => {
    if (p.closed) return -1;
    const end = p.pts[p.pts.length - 1];
    let best = -1;
    let bestD = 2e-3;
    pieces.forEach((q, j) => {
      if (j === i || q.closed || hasPred.has(j)) return;
      const d = len(sub(q.pts[0], end));
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    });
    if (best >= 0) hasPred.add(best);
    return best;
  });
  const used = new Set<number>();
  const kerbs: KerbRun[] = [];
  const walk = (start: number): void => {
    const pts: P2[] = [];
    const blend: number[] = [];
    let i = start;
    let closed = !!pieces[start].closed;
    while (i >= 0 && !used.has(i)) {
      used.add(i);
      const p = pieces[i];
      const skip = pts.length ? 1 : 0;
      pts.push(...p.pts.slice(skip));
      blend.push(...p.blend.slice(skip));
      i = next[i];
      if (i === start) {
        closed = true;
        pts.pop();
        blend.pop();
        break;
      }
    }
    if (closed && pts.length > 2 && len(sub(pts[0], pts[pts.length - 1])) < 1e-6) {
      pts.pop();
      blend.pop();
    }
    const run: KerbRun = { pts, blend, closed };
    if (blend[0] > 0.999) run.bandEnd = pts[0];
    else if (blend[blend.length - 1] > 0.999) run.bandEnd = pts[pts.length - 1];
    if (pts.length > 1) kerbs.push(run);
  };
  pieces.forEach((_, i) => {
    if (!hasPred.has(i)) walk(i);
  });
  pieces.forEach((_, i) => {
    if (!used.has(i)) walk(i); // loops
  });

  return {
    kerbs,
    fills,
    cut,
    corners: corners.map((c) => ({ at: c.at, a: c.la.id, b: c.lb.id, r: c.r, centre: c.centre })),
  };
}

/** A closed circle as an outline (`n` points, counter-clockwise in x, z). */
export function circleOutline(cx: number, cz: number, r: number, n: number): P2[] {
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2;
    return { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r };
  });
}
