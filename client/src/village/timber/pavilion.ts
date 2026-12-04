/**
 * 정자 (the Korean pavilion by the creek, village.glb `pavilion()` in art/village/tools/parts_nature.py), rebuilt as real timber
 * (texture roadmap track 2, 2026-12-04). village.glb bakes it as flat swatches: a dark-red slab for a floor, red-brown pillars and
 * beams, and a 단청 band on the 창방 whose quads ran their atlas u from 0 to 4 regions' width (parts_nature.py `U.region_uv(
 * "dancheong", 0..4, ...)`: u 0.625 -> 1.625 of T_atlas, so the band showed the black, beige, slate and green cells beside the
 * dancheong one — the audit's "black and beige squares"). Under its roof it had no ceiling at all (the double-sided tile roof showed
 * its tiles from below) and the roof's crown was an open 1.2 m square beside a 0.36 m ridge cap (sky through the top).
 *
 * Here, from the taken faces (world space, exteriorFaces.ts takeFaces):
 *  - `pavilionFloor`: a 우물마루 — 장귀틀 along x at the edges and the middle (over the old sleeper), the side frames and four 동귀틀
 *    across them, and in every bay short 청판 boards of the pine scan between the frames (true 14 cm boards, gaps to the dark
 *    underlay), natural oiled pine, the frames 6 mm proud;
 *  - `pavilionPaint`: the painted members on the village temple's own atlas (`dancheong_wood`, as temple_parts.py paints them):
 *    round 석간주 columns with 주의초 at their heads under the beams, the 창방 with 머리초 bands (its long faces and soffit, the
 *    ends 석간주), the railings 석간주; the beams that cross at the corners no longer share a top and a bottom plane (z-fighting);
 *  - `pavilionCeiling`: what is under the roof: 도리 (round purlins) on the 창방, a 뇌록 board ceiling resting on them, 서까래
 *    (round rafters, 휘 bands and 연화 rosette ends at the eaves) under it, four 추녀 (hip rafters) and a ring frame at the crown;
 *  - `pavilionRoof`: the tile roof's own faces with its crown closed and an eave edge (the tiles' thickness) down to the ceiling,
 *    so the roof can be single-sided.
 */
import type { BufferGeometry } from "three";
import { TimberBuilder, boardsGeometry, connectedParts, deckBoards, hash01, regionUv, toneOf, vec, type Board, type DancheongRegion, type UV, type V3 } from "./timberGeometry";

const { sub, add, scale, cross, len, norm } = vec;

/** sRGB hex -> linear (a vertex colour multiplying the atlas' neutral paint strip). */
export function linearHex(hex: number): V3 {
  const c = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [c((hex >> 16) & 255), c((hex >> 8) & 255), c(hex & 255)];
}

/** The temple's paints (temple_parts.py): 석간주 (columns, frames, rails) and 뇌록 (boards). */
export const SEOK = linearHex(0x8a3626);
export const LOK = linearHex(0x5e9e86);
/** The ceiling's 뇌록, a little bluer: under the roof the grass's green bounce is all the light it gets (it read as the rafters' green). */
const LOK_CEILING: V3 = [LOK[0] * 0.95, LOK[1], LOK[2] * 1.3];
const WHITE: V3 = [1, 1, 1];

/** The pavilion as parts_nature.py builds it (world metres): the 창방's top and bottom, the 도리 line, the crown's half size. */
export const PAVILION = Object.freeze({
  beamTop: 3.05,
  beamBottom: 2.75,
  /** The 창방 centre line's distance from the centre (hs). */
  beamLine: 2.15,
  /** The 창방 / 도리 ends: how far they run from the centre. */
  beamEnd: 2.35,
  /** The roof's open crown (half size). */
  crown: 0.6,
  doriRadius: 0.13,
  rafterRadius: 0.06,
  rafterPitch: 0.3,
  /** The eave edge's depth under the tiles (the tile courses' thickness). */
  eaveDepth: 0.12,
  /** The 주의초 band at a column's head, under the 창방. */
  head: 0.42,
  /**
   * The light under the roof (vertex colour): the boards and the members there see only the ground's bounce through the open sides,
   * a fraction of the open sky the lit material's ambient gives every face (an ambient occlusion the bake gave the old model).
   */
  under: { boards: 1.7, members: 1.05 },
});

/**
 * Under the roof, the light a member's face gets by its facing (vertex colour; the bake's ambient occlusion, which the old model had):
 * `up` is the vertical part of its outward direction — straight down (-1) it sees the ground's bounce through the open sides, toward
 * up (+1) it looks into the corner it makes with the boards it carries.
 */
export function underFacing(up: number): number {
  const t = Math.min(1, Math.max(0, (0.75 - up) / 1.25));
  return 0.42 + 0.58 * t * t * (3 - 2 * t);
}

/** …and a board's by its distance (m) from the nearest member against it: dark in the corner, open 9 cm out. */
export function underGap(d: number): number {
  const t = Math.min(1, Math.max(0, d / 0.09));
  return 0.5 + 0.5 * t * t * (3 - 2 * t);
}

const grey = (k: number): V3 => [k, k, k];
const times = (c: V3, k: number): V3 => [c[0] * k, c[1] * k, c[2] * k];

/** `src`'s triangles into `dst`, their colours times `k`. */
function appendShaded(dst: TimberBuilder, src: TimberBuilder, k: number): void {
  // (loops, not spreads: a spread of tens of thousands of numbers can overflow the call stack)
  for (const v of src.P) dst.P.push(v);
  for (const v of src.N) dst.N.push(v);
  for (const v of src.U) dst.U.push(v);
  for (const c of src.C) dst.C.push(c * k);
}

interface Part {
  tris: number[];
  min: [number, number, number];
  max: [number, number, number];
}

/** The faces' connected parts with their boxes. */
function partsOf(faces: BufferGeometry): Part[] {
  const pos = faces.getAttribute("position");
  if (!pos || pos.count < 3) return [];
  const { part, count } = connectedParts(pos.array as ArrayLike<number>);
  const out: Part[] = Array.from({ length: count }, () => ({ tris: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
  for (let t = 0; t < part.length; t++) {
    const p = out[part[t]!]!;
    p.tris.push(t);
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k;
      const v = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      for (let a = 0; a < 3; a++) {
        p.min[a] = Math.min(p.min[a]!, v[a]!);
        p.max[a] = Math.max(p.max[a]!, v[a]!);
      }
    }
  }
  return out;
}

const size = (p: Part, a: number): number => p.max[a]! - p.min[a]!;

// ─────────────────────────────────────────────── 우물마루 ───────────────────────────────────────────────

/** The floor frame's sizes (m): 장귀틀 / side frames, 동귀틀, how proud of the boards, the boards' thickness and gap, bays across x. */
export const MARU = Object.freeze({ frame: 0.18, dong: 0.14, proud: 0.006, board: 0.03, gap: 0.006, bays: 5 });

/** A frame member along x or z as a board of the pine scan (its sides in the open: lit, not a gap's shade). */
function frameBoard(x0: number, z0: number, x1: number, z1: number, y: number, depth: number, grain: "x" | "z", seed: number, ends: boolean): Board {
  const a: V3 = [x0, y, z0];
  const b: V3 = grain === "x" ? [x1, y, z0] : [x0, y, z1];
  const c: V3 = [x1, y, z1];
  const d: V3 = grain === "x" ? [x0, y, z1] : [x1, y, z0];
  return { a, b, c, d, thickness: depth, row: Math.floor(hash01(seed, 41) * 13), offset: hash01(seed, 43) * 5.6, tone: toneOf(seed + 500, 0.05), edgeShade: [0.86, 0.86], noEnds: !ends };
}

/** The pavilion's floor (see the module): from its slab's box and its sleepers. */
export function pavilionFloor(faces: BufferGeometry): BufferGeometry | null {
  const parts = partsOf(faces);
  if (!parts.length) return null;
  const slab = parts.reduce((a, b) => (size(b, 0) * size(b, 2) > size(a, 0) * size(a, 2) ? b : a));
  const [x0, yb, z0] = slab.min;
  const [x1, yt, z1] = slab.max;
  const { frame: F, dong: D, proud, board: BT, gap, bays } = MARU;
  const zm = (z0 + z1) / 2;
  const top = yt + proud;
  const depth = top - yb;
  const frames: Board[] = [];
  let seed = 1;
  // 장귀틀 along x: the two edges and the middle, full length (their ends show on the floor's sides)
  frames.push(frameBoard(x0, z0, x1, z0 + F, top, depth, "x", seed++, true));
  frames.push(frameBoard(x0, zm - F / 2, x1, zm + F / 2, top, depth, "x", seed++, true));
  frames.push(frameBoard(x0, z1 - F, x1, z1, top, depth, "x", seed++, true));
  // the side frames and the 동귀틀, along z between the 장귀틀 (two halves)
  const halves: Array<[number, number]> = [
    [z0 + F, zm - F / 2],
    [zm + F / 2, z1 - F],
  ];
  const inner = x1 - F - (x0 + F);
  const bay = (inner - (bays - 1) * D) / bays;
  const dongX: Array<[number, number]> = [
    [x0, x0 + F],
    [x1 - F, x1],
  ];
  for (let i = 1; i < bays; i++) {
    const s = x0 + F + i * bay + (i - 1) * D;
    dongX.push([s, s + D]);
  }
  for (const [za, zb] of halves) for (const [xa, xb] of dongX) frames.push(frameBoard(xa, za, xb, zb, top, depth, "z", seed++, false));
  const out = boardsGeometry(frames);
  // the 청판: short boards along x in every bay, butting into the frames
  let panel = 0;
  for (const [za, zb] of halves) {
    for (let i = 0; i < bays; i++) {
      const xa = x0 + F + i * (bay + D);
      const xb = xa + bay;
      boardsGeometry(deckBoards({ minX: xa, maxX: xb, minZ: za, maxZ: zb, grain: "x", top: () => yt, thickness: BT, gap, spread: 0.07, seed: 100 + panel++, noEnds: true }), undefined, out);
      // the dark under the gaps (the void under the boards)
      const y = yt - BT - 0.002;
      out.quad([xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb], [0, 1, 0], [[0, 0.5], [1, 0.5], [1, 0.56], [0, 0.56]], [0.1, 0.09, 0.08]);
    }
  }
  // the sleepers under the floor: plain pine timbers
  const sleepers: Board[] = [];
  for (const p of parts) {
    if (p === slab) continue;
    const grain = size(p, 0) >= size(p, 2) ? "x" : "z";
    sleepers.push(frameBoard(p.min[0], p.min[2], p.max[0], p.max[2], p.max[1], size(p, 1), grain, seed++, true));
  }
  boardsGeometry(sleepers, undefined, out);
  return out.geometry();
}

// ─────────────────────────────────────────────── painted members ───────────────────────────────────────────────

const RING = 16;

/** A round 석간주 column with 주의초 under the beams (temple_parts.py `column`): body `paint` x SEOK, head `column_head`. */
function column(out: TimberBuilder, faces: BufferGeometry, p: Part, beamBottom: number): void {
  const pos = faces.getAttribute("position");
  const cx = (p.min[0] + p.max[0]) / 2;
  const cz = (p.min[2] + p.max[2]) / 2;
  const y0 = p.min[1];
  const y1 = p.max[1];
  // the model's radii at the foot and the top (a slight taper)
  let rb = 0;
  let rt = 0;
  for (const t of p.tris) {
    for (let k = 0; k < 3; k++) {
      const i = t * 3 + k;
      const r = Math.hypot(pos.getX(i) - cx, pos.getZ(i) - cz);
      if (pos.getY(i) < y0 + 0.02) rb = Math.max(rb, r);
      if (pos.getY(i) > y1 - 0.02) rt = Math.max(rt, r);
    }
  }
  if (!rb) rb = Math.max(size(p, 0), size(p, 2)) / 2;
  if (!rt) rt = rb;
  const yb = Math.min(beamBottom, y1);
  const yh = Math.max(y0 + 0.2, yb - PAVILION.head);
  const rAt = (y: number) => rb + ((rt - rb) * (y - y0)) / (y1 - y0 || 1);
  const ring = (y: number, i: number): V3 => {
    const a = (2 * Math.PI * i) / RING;
    const r = rAt(y);
    return [cx + r * Math.cos(a), y, cz - r * Math.sin(a)];
  };
  const nrm = (i: number): V3 => {
    const a = (2 * Math.PI * i) / RING;
    return [Math.cos(a), 0, -Math.sin(a)];
  };
  for (let i = 0; i < RING; i++) {
    const j = i + 1;
    const ns: [V3, V3, V3, V3] = [nrm(i), nrm(j), nrm(j), nrm(i)];
    // the body: 석간주 on the paint strip (s along the height, t round it)
    const s0 = 0;
    const s1 = (yh - y0) / (y1 - y0 || 1);
    out.quadSmooth(ring(y0, i), ring(y0, j), ring(yh, j), ring(yh, i), ns, [regionUv("paint", s0, i / RING), regionUv("paint", s0, j / RING), regionUv("paint", s1, j / RING), regionUv("paint", s1, i / RING)], SEOK);
    // the head: 주의초 (four pendants round it), its foot on the body's 석간주, its top under the 창방 (and on, hidden, inside it)
    const ua = (i / RING) * 0.5;
    const ub = (j / RING) * 0.5;
    out.quadSmooth(ring(yh, i), ring(yh, j), ring(yb, j), ring(yb, i), ns, [regionUv("column_head", ua, 0), regionUv("column_head", ub, 0), regionUv("column_head", ub, 1), regionUv("column_head", ua, 1)], WHITE);
    if (y1 > yb + 1e-3) out.quadSmooth(ring(yb, i), ring(yb, j), ring(y1, j), ring(y1, i), ns, [regionUv("column_head", ua, 1), regionUv("column_head", ub, 1), regionUv("column_head", ub, 1), regionUv("column_head", ua, 1)], WHITE);
  }
}

/**
 * A painted beam over a box (temple_parts.py `beam`): its two long faces and its soffit carry `region` (s along it, t up / across), its
 * ends 석간주 paint; no top (under the 도리). `inset` lowers its top and raises its bottom (the beams crossing it keep theirs).
 */
export function paintedBeam(out: TimberBuilder, min: V3, max: V3, region: DancheongRegion, inset = 0): void {
  const alongX = max[0] - min[0] >= max[2] - min[2];
  const y0 = min[1] + inset;
  const y1 = max[1] - inset;
  // corners: s along the beam, w across it
  const P = (s: number, w: number, y: number): V3 => (alongX ? [s, y, w] : [w, y, s]);
  const s0 = alongX ? min[0] : min[2];
  const s1 = alongX ? max[0] : max[2];
  const w0 = alongX ? min[2] : min[0];
  const w1 = alongX ? max[2] : max[0];
  const sideN = (sg: number): V3 => (alongX ? [0, 0, sg] : [sg, 0, 0]);
  const endN = (sg: number): V3 => (alongX ? [sg, 0, 0] : [0, 0, sg]);
  const R = (s: number, t: number): UV => regionUv(region, s, t);
  // the long faces (t 0 at the bottom)
  out.quad(P(s0, w0, y0), P(s1, w0, y0), P(s1, w0, y1), P(s0, w0, y1), sideN(-1), [R(0, 0), R(1, 0), R(1, 1), R(0, 1)], WHITE);
  out.quad(P(s0, w1, y0), P(s1, w1, y0), P(s1, w1, y1), P(s0, w1, y1), sideN(1), [R(0, 0), R(1, 0), R(1, 1), R(0, 1)], WHITE);
  // the soffit (t across)
  out.quad(P(s0, w0, y0), P(s1, w0, y0), P(s1, w1, y0), P(s0, w1, y0), [0, -1, 0], [R(0, 0), R(1, 0), R(1, 1), R(0, 1)], WHITE);
  // the ends: 석간주
  const E = (s: number, t: number): UV => regionUv("paint", 0.1 + s * 0.2, 0.1 + t * 0.8);
  out.quad(P(s0, w0, y0), P(s0, w1, y0), P(s0, w1, y1), P(s0, w0, y1), endN(-1), [E(0, 0), E(1, 0), E(1, 1), E(0, 1)], SEOK);
  out.quad(P(s1, w0, y0), P(s1, w1, y0), P(s1, w1, y1), P(s1, w0, y1), endN(1), [E(0, 0), E(1, 0), E(1, 1), E(0, 1)], SEOK);
}

/** A part kept as modelled, painted one colour on the paint strip (s along its long axis, t across). */
function paintPart(out: TimberBuilder, faces: BufferGeometry, p: Part, colour: V3): void {
  const pos = faces.getAttribute("position");
  const alongX = size(p, 0) >= size(p, 2);
  const L = Math.max(size(p, 0), size(p, 2)) || 1;
  for (const t of p.tris) {
    const v = [0, 1, 2].map((k): V3 => [pos.getX(t * 3 + k), pos.getY(t * 3 + k), pos.getZ(t * 3 + k)]);
    const n = norm(cross(sub(v[1]!, v[0]!), sub(v[2]!, v[0]!)));
    const st = v.map((q): UV => {
      const s = ((alongX ? q[0] - p.min[0] : q[2] - p.min[2]) / L) * 0.8 + 0.1;
      const across = Math.abs(n[1]) > 0.7 ? (alongX ? q[2] - p.min[2] : q[0] - p.min[0]) : q[1] - p.min[1];
      return regionUv("paint", s, 0.2 + across * 4);
    });
    out.tri(v[0]!, v[1]!, v[2]!, n, st[0]!, st[1]!, st[2]!, colour);
  }
}

/** The pavilion's painted members (see the module): columns, 창방, railings. */
export function pavilionPaint(faces: BufferGeometry): BufferGeometry | null {
  const parts = partsOf(faces);
  if (!parts.length) return null;
  const beams = parts.filter((p) => p.min[1] > PAVILION.beamBottom - 0.3 && size(p, 1) < 0.6);
  const columns = parts.filter((p) => size(p, 1) > 1.5);
  const rest = parts.filter((p) => !beams.includes(p) && !columns.includes(p));
  const beamBottom = beams.length ? Math.min(...beams.map((b) => b.min[1])) : PAVILION.beamBottom;
  const out = new TimberBuilder();
  for (const c of columns) column(out, faces, c, beamBottom);
  // the 창방: the ones along z sit a centimetre inside the ones along x where they cross (no shared top or bottom plane)
  const anyAlongX = beams.some((b) => size(b, 0) >= size(b, 2));
  for (const b of beams) paintedBeam(out, b.min, b.max, "beam_a", anyAlongX && size(b, 0) < size(b, 2) ? 0.01 : 0);
  for (const r of rest) paintPart(out, faces, r, SEOK);
  return out.geometry();
}

// ─────────────────────────────────────────────── under the roof ───────────────────────────────────────────────

/** Heights of the roof's (upward) faces at a plan point: a bucketed vertical ray. */
export class RoofHeights {
  private readonly tris: number[][] = [];
  private readonly grid = new Map<string, number[]>();
  private readonly cell = 0.5;
  readonly min: [number, number, number] = [Infinity, Infinity, Infinity];
  readonly max: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  /** The roof's faces; only its largest connected part (the tiled planes: not the ridge cap's box sitting on the crown). */
  constructor(faces: BufferGeometry) {
    const pos = faces.getAttribute("position");
    const n = pos ? Math.floor(pos.count / 3) : 0;
    const { part, count } = n ? connectedParts(pos.array as ArrayLike<number>) : { part: new Int32Array(0), count: 0 };
    const sizes = new Array<number>(count).fill(0);
    for (let t = 0; t < n; t++) sizes[part[t]!]!++;
    const main = sizes.indexOf(Math.max(...sizes, 0));
    for (let t = 0; t < n; t++) {
      if (part[t] !== main) continue;
      const v = [0, 1, 2].map((k) => [pos.getX(t * 3 + k), pos.getY(t * 3 + k), pos.getZ(t * 3 + k)] as [number, number, number]);
      const g = cross(sub(v[1]!, v[0]!), sub(v[2]!, v[0]!));
      if (Math.abs(g[1]) / (len(g) || 1) < 0.05) continue;
      const id = this.tris.length;
      this.tris.push(v.flat());
      for (const q of v) for (let a = 0; a < 3; a++) {
        this.min[a] = Math.min(this.min[a]!, q[a]!);
        this.max[a] = Math.max(this.max[a]!, q[a]!);
      }
      const xs = v.map((q) => q[0]);
      const zs = v.map((q) => q[2]);
      for (let i = Math.floor(Math.min(...xs) / this.cell); i <= Math.floor(Math.max(...xs) / this.cell); i++)
        for (let j = Math.floor(Math.min(...zs) / this.cell); j <= Math.floor(Math.max(...zs) / this.cell); j++) {
          const key = `${i},${j}`;
          const list = this.grid.get(key) ?? [];
          list.push(id);
          this.grid.set(key, list);
        }
    }
  }

  get empty(): boolean {
    return this.tris.length === 0;
  }

  /** The highest face over (x, z), or null. */
  at(x: number, z: number): number | null {
    const list = this.grid.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`);
    if (!list) return null;
    let best: number | null = null;
    for (const id of list) {
      const q = this.tris[id]!;
      const ax = q[0]!, ay = q[1]!, az = q[2]!;
      const bx = q[3]! - ax, by = q[4]! - ay, bz = q[5]! - az;
      const cx = q[6]! - ax, cy = q[7]! - ay, cz = q[8]! - az;
      const px = x - ax, pz = z - az;
      const den = bx * cz - bz * cx;
      if (Math.abs(den) < 1e-12) continue;
      const u = (px * cz - pz * cx) / den;
      const v = (bx * pz - bz * px) / den;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const y = ay + u * by + v * cy;
      best = best === null ? y : Math.max(best, y);
    }
    return best;
  }
}

/** One side of the hip roof: the outward unit `o` (plan) and the unit `e` along its eave. */
interface Side {
  o: V3;
  e: V3;
}
const SIDES: readonly Side[] = [
  { o: [0, 0, -1], e: [1, 0, 0] },
  { o: [1, 0, 0], e: [0, 0, 1] },
  { o: [0, 0, 1], e: [-1, 0, 0] },
  { o: [-1, 0, 0], e: [0, 0, -1] },
];

/** The ceiling's shape (see `pavilionCeiling`): its height at (w out from the centre, a along the eave) of a side. */
export class PavilionCeiling {
  readonly cx: number;
  readonly cz: number;
  /** The eave's half size (the roof's plan). */
  readonly eave: number;
  /** The ceiling at the 도리 line, at the crown. */
  readonly yDori: number;
  readonly yCrown: number;
  constructor(readonly roof: RoofHeights) {
    this.cx = (roof.min[0] + roof.max[0]) / 2;
    this.cz = (roof.min[2] + roof.max[2]) / 2;
    this.eave = (roof.max[0] - roof.min[0]) / 2;
    const P = PAVILION;
    this.yDori = P.beamTop + 2 * P.doriRadius + 2 * P.rafterRadius * 0.95;
    this.yCrown = (roof.at(this.cx + P.crown + 0.01, this.cz) ?? roof.max[1]) - 0.15;
  }

  point(side: Side, w: number, a: number, y = 0): V3 {
    return [this.cx + side.o[0] * w + side.e[0] * a, y, this.cz + side.o[2] * w + side.e[2] * a];
  }

  /** The tiles' height at the eave line of a side. */
  eaveRoof(side: Side, a: number): number {
    const p = this.point(side, this.eave - 0.002, Math.max(-this.eave + 0.002, Math.min(this.eave - 0.002, a)));
    return this.roof.at(p[0], p[2]) ?? this.roof.min[1];
  }

  /** The ceiling: straight from the 도리 line out to the eave (under the tiles' edge) and in to the crown, never above the tiles. */
  y(side: Side, w: number, a: number): number {
    const P = PAVILION;
    let y: number;
    if (w >= P.beamLine) y = this.yDori + ((w - P.beamLine) / (this.eave - P.beamLine)) * (this.eaveRoof(side, a) - P.eaveDepth - this.yDori);
    else y = this.yDori + ((P.beamLine - w) / (P.beamLine - P.crown)) * (this.yCrown - this.yDori);
    const p = this.point(side, Math.min(w, this.eave - 0.002), a);
    const r = this.roof.at(p[0], p[2]);
    return r === null ? y : Math.min(y, r - 0.05);
  }
}

/** The ceiling's rows out from the crown to the eave (w, m) — with the 도리 line, where it bends. */
function ceilingRows(eave: number): number[] {
  const P = PAVILION;
  return [P.crown, 0.8, 1.0, 1.25, 1.5, 1.8, P.beamLine, 2.45, 2.75, 3.05, eave].filter((w, i, all) => w <= eave && (i === 0 || w > all[i - 1]!));
}

/**
 * A round rafter along a polyline (eight sides, shaded smooth; its two top faces left out: they sit in the boards), `region` along it
 * from the first point; each corner darkened by its facing (`underFacing`: lit underneath, dark where it meets the boards).
 */
function rafterTube(out: TimberBuilder, pts: V3[], side: V3, r: number, region: DancheongRegion, bandLength: number, cap: boolean): void {
  const n = 8;
  const dirs = pts.map((_, i) => norm(sub(pts[Math.min(i + 1, pts.length - 1)]!, pts[Math.max(i - 1, 0)]!)));
  const frames = dirs.map((d) => {
    let up = cross(side, d);
    if (up[1] < 0) up = scale(up, -1);
    const sd = norm(cross(d, up));
    return { up: norm(up), sd };
  });
  const dirAt = (i: number, k: number): V3 => {
    const th = Math.PI / 2 + (2 * Math.PI * k) / n;
    const f = frames[i]!;
    return add(scale(f.sd, Math.cos(th)), scale(f.up, Math.sin(th)));
  };
  const ringAt = (i: number, k: number): V3 => add(pts[i]!, scale(dirAt(i, k), r));
  const shade = (i: number, k: number): V3 => grey(underFacing(dirAt(i, k)[1]));
  const along: number[] = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1]! + len(sub(pts[i]!, pts[i - 1]!)));
  for (let i = 0; i + 1 < pts.length; i++) {
    const sa = Math.min(1, along[i]! / bandLength);
    const sb = Math.min(1, along[i + 1]! / bandLength);
    for (let k = 1; k < n - 1; k++) {
      out.quadSmooth(
        ringAt(i, k),
        ringAt(i, k + 1),
        ringAt(i + 1, k + 1),
        ringAt(i + 1, k),
        [dirAt(i, k), dirAt(i, k + 1), dirAt(i + 1, k + 1), dirAt(i + 1, k)],
        [regionUv(region, sa, k / n), regionUv(region, sa, (k + 1) / n), regionUv(region, sb, (k + 1) / n), regionUv(region, sb, k / n)],
        [shade(i, k), shade(i, k + 1), shade(i + 1, k + 1), shade(i + 1, k)],
      );
    }
  }
  if (cap) {
    // the end: the 연화 rosette (rafter_end), upright
    const d = scale(dirs[0]!, -1);
    const c = pts[0]!;
    for (let k = 0; k < n; k++) {
      const t0 = Math.PI / 2 + (2 * Math.PI * k) / n;
      const t1 = Math.PI / 2 + (2 * Math.PI * (k + 1)) / n;
      const st = (th: number): UV => {
        // `sd` is the right hand of one looking in at the end
        return regionUv("rafter_end", 0.5 + 0.48 * Math.cos(th), 0.5 + 0.48 * Math.sin(th));
      };
      out.tri(c, ringAt(0, k), ringAt(0, k + 1), d, regionUv("rafter_end", 0.5, 0.5), st(t0), st(t1), WHITE);
    }
  }
}

/** A round member (the 도리) along a straight line: `region` along it, its band's rows mirrored round so both sides read upright. */
function roundBeam(out: TimberBuilder, a: V3, b: V3, r: number, region: DancheongRegion): void {
  const n = 10;
  const d = norm(sub(b, a));
  const side = norm(cross([0, 1, 0], d));
  const up = norm(cross(d, side));
  const off = (k: number): V3 => {
    // angle from the bottom, round
    const th = (2 * Math.PI * k) / n;
    return add(scale(up, -r * Math.cos(th)), scale(side, r * Math.sin(th)));
  };
  const tOf = (k: number) => {
    const th = ((2 * Math.PI * k) / n) % (2 * Math.PI);
    return th <= Math.PI ? th / Math.PI : (2 * Math.PI - th) / Math.PI;
  };
  for (let k = 0; k < n; k++) {
    const oa = off(k);
    const ob = off(k + 1);
    const na = norm(oa);
    const nb = norm(ob);
    const sa = grey(underFacing(na[1]));
    const sb = grey(underFacing(nb[1]));
    out.quadSmooth(add(a, oa), add(b, oa), add(b, ob), add(a, ob), [na, na, nb, nb], [regionUv(region, 0, tOf(k)), regionUv(region, 1, tOf(k)), regionUv(region, 1, tOf(k + 1)), regionUv(region, 0, tOf(k + 1))], [sa, sa, sb, sb]);
  }
  // the ends: 석간주
  for (const [p, sg] of [
    [a, -1],
    [b, 1],
  ] as const) {
    const nn = scale(d, sg);
    const cap = (k: number): UV => {
      const th = (2 * Math.PI * k) / n;
      return regionUv("paint", 0.2 + 0.05 * Math.sin(th), 0.5 - 0.4 * Math.cos(th));
    };
    for (let k = 0; k < n; k++) out.tri(p, add(p, off(k)), add(p, off(k + 1)), nn, regionUv("paint", 0.2, 0.5), cap(k), cap(k + 1), SEOK);
  }
}

/** A square member's sides where they meet the boards above them (`underFacing` of a face looking along the boards). */
const TOP_EDGE = grey(underFacing(0.6));

/** A square member under a line of points (the 추녀, the crown's frame): two sides and a soffit, `region` along it from the first point. */
function squareMember(out: TimberBuilder, tops: V3[], halfWidth: number, depth: number, region: DancheongRegion, bandLength: number, endRegion: DancheongRegion | null): void {
  const d0 = norm(sub(tops[tops.length - 1]!, tops[0]!));
  const side = norm(cross([0, 1, 0], [d0[0], 0, d0[2]]));
  const along: number[] = [0];
  for (let i = 1; i < tops.length; i++) along.push(along[i - 1]! + len(sub(tops[i]!, tops[i - 1]!)));
  const S = (i: number) => Math.min(1, along[i]! / bandLength);
  for (let i = 0; i + 1 < tops.length; i++) {
    const a = tops[i]!;
    const b = tops[i + 1]!;
    const down: V3 = [0, -depth, 0];
    for (const sg of [-1, 1]) {
      const o = scale(side, sg * halfWidth);
      out.quad(add(a, o), add(b, o), add(add(b, o), down), add(add(a, o), down), scale(side, sg), [regionUv(region, S(i), 1), regionUv(region, S(i + 1), 1), regionUv(region, S(i + 1), 0), regionUv(region, S(i), 0)], [TOP_EDGE, TOP_EDGE, WHITE, WHITE]);
    }
    const l = scale(side, -halfWidth);
    const rr = scale(side, halfWidth);
    out.quad(add(add(a, l), down), add(add(b, l), down), add(add(b, rr), down), add(add(a, rr), down), [0, -1, 0], [regionUv(region, S(i), 0), regionUv(region, S(i + 1), 0), regionUv(region, S(i + 1), 1), regionUv(region, S(i), 1)], WHITE);
  }
  if (endRegion) {
    const a = tops[0]!;
    const o = sub(tops[0]!, tops[1]!);
    const n = norm([o[0], 0, o[2]]);
    const l = scale(side, -halfWidth);
    const rr = scale(side, halfWidth);
    const down: V3 = [0, -depth, 0];
    out.quad(add(add(a, rr), down), add(add(a, l), down), add(a, l), add(a, rr), n, [regionUv(endRegion, 0, 0), regionUv(endRegion, 1, 0), regionUv(endRegion, 1, 1), regionUv(endRegion, 0, 1)], WHITE);
  }
}

/** The crown's ring frame's and the 추녀's half widths (m). */
const FRAME_HALF = 0.08;
const HIP_HALF = 0.08;

/** One 서까래 of a side (the same on every side): its place along the eave and its run, from the eave in to the hip's 추녀 or the crown's frame. */
interface Rafter {
  a: number;
  wo: number;
  wi: number;
}

function rafterLines(C: PavilionCeiling): Rafter[] {
  const P = PAVILION;
  const span = C.eave - 0.35;
  const count = Math.floor((2 * span) / P.rafterPitch);
  const out: Rafter[] = [];
  for (let i = 0; i <= count; i++) {
    const a = -span + (i * 2 * span) / count;
    const wo = C.eave - 0.14;
    const wi = Math.max(Math.abs(a) + 0.09, P.crown + FRAME_HALF + 0.005);
    if (wo - wi >= 0.25) out.push({ a, wo, wi });
  }
  return out;
}

/**
 * Under the pavilion's roof (from the roof's faces; see the module). The ceiling rests on the 서까래 and they on the 도리: straight
 * from the 도리 line out to the eave, where it meets the tiles' edge `eaveDepth` under them (the corners' lift with it), and up to a
 * ring frame at the crown; never above the tiles.
 */
export function pavilionCeiling(roofFaces: BufferGeometry): BufferGeometry | null {
  const roof = new RoofHeights(roofFaces);
  if (roof.empty) return null;
  const C = new PavilionCeiling(roof);
  const P = PAVILION;
  const boards = new TimberBuilder();
  const out = new TimberBuilder();
  const rows = ceilingRows(C.eave);
  const k = P.crown;
  const fw = FRAME_HALF;
  const r = P.rafterRadius;
  const rafters = rafterLines(C);
  // the boards: one grid per side between its hips, 뇌록 on the paint strip; its columns run along the rafters' sides (the dark where a
  // board meets a rafter, a 추녀 or the crown's frame: `underGap`) and between them (the open middle)
  const cols = new Set<number>([-C.eave, C.eave]);
  for (const [i, f] of rafters.entries()) {
    for (const d of [-r - 0.09, -r, r, r + 0.09]) cols.add(f.a + d);
    const next = rafters[i + 1];
    if (next) cols.add((f.a + next.a) / 2);
  }
  const as = [...cols].filter((a) => Math.abs(a) <= C.eave).sort((x, y) => x - y);
  const gap = (w: number, a: number): number => {
    let d = Math.min((w - Math.abs(a)) / Math.SQRT2 - HIP_HALF, w - k - fw);
    for (const f of rafters) if (w >= f.wi - 0.02 && w <= f.wo + 0.02) d = Math.min(d, Math.abs(a - f.a) - r);
    return underGap(d);
  };
  for (const side of SIDES) {
    for (let i = 0; i + 1 < rows.length; i++) {
      for (let j = 0; j + 1 < as.length; j++) {
        // a corner (the row's w, the column's a, held inside the hips: |a| <= w)
        const at = (wi: number, aj: number): readonly [number, number] => {
          const w = rows[wi]!;
          return [w, Math.max(-w, Math.min(w, as[aj]!))];
        };
        const cs = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)] as const;
        const ps = cs.map(([w, a]) => C.point(side, w, a, C.y(side, w, a)));
        const st = cs.map(([w, a]): UV => regionUv("paint", (w - P.crown) / (C.eave - P.crown), (a / w + 1) / 2));
        const co = cs.map(([w, a]) => times(LOK_CEILING, gap(w, a)));
        const [a, b, c, d] = ps as [V3, V3, V3, V3];
        const n1 = norm(cross(sub(b, a), sub(c, a)));
        boards.tri(a, b, c, n1[1] > 0 ? scale(n1, -1) : n1, st[0]!, st[1]!, st[2]!, [co[0]!, co[1]!, co[2]!]);
        const n2 = norm(cross(sub(c, a), sub(d, a)));
        boards.tri(a, c, d, n2[1] > 0 ? scale(n2, -1) : n2, st[0]!, st[2]!, st[3]!, [co[0]!, co[2]!, co[3]!]);
      }
    }
  }
  // the crown: the boards across the top, under the closed crown (in its frame's shade)
  const yc = C.yCrown;
  const crownShade = times(LOK_CEILING, underGap(0.03));
  boards.quad([C.cx - k, yc, C.cz - k], [C.cx + k, yc, C.cz - k], [C.cx + k, yc, C.cz + k], [C.cx - k, yc, C.cz + k], [0, -1, 0], [regionUv("paint", 0, 0), regionUv("paint", 0.2, 0), regionUv("paint", 0.2, 1), regionUv("paint", 0, 1)], crownShade);
  // the crown's ring frame (N / S full, E / W between them: no shared planes)
  for (const [si, side] of SIDES.entries()) {
    const ext = si % 2 === 0 ? k + fw : k - fw;
    squareMember(out, [C.point(side, k, -ext, yc + 0.005), C.point(side, k, ext, yc + 0.005)], fw, 0.16, "beam_b", 2 * ext, null);
  }
  // the 도리: round purlins on the 창방, crossing at the corners
  for (const side of SIDES) {
    const y = P.beamTop + P.doriRadius;
    roundBeam(out, C.point(side, P.beamLine, -P.beamEnd, y), C.point(side, P.beamLine, P.beamEnd, y), P.doriRadius, "beam_b");
  }
  // the 서까래: from the eave (rosette ends just inside the tiles' edge) in to the hips' 추녀 or the crown's frame
  for (const side of SIDES) {
    for (const { a, wo, wi } of rafters) {
      const ws = [wo, 2.75, P.beamLine, 1.8, 1.5, 1.2, 0.9, wi].filter((w) => w <= wo && w >= wi);
      if (ws[ws.length - 1] !== wi) ws.push(wi);
      const pts = [...new Set(ws)].map((w) => C.point(side, w, a, C.y(side, w, a) - 0.9 * r));
      rafterTube(out, pts, side.e, r, "rafter", 1.5, true);
    }
  }
  // the 추녀: one under each hip, from the eave's corner (its end's corners just inside the tiles' edge) to the crown's frame, resting on
  // the 도리's crossing
  for (const side of SIDES) {
    const ss = [C.eave - 0.07, 3.05, 2.75, P.beamLine, 1.8, 1.5, 1.2, 0.9, k + fw].filter((s) => s <= C.eave);
    // the hip at a = +w of this side (the corner it shares with the next side)
    const tops = ss.map((s) => C.point(side, s, s, C.y(side, s, s) + 0.005));
    squareMember(out, tops, HIP_HALF, 0.2, "rafter", 1.6, "buyeon_end");
  }
  const all = new TimberBuilder();
  appendShaded(all, boards, P.under.boards);
  appendShaded(all, out, P.under.members);
  return all.geometry();
}

/**
 * The tile roof (the `giwa` surface over the roof's faces with their own UVs, `unit` / tile): its faces, the crown closed under the ridge
 * cap (a low hip up to a short ridge inside it), and the eave edge — the tiles' thickness down to the ceiling's edge.
 */
export function pavilionRoof(faces: BufferGeometry, tile: number): BufferGeometry {
  const pos = faces.getAttribute("position");
  const nor = faces.getAttribute("normal");
  const uv = faces.getAttribute("uv");
  const out = new TimberBuilder();
  for (let i = 0; i < pos.count; i++) {
    out.P.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    out.N.push(nor ? nor.getX(i) : 0, nor ? nor.getY(i) : 1, nor ? nor.getZ(i) : 0);
    out.U.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    out.C.push(1, 1, 1);
  }
  const roof = new RoofHeights(faces);
  if (roof.empty) return out.geometry();
  const C = new PavilionCeiling(roof);
  const P = PAVILION;
  const planUv = (p: V3): UV => [p[0] / tile, p[2] / tile];
  // the crown: a low hip under the ridge cap
  const k = P.crown;
  const y0 = roof.at(C.cx + k + 0.01, C.cz) ?? roof.max[1];
  const ridge = 0.3;
  const yr = y0 + 0.15;
  const r0: V3 = [C.cx - ridge, yr, C.cz];
  const r1: V3 = [C.cx + ridge, yr, C.cz];
  const c00: V3 = [C.cx - k, y0, C.cz - k];
  const c10: V3 = [C.cx + k, y0, C.cz - k];
  const c11: V3 = [C.cx + k, y0, C.cz + k];
  const c01: V3 = [C.cx - k, y0, C.cz + k];
  const face = (a: V3, b: V3, c: V3) => {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (n[1] < 0) n = scale(n, -1);
    out.tri(a, b, c, n, planUv(a), planUv(b), planUv(c), [1, 1, 1]);
  };
  face(c00, c10, r1);
  face(c00, r1, r0);
  face(c11, c01, r0);
  face(c11, r0, r1);
  face(c10, c11, r1);
  face(c01, c00, r0);
  // the eave edge: under the tiles' outer edge, down to the ceiling's
  const STEPS = 34;
  for (const side of SIDES) {
    for (let j = 0; j < STEPS; j++) {
      const aa = -C.eave + (2 * C.eave * j) / STEPS;
      const ab = -C.eave + (2 * C.eave * (j + 1)) / STEPS;
      const ya = C.eaveRoof(side, aa);
      const yb = C.eaveRoof(side, ab);
      const pa = C.point(side, C.eave, aa, ya);
      const pb = C.point(side, C.eave, ab, yb);
      const qa = C.point(side, C.eave, aa, ya - P.eaveDepth);
      const qb = C.point(side, C.eave, ab, yb - P.eaveDepth);
      // the tiles' courses seen end on: u along the eave, v down the edge
      const u0 = aa / tile;
      const u1 = ab / tile;
      const v = P.eaveDepth / tile;
      out.quad(qa, qb, pb, pa, side.o, [[u0, v], [u1, v], [u1, 0], [u0, 0]], [0.8, 0.8, 0.8]);
    }
  }
  return out.geometry();
}

/** The roof's four sides (outward, along the eave), for the tests. */
export const PAVILION_SIDES = SIDES;
