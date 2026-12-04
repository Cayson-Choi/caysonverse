/**
 * 목재 실사화 (texture roadmap track 2, 2026-12-04): the pure geometry of the village's real timber — the 정자, the creek's footbridge and
 * the café terrace. village.glb bakes them as flat, unlit colour (one wide-plank texture stretched over a whole deck, posts and rails in
 * one swatch, the pavilion's eave band sampling five wrong atlas regions). exteriorFaces.ts takes those faces out of the village clone;
 * this module gives back:
 *
 *  - BOARDS (`boardsGeometry`): every deck board as its own solid — top, two long edges, two ends — at the true width of the CC0 scan
 *    `wood_pine_natural` (13 boards to its 1.89 m tile: 14.5 cm). Each board's top shows exactly ONE of the scan's boards (its v range
 *    inside that board's seams), so the real gap between two boards is geometry (dark in its own shade), not a painted line, and the scan's
 *    knots and grain run along each board. Per board: a random length offset along the grain, a random scan board, a small tone shift.
 *    The ends show compressed end grain, darker (end grain drinks the oil).
 *  - MEMBERS (`grainMembers`): posts, rails, beams, fascias as the village model made them, re-mapped so the grain runs along each part's
 *    own long axis (found per connected part), never stretched or turned across a post; end faces get end grain; every part its own
 *    offset and tone. A member left open at its end (`capOpenEnds`: the footbridge's hexagonal handrail) gets its end face.
 *  - DANCHEONG (`dancheongBeams`, `dancheongColumns`): the painted 정자 on the village temple's own atlas (`dancheong_wood`, regions in
 *    docs/designs/village-lots-v2/tools/temple_atlas.py): 머리초 beam bands on the 창방, 석간주 columns with 주의초 at their heads.
 *
 * All output is non-indexed world-space geometry with `position`, `normal`, `uv` (glTF convention, v down) and `color` (linear, a
 * multiplier on the material's tint). Units are metres.
 */
import { BufferGeometry, Float32BufferAttribute } from "three";

export type V3 = readonly [number, number, number];
export type UV = readonly [number, number];

/** `wood_pine_natural` (Poly Haven hinoki_planks): 13 boards across its 1.89 m tile, the seams at v = k / 13 (measured on the map). */
export const PINE_BOARDS = Object.freeze({ tile: 1.89, rows: 13, /** fraction of a board's v range kept clear of its seams, each side */ edge: 0.07 });
/** The true board pitch of the scan (m). */
export const PINE_PITCH = PINE_BOARDS.tile / PINE_BOARDS.rows;

const sub = (a: V3, b: V3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): [number, number, number] => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): [number, number, number] => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): [number, number, number] => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** The vector helpers (plain tuples), for the builders of each place. */
export const vec = Object.freeze({ sub, add, scale, cross, dot, len, norm });

/** A small deterministic hash in [0, 1) of an integer (and a salt). */
export function hash01(n: number, salt = 0): number {
  let h = (Math.imul(n | 0, 0x9e3779b1) ^ Math.imul((salt | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** A board's or a part's tone: brightness within ±`spread`, a slight warm / cool drift with it (fresh boards of one batch differ a little). */
export function toneOf(seed: number, spread: number): [number, number, number] {
  const k = (hash01(seed, 11) * 2 - 1) * spread;
  const w = (hash01(seed, 23) * 2 - 1) * spread * 0.35;
  return [1 + k + w, 1 + k, 1 + k - w];
}

/** A colour per corner of a triangle / a quad (a shading that changes across a face: the dark where two parts meet). */
export type Corners3 = readonly [V3, V3, V3];
export type Corners4 = readonly [V3, V3, V3, V3];
const isOne = (c: V3 | readonly V3[]): c is V3 => typeof c[0] === "number";
const corner = (c: V3 | Corners3, k: number): V3 => (isOne(c) ? c : c[k]!);
const split3 = (c: V3 | Corners4, i: number, j: number, k: number): V3 | Corners3 => (isOne(c) ? c : [c[i]!, c[j]!, c[k]!]);

/** Collects triangles: position, normal, uv, colour. Winding follows the given normal. */
export class TimberBuilder {
  readonly P: number[] = [];
  readonly N: number[] = [];
  readonly U: number[] = [];
  readonly C: number[] = [];

  get triangles(): number {
    return this.P.length / 9;
  }

  /** `col`: one colour, or one per corner (a, b, c). */
  tri(a: V3, b: V3, c: V3, n: V3, ua: UV, ub: UV, uc: UV, col: V3 | Corners3): void {
    const g = cross(sub(b, a), sub(c, a));
    if (len(g) < 1e-12) return;
    const order = dot(g, n) < 0 ? [0, 2, 1] : [0, 1, 2];
    const pts = [a, b, c];
    const uvs = [ua, ub, uc];
    for (const k of order) {
      const p = pts[k]!;
      const q = corner(col, k);
      this.P.push(p[0], p[1], p[2]);
      this.N.push(n[0], n[1], n[2]);
      this.U.push(uvs[k]![0], uvs[k]![1]);
      this.C.push(q[0], q[1], q[2]);
    }
  }

  /** A quad a b c d (in order round it) facing `n`; `col` one colour or one per corner. */
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, uv: readonly [UV, UV, UV, UV], col: V3 | Corners4): void {
    this.tri(a, b, c, n, uv[0], uv[1], uv[2], split3(col, 0, 1, 2));
    this.tri(a, c, d, n, uv[0], uv[2], uv[3], split3(col, 0, 2, 3));
  }

  /** A triangle with its own normal at each corner (a round part, shaded smooth); the winding follows their mean. */
  triSmooth(a: V3, b: V3, c: V3, ns: readonly [V3, V3, V3], ua: UV, ub: UV, uc: UV, col: V3 | Corners3): void {
    const g = cross(sub(b, a), sub(c, a));
    if (len(g) < 1e-12) return;
    const m: V3 = [ns[0][0] + ns[1][0] + ns[2][0], ns[0][1] + ns[1][1] + ns[2][1], ns[0][2] + ns[1][2] + ns[2][2]];
    const order = dot(g, m) < 0 ? [0, 2, 1] : [0, 1, 2];
    const pts = [a, b, c];
    const uvs = [ua, ub, uc];
    for (const k of order) {
      const p = pts[k]!;
      const n = ns[k]!;
      const q = corner(col, k);
      this.P.push(p[0], p[1], p[2]);
      this.N.push(n[0], n[1], n[2]);
      this.U.push(uvs[k]![0], uvs[k]![1]);
      this.C.push(q[0], q[1], q[2]);
    }
  }

  /** A quad with a normal per corner (see triSmooth); `col` one colour or one per corner. */
  quadSmooth(a: V3, b: V3, c: V3, d: V3, ns: readonly [V3, V3, V3, V3], uv: readonly [UV, UV, UV, UV], col: V3 | Corners4): void {
    this.triSmooth(a, b, c, [ns[0], ns[1], ns[2]], uv[0], uv[1], uv[2], split3(col, 0, 1, 2));
    this.triSmooth(a, c, d, [ns[0], ns[2], ns[3]], uv[0], uv[2], uv[3], split3(col, 0, 2, 3));
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(this.P, 3));
    g.setAttribute("normal", new Float32BufferAttribute(this.N, 3));
    g.setAttribute("uv", new Float32BufferAttribute(this.U, 2));
    g.setAttribute("color", new Float32BufferAttribute(this.C, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ─────────────────────────────────────────────── boards ───────────────────────────────────────────────

/**
 * One deck board: its top's four corners (s along the grain, t across): `a` (s 0, t 0), `b` (s L, t 0), `c` (s L, t W), `d` (s 0, t W);
 * it hangs `thickness` straight down. `row` is the scan board it shows (0 .. rows-1), `offset` its start along the scan (m), `tone` its
 * colour multiplier.
 */
export interface Board {
  a: V3;
  b: V3;
  c: V3;
  d: V3;
  thickness: number;
  row: number;
  offset: number;
  tone: V3;
  /** Leave out the end faces at s 0 / s L (a board that butts into a beam). */
  noEnds?: boolean;
  /** The long edges' shade (t 0 side, t W side) when not a gap's (an outer edge seen in the open). */
  edgeShade?: readonly [number, number];
  /** Close the underside too (a deck seen from below: the footbridge over the creek), in this shade. */
  bottom?: number;
}

export interface BoardLook {
  /** The scan's tile (m) and boards per tile (`PINE_BOARDS`). */
  tile: number;
  rows: number;
  edge: number;
  /** The shade of the long edges seen down a gap (0..1: the gap's occlusion), and of the end grain. */
  gapShade: number;
  endShade: number;
}

export const BOARD_LOOK: BoardLook = Object.freeze({ tile: PINE_BOARDS.tile, rows: PINE_BOARDS.rows, edge: PINE_BOARDS.edge, gapShade: 0.42, endShade: 0.62 });

/** The scan's v for a point `f` (0..1) across board `row`, inside its seams. */
export function rowV(row: number, f: number, look: Pick<BoardLook, "rows" | "edge"> = BOARD_LOOK): number {
  const r = ((Math.floor(row) % look.rows) + look.rows) % look.rows;
  return (r + look.edge + Math.min(1, Math.max(0, f)) * (1 - 2 * look.edge)) / look.rows;
}

/** Every board as a solid (top, long edges, ends; no underside). */
export function boardsGeometry(boards: readonly Board[], look: BoardLook = BOARD_LOOK, out = new TimberBuilder()): TimberBuilder {
  const T = look.tile;
  for (const bd of boards) {
    const { a, b, c, d, thickness: th, row, offset, tone } = bd;
    const down: V3 = [0, -th, 0];
    const L = len(sub(b, a));
    const W = len(sub(d, a));
    const u0 = offset / T;
    const u1 = (offset + L) / T;
    const up = norm(cross(sub(d, a), sub(b, a)));
    const n: V3 = up[1] >= 0 ? up : scale(up, -1);
    // the top: the scan's board `row`, its grain along s
    out.quad(a, b, c, d, n, [[u0, rowV(row, 0, look)], [u1, rowV(row, 0, look)], [u1, rowV(row, 1, look)], [u0, rowV(row, 1, look)]], tone);
    // the long edges (t 0 and t W): a thin strip of the same board, in the gap's shade
    const g0 = scale(tone, bd.edgeShade ? bd.edgeShade[0] : look.gapShade);
    const g1 = scale(tone, bd.edgeShade ? bd.edgeShade[1] : look.gapShade);
    // the edge's height in the scan's v: its true height, at most a quarter of the board (no seam on it)
    const ef = Math.min(0.25, th / ((T / look.rows) * (1 - 2 * look.edge)));
    const sideV = (f: number) => rowV(row, f * ef, look);
    const sa = norm(sub(a, d));
    out.quad(add(a, down), add(b, down), b, a, sa, [[u0, sideV(0)], [u1, sideV(0)], [u1, sideV(1)], [u0, sideV(1)]], g0);
    out.quad(add(c, down), add(d, down), d, c, scale(sa, -1), [[u1, sideV(0)], [u0, sideV(0)], [u0, sideV(1)], [u1, sideV(1)]], g1);
    if (bd.bottom !== undefined) {
      const lo = scale(tone, bd.bottom);
      const r2 = row + 7;
      out.quad(add(a, down), add(d, down), add(c, down), add(b, down), scale(n, -1), [[u0, rowV(r2, 0, look)], [u0, rowV(r2, 1, look)], [u1, rowV(r2, 1, look)], [u1, rowV(r2, 0, look)]], lo);
    }
    if (!bd.noEnds) {
      // the ends: end grain (the scan's grain lines turned to run across the end, squeezed four times: a sawn end's growth rings)
      const end = scale(tone, look.endShade);
      const sb = norm(sub(b, a));
      const k = 4 / T;
      const e = (p: V3, q: V3, dir: V3, s0: number) => {
        const ev = (h: number) => rowV(row + 5, 0.5 + h * 0.5, look);
        out.quad(add(p, down), add(q, down), q, p, dir, [[s0, ev(0)], [s0 + W * k, ev(0)], [s0 + W * k, ev(th * k)], [s0, ev(th * k)]], end);
      };
      e(a, d, scale(sb, -1), 0.37 + hash01(row, 3));
      e(c, b, sb, 0.71 + hash01(row, 5));
    }
  }
  return out;
}

/** A height profile: piecewise-linear y over a coordinate (sorted samples). */
export function profileAt(samples: ReadonlyArray<readonly [number, number]>, x: number): number {
  if (!samples.length) return 0;
  if (x <= samples[0]![0]) return samples[0]![1];
  for (let i = 1; i < samples.length; i++) {
    const [x1, y1] = samples[i]!;
    if (x <= x1) {
      const [x0, y0] = samples[i - 1]!;
      return x1 > x0 ? y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) : y1;
    }
  }
  return samples[samples.length - 1]![1];
}

export interface DeckSpec {
  /** The deck's plan (world x / z): the boards run along `grain` ("x" or "z"), laid side by side across the other axis. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  grain: "x" | "z";
  /** The top's height at a plan point. */
  top: (x: number, z: number) => number;
  thickness: number;
  /** The gap between two boards (m). */
  gap: number;
  /** Butt joints: boards between these lengths, staggered row to row (none: one board the whole length). */
  joints?: { min: number; max: number };
  /** Tone spread per board. */
  spread: number;
  seed: number;
  /** The board pitch (default: the scan's own, stretched or squeezed a little to fit the deck exactly). */
  pitch?: number;
  /** The shade of the deck's two outer long edges (the first and the last board's open side; default: a gap's). */
  outerEdge?: number;
  /** Close the boards' undersides in this shade (a deck seen from below). */
  bottom?: number;
  /** The boards butt into frames at both ends of the deck (no end faces there; joints inside still show theirs). */
  noEnds?: boolean;
}

/** A deck of boards over a rectangle (the pitch fitted to its width, the boards' ends staggered when `joints`). */
export function deckBoards(s: DeckSpec): Board[] {
  const alongX = s.grain === "x";
  const Lmin = alongX ? s.minX : s.minZ;
  const Lmax = alongX ? s.maxX : s.maxZ;
  const Wmin = alongX ? s.minZ : s.minX;
  const Wmax = alongX ? s.maxZ : s.maxX;
  const width = Wmax - Wmin;
  const n = Math.max(1, Math.round(width / (s.pitch ?? PINE_PITCH)));
  const pitch = width / n;
  const P = (l: number, w: number): V3 => {
    const x = alongX ? l : w;
    const z = alongX ? w : l;
    return [x, s.top(x, z), z];
  };
  const out: Board[] = [];
  for (let i = 0; i < n; i++) {
    const w0 = Wmin + i * pitch + s.gap / 2;
    const w1 = Wmin + (i + 1) * pitch - s.gap / 2;
    // the board ends along this row
    const cuts: number[] = [Lmin];
    if (s.joints) {
      let at = Lmin + s.joints.min * (0.35 + 0.65 * hash01(i, s.seed + 1));
      while (at < Lmax - s.joints.min * 0.5) {
        cuts.push(at);
        at += s.joints.min + (s.joints.max - s.joints.min) * hash01(cuts.length * 131 + i, s.seed + 2);
      }
    }
    cuts.push(Lmax);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const l0 = cuts[k]! + (k > 0 ? s.gap / 2 : 0);
      const l1 = cuts[k + 1]! - (k + 2 < cuts.length ? s.gap / 2 : 0);
      if (l1 - l0 < 0.05) continue;
      const id = i * 64 + k;
      const edgeShade: [number, number] | undefined =
        s.outerEdge !== undefined && (i === 0 || i === n - 1) ? [i === 0 ? s.outerEdge : BOARD_LOOK.gapShade, i === n - 1 ? s.outerEdge : BOARD_LOOK.gapShade] : undefined;
      // corners in (s, t) order: a (l0, w0) b (l1, w0) c (l1, w1) d (l0, w1)
      out.push({
        ...(edgeShade ? { edgeShade } : {}),
        ...(s.bottom !== undefined ? { bottom: s.bottom } : {}),
        ...(s.noEnds && cuts.length === 2 ? { noEnds: true } : {}),
        a: P(l0, w0),
        b: P(l1, w0),
        c: P(l1, w1),
        d: P(l0, w1),
        thickness: s.thickness,
        row: Math.floor(hash01(id, s.seed + 3) * PINE_BOARDS.rows),
        offset: hash01(id, s.seed + 4) * PINE_BOARDS.tile * 3,
        tone: toneOf(id + s.seed * 977, s.spread),
      });
    }
  }
  return out;
}

// ─────────────────────────────────────────────── members ───────────────────────────────────────────────

/** Connected parts of an unindexed triangle soup (triangles sharing a corner position, 1 mm). Returns each triangle's part id. */
export function connectedParts(pos: ArrayLike<number>, weld = 1e-3): { part: Int32Array; count: number } {
  const tris = Math.floor(pos.length / 9);
  const parent = new Int32Array(tris).map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const seen = new Map<string, number>();
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3;
      const key = `${Math.round(pos[o]! / weld)},${Math.round(pos[o + 1]! / weld)},${Math.round(pos[o + 2]! / weld)}`;
      const other = seen.get(key);
      if (other === undefined) seen.set(key, t);
      else {
        const ra = find(t);
        const rb = find(other);
        if (ra !== rb) parent[ra] = rb;
      }
    }
  }
  const ids = new Map<number, number>();
  const part = new Int32Array(tris);
  for (let t = 0; t < tris; t++) {
    const r = find(t);
    let id = ids.get(r);
    if (id === undefined) ids.set(r, (id = ids.size));
    part[t] = id;
  }
  return { part, count: ids.size };
}

/** The principal axis (unit) of a point set: the covariance's largest eigenvector (power iteration), sign made positive on its largest component. */
export function principalAxis(points: ReadonlyArray<V3>): [number, number, number] {
  const n = points.length;
  if (n < 2) return [1, 0, 0];
  let mx = 0, my = 0, mz = 0;
  for (const p of points) {
    mx += p[0];
    my += p[1];
    mz += p[2];
  }
  mx /= n;
  my /= n;
  mz /= n;
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const p of points) {
    const x = p[0] - mx, y = p[1] - my, z = p[2] - mz;
    xx += x * x;
    xy += x * y;
    xz += x * z;
    yy += y * y;
    yz += y * z;
    zz += z * z;
  }
  // start from the box's longest side (power iteration converges to it for a beam or a post)
  let v: [number, number, number] = xx >= yy && xx >= zz ? [1, 0.1, 0.1] : yy >= zz ? [0.1, 1, 0.1] : [0.1, 0.1, 1];
  for (let i = 0; i < 40; i++) v = norm([xx * v[0] + xy * v[1] + xz * v[2], xy * v[0] + yy * v[1] + yz * v[2], xz * v[0] + yz * v[1] + zz * v[2]]);
  const big = Math.abs(v[0]) >= Math.abs(v[1]) && Math.abs(v[0]) >= Math.abs(v[2]) ? v[0] : Math.abs(v[1]) >= Math.abs(v[2]) ? v[1] : v[2];
  return big < 0 ? scale(v, -1) : v;
}

/**
 * Close the open ends of tube-like members. The village model draws its faces from both sides, so a member left open at its end (the
 * creek footbridge's hexagonal handrail) still read as closed there: its inside faces showed. The dress is single-sided, and the end showed
 * the water through the rail. A closed loop of boundary edges (edges of one face only, welded by position) that lies flat, across its part's
 * long axis and at one end of it gets a fan cap facing out along the axis, in the colour of the face beside it (grainMembers then gives
 * it end grain). Returns the faces unchanged when nothing is open.
 */
export function capOpenEnds(faces: BufferGeometry, weld = 1e-3): BufferGeometry {
  const pos = faces.getAttribute("position");
  if (!pos || pos.count < 3) return faces;
  const nor = faces.getAttribute("normal");
  const col = faces.getAttribute("color");
  const arr = pos.array as ArrayLike<number>;
  const tris = Math.floor(pos.count / 3);
  const P = (i: number): V3 => [pos.getX(i), pos.getY(i), pos.getZ(i)];
  const keyOf = (i: number): string => `${Math.round(arr[i * 3]! / weld)},${Math.round(arr[i * 3 + 1]! / weld)},${Math.round(arr[i * 3 + 2]! / weld)}`;
  const edges = new Map<string, { n: number; a: number; b: number; t: number }>();
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) {
      const a = t * 3 + k;
      const b = t * 3 + ((k + 1) % 3);
      const ka = keyOf(a);
      const kb = keyOf(b);
      if (ka === kb) continue;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = edges.get(key);
      if (e) e.n++;
      else edges.set(key, { n: 1, a, b, t });
    }
  }
  const adj = new Map<string, { to: string; t: number }[]>();
  const at = new Map<string, number>();
  const link = (from: string, to: string, t: number): void => {
    const list = adj.get(from);
    if (list) list.push({ to, t });
    else adj.set(from, [{ to, t }]);
  };
  for (const e of edges.values()) {
    if (e.n !== 1) continue;
    const ka = keyOf(e.a);
    const kb = keyOf(e.b);
    at.set(ka, e.a);
    at.set(kb, e.b);
    link(ka, kb, e.t);
    link(kb, ka, e.t);
  }
  if (adj.size === 0) return faces;
  const { part, count } = connectedParts(arr, weld);
  const pts: V3[][] = Array.from({ length: count }, () => []);
  for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) pts[part[t]!]!.push(P(t * 3 + k));
  const axes: (V3 | undefined)[] = [];
  const P2: number[] = [];
  const N2: number[] = [];
  const C2: number[] = [];
  const seen = new Set<string>();
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    // walk the loop: every corner of a simple loop has exactly two boundary edges
    const loop: string[] = [];
    let prev = "";
    let cur = start;
    let t0 = -1;
    let ok = true;
    for (let guard = 0; guard < 256; guard++) {
      const next = adj.get(cur)!;
      if (next.length !== 2) {
        ok = false;
        break;
      }
      loop.push(cur);
      seen.add(cur);
      const step = next[0]!.to !== prev ? next[0]! : next[1]!;
      if (t0 < 0) t0 = step.t;
      prev = cur;
      cur = step.to;
      if (cur === start) break;
      if (seen.has(cur)) {
        ok = false;
        break;
      }
    }
    if (!ok || cur !== start || loop.length < 3) continue;
    const ring = loop.map((k) => P(at.get(k)!));
    let c: V3 = [0, 0, 0];
    for (const p of ring) c = add(c, p);
    c = scale(c, 1 / ring.length);
    // Newell's normal (the loop's plane), its flatness and size
    let nn: V3 = [0, 0, 0];
    for (let i = 0; i < ring.length; i++) nn = add(nn, cross(sub(ring[i]!, c), sub(ring[(i + 1) % ring.length]!, c)));
    if (len(nn) < 1e-7) continue;
    const n = norm(nn);
    let radius = 0;
    let off = 0;
    for (const p of ring) {
      radius = Math.max(radius, len(sub(p, c)));
      off = Math.max(off, Math.abs(dot(sub(p, c), n)));
    }
    if (off > Math.max(0.004, radius * 0.12)) continue;
    const id = part[t0]!;
    const ax = (axes[id] ??= principalAxis(pts[id]!));
    if (Math.abs(dot(n, ax)) < 0.8) continue;
    // at one end of the part, along its axis
    let lo = Infinity;
    let hi = -Infinity;
    let mid: V3 = [0, 0, 0];
    for (const p of pts[id]!) {
      const s = dot(p, ax);
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
      mid = add(mid, p);
    }
    mid = scale(mid, 1 / pts[id]!.length);
    const sc = dot(c, ax);
    const slack = Math.max(0.05, (hi - lo) * 0.05);
    if (sc - lo > slack && hi - sc > slack) continue;
    const out = scale(ax, dot(sub(c, mid), ax) >= 0 ? 1 : -1);
    const face = dot(n, out) >= 0 ? n : scale(n, -1);
    const tone: V3 = col ? [col.getX(t0 * 3), col.getY(t0 * 3), col.getZ(t0 * 3)] : [1, 1, 1];
    for (let i = 0; i < ring.length; i++) {
      let a = ring[i]!;
      let b = ring[(i + 1) % ring.length]!;
      if (dot(cross(sub(a, c), sub(b, c)), face) < 0) [a, b] = [b, a];
      for (const v of [c, a, b]) {
        P2.push(v[0], v[1], v[2]);
        N2.push(face[0], face[1], face[2]);
        C2.push(tone[0], tone[1], tone[2]);
      }
    }
  }
  if (P2.length === 0) return faces;
  const join = (src: ArrayLike<number>, extra: number[]): Float32Array => {
    const o = new Float32Array(src.length + extra.length);
    o.set(src as ArrayLike<number>);
    o.set(extra, src.length);
    return o;
  };
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(join(arr, P2), 3));
  if (nor) g.setAttribute("normal", new Float32BufferAttribute(join(nor.array as ArrayLike<number>, N2), 3));
  if (col) g.setAttribute("color", new Float32BufferAttribute(join(col.array as ArrayLike<number>, C2), 3));
  return g;
}

export interface MemberLook {
  /** The set's tile (m). */
  tile: number;
  /** Which way the set's grain runs in its image: along u or along v. */
  grain: "u" | "v";
  /** Tone spread per part, and the end grain's shade. */
  spread: number;
  endShade: number;
  seed: number;
  /** A forced grain axis for every part (else each part's own long axis). */
  axis?: V3;
  /**
   * Keep the model's own two-tone: the faces' baked swatch colour (`color`, as takeFaces carries it) over this reference
   * multiplies the part's tone (the footbridge's darker stringers, the terrace's chairs against its tables).
   */
  ref?: V3;
}

/**
 * Re-map taken faces (unindexed world geometry with position and normal, as exteriorFaces `takeFaces` gives) so the grain runs along each
 * connected part's long axis: a face along the axis gets (along the axis, across it in the face's plane) in metres / tile; a face across
 * the axis (a post's top, a rail's end) gets end grain. Adds a per-part tone in `color` (× a shade on the end grain).
 */
export function grainMembers(open: BufferGeometry, look: MemberLook): BufferGeometry {
  const faces = capOpenEnds(open);
  const pos = faces.getAttribute("position");
  const nor = faces.getAttribute("normal");
  const src = look.ref ? faces.getAttribute("color") : undefined;
  const arr = pos.array as ArrayLike<number>;
  const { part, count } = connectedParts(arr);
  const pts: V3[][] = Array.from({ length: count }, () => []);
  const tris = Math.floor(pos.count / 3);
  for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) pts[part[t]!]!.push([pos.getX(t * 3 + k), pos.getY(t * 3 + k), pos.getZ(t * 3 + k)]);
  const axes = pts.map((p) => (look.axis ? norm(look.axis) : principalAxis(p)));
  const T = look.tile;
  const U = new Float32Array(pos.count * 2);
  const C = new Float32Array(pos.count * 3);
  for (let t = 0; t < tris; t++) {
    const id = part[t]!;
    const ax = axes[id]!;
    const a: V3 = [pos.getX(t * 3), pos.getY(t * 3), pos.getZ(t * 3)];
    const b: V3 = [pos.getX(t * 3 + 1), pos.getY(t * 3 + 1), pos.getZ(t * 3 + 1)];
    const c: V3 = [pos.getX(t * 3 + 2), pos.getY(t * 3 + 2), pos.getZ(t * 3 + 2)];
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (nor) {
      const vn: V3 = [nor.getX(t * 3) + nor.getX(t * 3 + 1) + nor.getX(t * 3 + 2), nor.getY(t * 3) + nor.getY(t * 3 + 1) + nor.getY(t * 3 + 2), nor.getZ(t * 3) + nor.getZ(t * 3 + 1) + nor.getZ(t * 3 + 2)];
      if (dot(vn, n) < 0) n = scale(n, -1);
    }
    const ou = hash01(id, look.seed + 7) * 3;
    const ov = hash01(id, look.seed + 9) * 3;
    let tone = toneOf(id + look.seed * 31, look.spread);
    if (src && look.ref) {
      const r = look.ref;
      tone = [tone[0] * (src.getX(t * 3) / r[0]), tone[1] * (src.getY(t * 3) / r[1]), tone[2] * (src.getZ(t * 3) / r[2])];
    }
    const endFace = Math.abs(dot(n, ax)) > 0.8;
    let e1: V3, e2: V3;
    if (endFace) {
      // end grain: the grain's lines across the end, squeezed (growth rings)
      const ref: V3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      e1 = norm(cross(n, ref));
      e2 = norm(cross(n, e1));
    } else {
      e1 = ax;
      e2 = norm(cross(n, ax));
    }
    const k = endFace ? 4 / T : 1 / T;
    const shade = endFace ? look.endShade : 1;
    for (let j = 0; j < 3; j++) {
      const p = [a, b, c][j]!;
      const along = dot(p, e1) * k + ou;
      const across = dot(p, e2) * k + ov;
      const i = t * 3 + j;
      if (look.grain === "u") {
        U[i * 2] = along;
        U[i * 2 + 1] = across;
      } else {
        U[i * 2] = across;
        U[i * 2 + 1] = along;
      }
      C[i * 3] = tone[0] * shade;
      C[i * 3 + 1] = tone[1] * shade;
      C[i * 3 + 2] = tone[2] * shade;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", pos);
  if (nor) g.setAttribute("normal", nor);
  g.setAttribute("uv", new Float32BufferAttribute(U, 2));
  g.setAttribute("color", new Float32BufferAttribute(C, 3));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// ─────────────────────────────────────────────── dancheong ───────────────────────────────────────────────

/**
 * The `dancheong_wood` atlas's regions (temple_atlas.py, Blender v up) in the glTF convention the game samples (v down: v' = 1 - v):
 * (u0, v0, u1, v1) with v0 < v1. One UV unit is the whole atlas (tileMeters 1), never tiled.
 */
export const DANCHEONG = Object.freeze({
  beam_a: [0, 0.5, 1, 0.6] as const,
  beam_b: [0, 0.6, 1, 0.7] as const,
  rafter: [0, 0.7, 1, 0.76] as const,
  buyeon: [0, 0.76, 1, 0.82] as const,
  column_head: [0, 0.82, 1, 0.88] as const,
  paint: [0, 0.88, 1, 1] as const,
  rafter_end: [0, 0.375, 0.125, 0.5] as const,
  buyeon_end: [0.125, 0.375, 0.25, 0.5] as const,
  /** Samples stay this far inside a region (mip bleed), as the painter's PAD (3 px of 2048). */
  pad: 3 / 2048,
});
export type DancheongRegion = Exclude<keyof typeof DANCHEONG, "pad">;

/** A point (s, t) in 0..1 of a region (s along u, t down the region in v as the temple's kit: t 0 = the region's Blender bottom). */
export function regionUv(region: DancheongRegion, s: number, t: number): [number, number] {
  const [u0, v0, u1, v1] = DANCHEONG[region];
  const P = DANCHEONG.pad;
  const cs = Math.min(1, Math.max(0, s));
  const ct = Math.min(1, Math.max(0, t));
  // Blender's t 0 is the region's bottom row = the larger glTF v
  return [u0 + P + (u1 - u0 - 2 * P) * cs, v1 - P - (v1 - v0 - 2 * P) * ct];
}
