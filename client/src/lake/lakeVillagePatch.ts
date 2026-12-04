// Design 11.1: the village model is NOT rebuilt for the lake. Once the lake is drawn this patch edits the loaded clone of
// village.glb (the file stays as it is): what the old model drew inside the lake's zone R is taken out of the clone —
//  - every mesh: the triangles that lie wholly inside R (the old backdrop lake and its basin, the old 호숫가 정자 and 짧은 잔교);
//  - the old water quads (they are huge, a few triangles, the lake disc): the triangles whose centre is inside R;
//  - instanced forest (`inst__*`): the instances inside R.
// What the design calls by node name (lake_pavilion, lake_pier, backdrop_water, ground_outer, backdrop_near) is merged into
// per-cell meshes in the shipped village.glb (village_lm_21, village_water_2x, village_backdrop...), so the patch works on
// positions, not names: it knows only the rectangle R. The waterfall's pool and the creek lie outside R and are never touched.
//
// Geometry is never edited in place (the loader's cache owns it): a trimmed mesh gets a copy sharing the attributes with a new
// index, and `restore()` puts the original back and disposes the copy. Idempotent: patching a clone twice does nothing more.

import { BufferAttribute, BufferGeometry, Matrix4, Uint16BufferAttribute, Uint32BufferAttribute, type InstancedMesh, type Mesh, type Object3D } from "three";
import { LAKE_AREA } from "@caysonverse/shared/village/lakeLayout";
import { DEFAULT_SEAM, cellKey, topOfTriangles, type LakeSeam, type LawnTop, type SeamRect } from "./lakeModelPrep";

/** The zone R: the lake area (the greybox's cut; lake.glb brings its own seam rectangles, `extras.lake.seam`). */
export const LAKE_CUT = LAKE_AREA;

/** The village's far forest on the backdrop hills: hidden under lake.glb's ridge (`lake_ridge` covers them). */
const FAR_FOREST = /^inst__far_/;

/** Meshes the patch never touches (the sky, the moon, the invisible collision boxes). */
const KEEP = /^(village_sky|fountain_moon|col__|light__|seat__)/;
/** The old water: cut by the triangle's centre, not wholly (its quads reach far past R). */
const WATER = /^village_water_/;

export interface PatchStats {
  meshes: number;
  trianglesRemoved: number;
  instancesRemoved: number;
}

export interface VillagePatch {
  stats: PatchStats;
  /**
   * The village lawn's height where it is drawn inside the lake ground's outline (the cut pieces and the bank's ends' aprons), null
   * elsewhere; undefined when nothing of it is. The lake lifts its plants that this lawn would bury onto it (lakeLift.ts).
   */
  cover?: LawnTop;
  restore(): void;
}

let holes: readonly SeamRect[] = [LAKE_CUT];
// edges count as inside: a village triangle on the seam between two holes (x 112: ground hole | backdrop hole) is inside their union
const inRect = (r: SeamRect, x: number, z: number): boolean => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ;
const inside = (x: number, z: number): boolean => holes.some((r) => inRect(r, x, z));

/**
 * A copy of `geo` without the triangles `drop` says (by the three vertices' world x and z; `tx`, `tz` = the mesh's offset),
 * or null when none is dropped. Whole index groups (multi-material meshes) are kept intact with their ranges recomputed.
 */
export function trimGeometry(
  geo: BufferGeometry,
  tx: number,
  tz: number,
  mode: "wholly" | "centre",
  alsoCentreIn?: SeamRect,
): { geometry: BufferGeometry; removed: number } | null {
  const pos = geo.getAttribute("position") as BufferAttribute | undefined;
  if (!pos) return null;
  const index = geo.index;
  const triCount = index ? index.count / 3 : pos.count / 3;
  const get = (t: number, k: number): number => (index ? index.getX(t * 3 + k) : t * 3 + k);
  const groups = geo.groups.length > 0 ? geo.groups : [{ start: 0, count: triCount * 3, materialIndex: 0 }];
  const kept: number[] = [];
  const newGroups: Array<{ start: number; count: number; materialIndex: number }> = [];
  let removed = 0;
  for (const g of groups) {
    const start = kept.length;
    const t0 = g.start / 3;
    const t1 = (g.start + g.count) / 3;
    for (let t = t0; t < t1; t++) {
      const a = get(t, 0);
      const b = get(t, 1);
      const c = get(t, 2);
      const ax = pos.getX(a) + tx, az = pos.getZ(a) + tz;
      const bx = pos.getX(b) + tx, bz = pos.getZ(b) + tz;
      const cx = pos.getX(c) + tx, cz = pos.getZ(c) + tz;
      const mx = (ax + bx + cx) / 3;
      const mz = (az + bz + cz) / 3;
      const drop = (alsoCentreIn !== undefined && inRect(alsoCentreIn, mx, mz)) || (mode === "wholly" ? inside(ax, az) && inside(bx, bz) && inside(cx, cz) : inside(mx, mz));
      if (drop) removed++;
      else kept.push(a, b, c);
    }
    newGroups.push({ start, count: kept.length - start, materialIndex: g.materialIndex ?? 0 });
  }
  if (removed === 0) return null;
  const out = new BufferGeometry();
  for (const name of Object.keys(geo.attributes)) out.setAttribute(name, geo.getAttribute(name));
  for (const [name, list] of Object.entries(geo.morphAttributes)) (out.morphAttributes as Record<string, unknown>)[name] = list;
  const big = pos.count > 65535;
  out.setIndex(big ? new Uint32BufferAttribute(kept, 1) : new Uint16BufferAttribute(kept, 1));
  if (geo.groups.length > 0) for (const g of newGroups) out.addGroup(g.start, g.count, g.materialIndex);
  out.boundingSphere = geo.boundingSphere?.clone() ?? null;
  out.boundingBox = geo.boundingBox?.clone() ?? null;
  return { geometry: out, removed };
}

/**
 * The village lawn's triangles that only straddle the lake zone's edge stayed ("wholly" inside drops none of them) and slope up to 0.8 m over the
 * lake lawn near its south-east corner: a lighter / darker wedge cut across the meadow. Without the lake lawn's height (no `lawnTop`: the
 * greybox's seam) a village lawn triangle whose centre is in the lake lawn's footprint goes too (the lake ground covers it); with it the
 * triangle is cut at the outline instead (sinkUnderLake: the centre rule took the tips of 7 m triangles outside it).
 */
const VILLAGE_LAWN = /^village_lm_[0-9]+_[0-9]+$/;
const LAKE_LAWN: SeamRect = { minX: 95.5, maxX: 190, minZ: -70, maxZ: 46.5 };
const m4 = new Matrix4();
const ZERO = new Matrix4().makeScale(0, 0, 0);

/** Where a lawn triangle inside the lake ground's outline is tested against the lake's ground (barycentric weights of its corners b and c). */
const SINK_SAMPLES: ReadonlyArray<readonly [number, number]> = (() => {
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= 8; i++) for (let j = 0; i + j <= 8; j++) out.push([i / 8, j / 8]);
  return out;
})();
/** The most a corner sinks (m), and the clearance it sinks to under the lake's ground. */
const SINK_MAX = 4;
const SINK_CLEAR = 0.06;
/**
 * The most (m) the village lawn may move where the lake's lawn does not cover it: nothing outside the lake ground's outline moves at all
 * (the pieces there keep their corners), and inside it a point the lake's lawn does not reach (its dirt, a path) moves at most this.
 */
export const SEAM_UNCOVERED_MOVE = 0.03;
/**
 * A corner this close (m) to a cut line is on it: the cut leaves it whole, with no sliver a hair wide beside it (the lawn's corners sit up
 * to half a millimetre off the outline's lines; review 2026-12-04: 147 new triangles under 2 mm thin). Nothing moves for it: the pieces
 * still tile their triangle exactly, one of them reaching that hair over the line.
 */
const ON_LINE = 2e-3;
/** An inside piece standing this much (m) over the lake's lawn once sunk is taken out (only the bank's ends: elsewhere the two meet); the apron
 * below closes the step that leaves at the outline. */
const SEAM_STANDS = 0.1;
/** An inside piece the lake's lawn covers all over is taken out too if any of it is less than this (m) under that lawn. */
const SEAM_UNDER = 0.03;
/**
 * The apron: a step (m) of the lawn's edge over the lake's lawn it closes; its slope (rise over run: about 31 degrees, a little under the
 * winter noon sun's height, so it casts no hard shadow of its own on the meadow) and the farthest it runs (m); its march (m).
 */
const APRON_STEP = 0.005;
const APRON_SLOPE = 0.6;
const APRON_MAX = 6;
const APRON_MARCH = 0.05;
/** The apron's corners along its edge at most this far apart (m): each finds its own foot, so the strip follows the step as it changes. */
const APRON_SEGMENT = 0.5;
/** Rings of the apron from its edge to its foot (it follows the village's own ground and the lake's lawn on its way down). */
const APRON_RINGS = 6;
/** Within this (m) over the lake's lawn the apron is the lake's lawn: it goes just under it (no fight for the same pixels). */
const APRON_MEETS = 0.05;
/** An edge shorter than this (m) is none (the lawn's degenerate triangles: two copies of a corner a hair apart). */
const APRON_TINY = 1e-3;
/** Strips' ends this close (m) meet at one corner. */
const APRON_JOIN = 0.005;
/** Round an outside corner of the lawn's edge the apron turns in steps of at most this (radians: 15 degrees). */
const APRON_FAN = Math.PI / 12;
/** The village lawn's own height (its original triangles near the outline) is looked up in buckets this big (m). */
const RAW_CELL = 2;

export interface SeamedLawn {
  geometry: BufferGeometry;
  /** Triangles cut at the outline, and corners sunk. */
  clipped: number;
  sunk: number;
  /** Inside pieces still over the lake's lawn once sunk (taken out), and the apron's triangles. */
  dropped: number;
  apron: number;
  /** What it draws inside the outline (the pieces kept there and the apron), in world space: x, y, z of each corner. */
  cover: Float32Array;
}

/**
 * The village lawn's triangles that straddle the lake ground's outline (`cut`: the seam's holes; their centre outside, so the trim keeps
 * them: big 7 m triangles on its north edge, the bank at x 112) rose up to 1.3 m over the lake's ground: dark wedges cut across its
 * hills. Review 2026-12-04: sinking their inside corners dragged the part outside the outline down with them (pits up to 3.75 m in the
 * village lawn at the north-west and south-west corners, see-through holes beside the bank). Now each such triangle is cut AT the
 * outline (new corners on it, every attribute interpolated: the pieces draw exactly the triangle they came from); the pieces outside
 * stay as they were, and only the corners strictly inside the outline sink (what the pieces' points over the lake's lawn need, at most
 * SINK_MAX; capped to SEAM_UNCOVERED_MOVE where the lake's lawn is not), so the piece slopes from the outline down under the lake's
 * ground. What stays over that ground is the village's own height on the outline itself (the bank's end, where the two grounds
 * differ). A copy with its own attributes, or null when nothing sinks.
 */
export function sinkUnderLake(
  geo: BufferGeometry,
  tx: number,
  ty: number,
  tz: number,
  top: LawnTop,
  cut: readonly SeamRect[],
): SeamedLawn | null {
  const pos = geo.getAttribute("position") as BufferAttribute | undefined;
  if (!pos || cut.length === 0 || geo.groups.length > 0 || Object.keys(geo.morphAttributes).length > 0) return null;
  const names = Object.keys(geo.attributes);
  const sources = names.map((n) => geo.getAttribute(n) as BufferAttribute);
  if (sources.some((a) => (a as unknown as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute)) return null;
  const index = geo.index;
  const triCount = Math.floor((index ? index.count : pos.count) / 3);
  const corner = (t: number, k: number): number => (index ? index.getX(t * 3 + k) : t * 3 + k);
  const inCut = (x: number, z: number): boolean => cut.some((r) => inRect(r, x, z));
  // strictly inside: every point around it is inside too (a corner on the outline, or on its notch, is not; nor one ON_LINE off it)
  const D = ON_LINE + 5e-4;
  const strictlyIn = (x: number, z: number): boolean =>
    inCut(x + D, z) && inCut(x - D, z) && inCut(x, z + D) && inCut(x, z - D) && inCut(x + D, z + D) && inCut(x + D, z - D) && inCut(x - D, z + D) && inCut(x - D, z - D);
  // world positions, the new corners appended (a new corner: its edge's two ends and where along it)
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    xs.push(pos.getX(i) + tx);
    ys.push(pos.getY(i) + ty);
    zs.push(pos.getZ(i) + tz);
  }
  const made: Array<readonly [number, number, number]> = [];
  const memo = new Map<string, number>();
  // the edge's cut keyed by its ends (either order): the neighbouring triangle cuts their shared edge at the very same new corner
  const cutEdge = (a: number, b: number, xAxis: boolean, v: number): number => {
    const p = Math.min(a, b), q = Math.max(a, b);
    const key = `${p},${q},${xAxis ? "x" : "z"},${v}`;
    let i = memo.get(key);
    if (i === undefined) {
      const s = xAxis ? xs : zs;
      const t = (v - s[p]!) / (s[q]! - s[p]!);
      i = xs.length;
      xs.push(xAxis ? v : xs[p]! + t * (xs[q]! - xs[p]!));
      ys.push(ys[p]! + t * (ys[q]! - ys[p]!));
      zs.push(xAxis ? zs[p]! + t * (zs[q]! - zs[p]!) : v);
      made.push([p, q, t]);
      memo.set(key, i);
    }
    return i;
  };
  // a convex polygon's two sides of an axis line (null: all on one side)
  const split = (poly: number[], xAxis: boolean, v: number): [number[], number[]] | null => {
    const s = xAxis ? xs : zs;
    const d = poly.map((i) => s[i]! - v);
    if (d.every((e) => e >= -ON_LINE) || d.every((e) => e <= ON_LINE)) return null;
    const lo: number[] = [], hi: number[] = [];
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k]!, b = poly[(k + 1) % poly.length]!;
      const da = d[k]!, db = d[(k + 1) % poly.length]!;
      if (da <= ON_LINE) lo.push(a);
      if (da >= -ON_LINE) hi.push(a);
      if ((da < -ON_LINE && db > ON_LINE) || (da > ON_LINE && db < -ON_LINE)) {
        const c = cutEdge(a, b, xAxis, v);
        lo.push(c);
        hi.push(c);
      }
    }
    return [lo, hi];
  };
  const near = (a: number, b: number, c: number): boolean => {
    const x0 = Math.min(xs[a]!, xs[b]!, xs[c]!), x1 = Math.max(xs[a]!, xs[b]!, xs[c]!);
    const z0 = Math.min(zs[a]!, zs[b]!, zs[c]!), z1 = Math.max(zs[a]!, zs[b]!, zs[c]!);
    return cut.some((r) => x1 >= r.minX && x0 <= r.maxX && z1 >= r.minZ && z0 <= r.maxZ);
  };
  // a piece reaching into a hole's inside (not only touching its outline)
  const overlaps = (poly: number[], r: SeamRect): boolean => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const i of poly) {
      x0 = Math.min(x0, xs[i]!);
      x1 = Math.max(x1, xs[i]!);
      z0 = Math.min(z0, zs[i]!);
      z1 = Math.max(z1, zs[i]!);
    }
    return x1 > r.minX + ON_LINE && x0 < r.maxX - ON_LINE && z1 > r.minZ + ON_LINE && z0 < r.maxZ - ON_LINE;
  };
  const keep: number[] = [];
  // the pieces of the triangles near the outline that stay outside it: the only ones that can share a corner or an edge with the inside
  // (a triangle not near it has every corner outside the holes, off their outline too). The passes below walk these, never the whole lawn
  // (review 2026-12-04: string keys over all 18k triangles of the lawn took ~400 ms on a desktop, every time the patch ran)
  const keepNear: number[] = [];
  const inner: number[] = [];
  let clipped = 0;
  for (let t = 0; t < triCount; t++) {
    const a = corner(t, 0), b = corner(t, 1), c = corner(t, 2);
    if (!near(a, b, c)) {
      keep.push(a, b, c);
      continue;
    }
    // hole by hole, the part still inside the hole's sides so far is cut by its next side (what falls outside is not cut again): convex
    // pieces each wholly inside one hole or outside them all, and a neighbour cuts the shared edge where this triangle does
    let polys: number[][] = [[a, b, c]];
    for (const r of cut) {
      const next: number[][] = [];
      for (const p of polys) {
        if (!overlaps(p, r)) {
          next.push(p);
          continue;
        }
        let rest: number[] | null = p;
        for (const [xAxis, v, hiInside] of [[true, r.minX, true], [true, r.maxX, false], [false, r.minZ, true], [false, r.maxZ, false]] as const) {
          const s = split(rest, xAxis, v);
          if (!s) continue;
          const [lo, hi] = s;
          const out = hiInside ? lo : hi;
          if (out.length >= 3) next.push(out);
          rest = hiInside ? hi : lo;
          if (rest.length < 3) {
            rest = null;
            break;
          }
        }
        if (rest) next.push(rest);
      }
      polys = next;
    }
    if (polys.length > 1) clipped++;
    for (const p of polys) {
      let cx = 0, cz = 0;
      for (const i of p) {
        cx += xs[i]!;
        cz += zs[i]!;
      }
      const inside = inCut(cx / p.length, cz / p.length);
      for (let k = 1; k + 1 < p.length; k++) {
        if (inside) inner.push(p[0]!, p[k]!, p[k + 1]!);
        else {
          keep.push(p[0]!, p[k]!, p[k + 1]!);
          keepNear.push(p[0]!, p[k]!, p[k + 1]!);
        }
      }
    }
  }
  // the corners that may sink: strictly inside the outline and in no triangle that is not (never one an outside piece shares). Keyed by
  // position, not index: the lawn splits a corner into copies (its light map's seams), and every copy must sink the same (review
  // 2026-12-04: copies sinking 0.5 m and 4 m opened cracks along the shared edge)
  // one number per position (a weld: the first corner seen there), asked only of the corners near the outline
  const welded = new Map<string, number>();
  const repOf: number[] = [];
  const at = (i: number): number => {
    const r = repOf[i];
    if (r !== undefined) return r;
    const k = `${Math.round(xs[i]! * 1e4)},${Math.round(ys[i]! * 1e4)},${Math.round(zs[i]! * 1e4)}`;
    let w = welded.get(k);
    if (w === undefined) {
      w = welded.size;
      welded.set(k, w);
    }
    repOf[i] = w;
    return w;
  };
  const fixed = new Set<number>();
  for (const i of keepNear) fixed.add(at(i));
  const need = new Map<number, number>();
  const cap = new Map<number, number>();
  // the lake's lawn under each inside piece's samples, asked once (the drop below asks the same points; +Infinity: not covered; NaN: not asked)
  const S = SINK_SAMPLES.length;
  const under = new Float64Array((inner.length / 3) * S).fill(NaN);
  const lawnAt = (t: number, s: number): number => {
    let h = under[(t / 3) * S + s]!;
    if (Number.isNaN(h)) {
      const a = inner[t]!, b = inner[t + 1]!, c = inner[t + 2]!;
      const [u, w] = SINK_SAMPLES[s]!;
      const wa = 1 - u - w;
      h = top(wa * xs[a]! + u * xs[b]! + w * xs[c]!, wa * zs[a]! + u * zs[b]! + w * zs[c]!) ?? Infinity;
      under[(t / 3) * S + s] = h;
    }
    return h;
  };
  const tri = [0, 0, 0];
  const rep = [0, 0, 0];
  const ins = [false, false, false];
  const wts = [0, 0, 0];
  const needT = [0, 0, 0];
  const capT = [0, 0, 0];
  for (let t = 0; t < inner.length; t += 3) {
    let any = false;
    for (let k = 0; k < 3; k++) {
      tri[k] = inner[t + k]!;
      rep[k] = at(tri[k]!);
      ins[k] = !fixed.has(rep[k]!) && strictlyIn(xs[tri[k]!]!, zs[tri[k]!]!);
      any ||= ins[k]!;
      needT[k] = -Infinity;
      capT[k] = Infinity;
    }
    if (!any) continue;
    for (let s = 0; s < S; s++) {
      const [u, w] = SINK_SAMPLES[s]!;
      wts[0] = 1 - u - w;
      wts[1] = u;
      wts[2] = w;
      let wIn = 0;
      for (let k = 0; k < 3; k++) if (ins[k]) wIn += wts[k]!;
      if (wIn <= 0) continue;
      const h = lawnAt(t, s);
      if (h === Infinity) {
        // the lake's lawn does not cover this point: it may not visibly move
        for (let k = 0; k < 3; k++) if (ins[k]) capT[k] = Math.min(capT[k]!, SEAM_UNCOVERED_MOVE / wIn);
        continue;
      }
      const y = wts[0] * ys[tri[0]!]! + wts[1] * ys[tri[1]!]! + wts[2] * ys[tri[2]!]!;
      const rise = y - h + SINK_CLEAR;
      if (rise > 0) for (let k = 0; k < 3; k++) if (ins[k]) needT[k] = Math.max(needT[k]!, Math.min(rise / wIn, SINK_MAX));
    }
    for (let k = 0; k < 3; k++) {
      if (!ins[k]) continue;
      if (needT[k]! > -Infinity) need.set(rep[k]!, Math.max(need.get(rep[k]!) ?? 0, needT[k]!));
      if (capT[k]! < Infinity) cap.set(rep[k]!, Math.min(cap.get(rep[k]!) ?? Infinity, capT[k]!));
    }
  }
  // every corner at a sinking position sinks, drawn or not (only one strictly inside the outline can be at one; the trim's left-overs
  // there are copies too)
  const sink = new Map<number, number>();
  for (let i = 0; i < xs.length; i++) {
    if (!strictlyIn(xs[i]!, zs[i]!)) continue;
    const k = at(i);
    const d = need.get(k);
    if (d === undefined) continue;
    const s = Math.min(d, cap.get(k) ?? Infinity);
    if (s > 0) sink.set(i, s);
  }
  // an inside piece still standing over the lake's lawn once sunk goes: it hangs from a corner ON the outline where the village stands
  // far over the lake ground (the bank at x 112 is 3 m high, the lake's ground 0.8 m: its east face was a slanted sheet over the lake);
  // the apron below closes that step instead. So does one the lake's lawn covers all over that still reaches up near it (review
  // 2026-12-04: pieces hanging from the outline, or held up by a corner over the lake's path, lay 0-2 cm over the lake's lawn on 5.7 m²:
  // two lawns in the same pixels flicker); with the lake's lawn under every point of it, nothing shows through where it was
  const after = (i: number): number => ys[i]! - (sink.get(i) ?? 0);
  const drawn: number[] = [...keep];
  const drawnNear: number[] = [...keepNear];
  const innerDrawn: number[] = [];
  let dropped = 0;
  for (let t = 0; t < inner.length; t += 3) {
    let stands = false, covered = true, close = false;
    const a = inner[t]!, b = inner[t + 1]!, c = inner[t + 2]!;
    const ya = after(a), yb = after(b), yc = after(c);
    for (let s = 0; s < S; s++) {
      const [u, w] = SINK_SAMPLES[s]!;
      const y = (1 - u - w) * ya + u * yb + w * yc, h = lawnAt(t, s);
      if (h === Infinity) covered = false;
      else if (y > h + SEAM_STANDS) {
        stands = true;
        break;
      } else if (y > h - SEAM_UNDER) close = true;
    }
    if (stands || (covered && close)) dropped++;
    else {
      drawn.push(inner[t]!, inner[t + 1]!, inner[t + 2]!);
      drawnNear.push(inner[t]!, inner[t + 1]!, inner[t + 2]!);
      innerDrawn.push(inner[t]!, inner[t + 1]!, inner[t + 2]!);
    }
  }
  // the apron: where the lawn's edge lies ON the outline over the lake's lawn (nothing of it continues inside: the bank's ends at the
  // north-west and south-west corners, up to 2.5 m over the lake ground), a strip from that edge down into the lake meadow until it is
  // under the lake's lawn, no higher than APRON_SLOPE down from the edge nor than the village's own ground there (the
  // bank's east face goes down to the meadow in a metre: the apron is that face; its ridge runs on into the lake at 3 m: the apron is a
  // hipped end at APRON_SLOPE). The bank's end slopes into the meadow instead of ending in the air (see-through under it, its underside
  // seen from the lake). An open edge only partly on the outline is closed where it is (review 2026-12-04: the ridge's edge x 112, z 45.5
  // to 50.5, half of it over the lake: the white triangle by the trees).
  const onOutline = (x: number, z: number): boolean => inCut(x, z) && !strictlyIn(x, z);
  const count0 = xs.length;
  // the apron's corners (from count0 on): each its attributes' source, an edge's two ends and where along it
  const extra: Array<readonly [number, number, number]> = [];
  const apron: number[] = [];
  // the apron's rings (its corners down in the meadow, not on the lawn's edge), and each one's place in its run (the copies of a run either
  // side of a seam share it)
  const rings: number[] = [];
  const ringPlace = new Map<number, string>();
  {
    // the village lawn's own height near the outline (its triangles as the trim left them, before any cut or sink): the highest over a
    // point. Not the triangles the trim took (wholly inside the outline): following those, the bank's end turned into the village's own
    // steep east face and the lake's ground beside it, in bands and patches (judged on screen, 2026-12-05); the lake's plants its hipped
    // end closes over stand on it instead (lakeLift.ts)
    const raw = new Map<number, number[]>();
    const bucket = (x: number, z: number): number => Math.floor(x / RAW_CELL) * 100003 + Math.floor(z / RAW_CELL);
    for (let t = 0; t < triCount; t++) {
      const a = corner(t, 0), b = corner(t, 1), c = corner(t, 2);
      if (!near(a, b, c)) continue;
      const x0 = Math.floor(Math.min(xs[a]!, xs[b]!, xs[c]!) / RAW_CELL), x1 = Math.floor(Math.max(xs[a]!, xs[b]!, xs[c]!) / RAW_CELL);
      const z0 = Math.floor(Math.min(zs[a]!, zs[b]!, zs[c]!) / RAW_CELL), z1 = Math.floor(Math.max(zs[a]!, zs[b]!, zs[c]!) / RAW_CELL);
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) {
          const k = cx * 100003 + cz;
          const list = raw.get(k);
          if (list) list.push(a, b, c);
          else raw.set(k, [a, b, c]);
        }
    }
    const rawTop = (x: number, z: number): number | null => {
      const list = raw.get(bucket(x, z));
      if (!list) return null;
      let best: number | null = null;
      for (let k = 0; k < list.length; k += 3) {
        const a = list[k]!, b = list[k + 1]!, c = list[k + 2]!;
        const e1x = xs[b]! - xs[a]!, e1z = zs[b]! - zs[a]!, e2x = xs[c]! - xs[a]!, e2z = zs[c]! - zs[a]!;
        const den = e1x * e2z - e2x * e1z;
        if (Math.abs(den) < 1e-9) continue;
        const px = x - xs[a]!, pz = z - zs[a]!;
        const u = (px * e2z - e2x * pz) / den, w = (e1x * pz - px * e1z) / den;
        if (u < -1e-5 || w < -1e-5 || u + w > 1 + 1e-5) continue;
        const y = ys[a]! + u * (ys[b]! - ys[a]!) + w * (ys[c]! - ys[a]!);
        if (best === null || y > best) best = y;
      }
      return best;
    };
    // the drawn edges near the outline (an edge on it is only ever shared by triangles near it), keyed by their ends' welds
    const edges = new Map<number, number>();
    const ek = (a: number, b: number): number => {
      const p = at(a), q = at(b);
      return p < q ? p * 4194304 + q : q * 4194304 + p;
    };
    for (let t = 0; t < drawnNear.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const e = ek(drawnNear[t + k]!, drawnNear[t + ((k + 1) % 3)]!);
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    // a point along an edge (its ends as they are), one corner per position
    const tops = new Map<string, number>();
    const pointOn = (a: number, b: number, t: number): number => {
      if (t <= 1e-6) return a;
      if (t >= 1 - 1e-6) return b;
      const x = xs[a]! + t * (xs[b]! - xs[a]!), y = after(a) + t * (after(b) - after(a)), z = zs[a]! + t * (zs[b]! - zs[a]!);
      const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
      let i = tops.get(key);
      if (i === undefined) {
        i = xs.length;
        xs.push(x);
        ys.push(y);
        zs.push(z);
        extra.push([a, b, t]);
        tops.set(key, i);
      }
      return i;
    };
    const sourceOf = (i: number): readonly [number, number, number] => (i < count0 ? [i, i, 0] : extra[i - count0]!);
    const flat = (i: number): string => `${Math.round(xs[i]! * 1e3)},${Math.round(zs[i]! * 1e3)}`;
    // the outline's lines change only at the holes' sides: an edge along x (z) is on it, or not, between two of their z (x)
    const xLines = cut.flatMap((r) => [r.minX, r.maxX]), zLines = cut.flatMap((r) => [r.minZ, r.maxZ]);
    const stepAt = (i: number, nx: number, nz: number): number | null => {
      const h = top(xs[i]! + nx * 0.02, zs[i]! + nz * 0.02);
      return h === null ? null : after(i) - h;
    };
    // the strips: two top corners, their inward normal; and at each top corner the strips that meet there with the direction their edge
    // leaves it. A corner is the strips' ends within APRON_JOIN of each other (the lawn's corners sit a millimetre or so off the outline's
    // lines: an edge along x 112 ends at z 45.501, the one along z 45.5 at x 112.000)
    const strips: Array<{ p: number; q: number; nx: number; nz: number }> = [];
    const meets: Array<{ x: number; z: number; list: Array<{ s: number; i: number; ex: number; ez: number }> }> = [];
    const meetCells = new Map<string, number[]>();
    const meetAt = (i: number): Array<{ s: number; i: number; ex: number; ez: number }> => {
      const x = xs[i]!, z = zs[i]!;
      const cx = Math.floor(x / APRON_JOIN), cz = Math.floor(z / APRON_JOIN);
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (const g of meetCells.get(`${cx + a},${cz + b}`) ?? []) if (Math.hypot(meets[g]!.x - x, meets[g]!.z - z) <= APRON_JOIN) return meets[g]!.list;
      const g = meets.length;
      meets.push({ x, z, list: [] });
      const key = `${cx},${cz}`;
      const cell = meetCells.get(key);
      if (cell) cell.push(g);
      else meetCells.set(key, [g]);
      return meets[g]!.list;
    };
    for (let t = 0; t < drawnNear.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const a = drawnNear[t + k]!, b = drawnNear[t + ((k + 1) % 3)]!;
        if (edges.get(ek(a, b)) !== 1) continue;
        const ex = xs[b]! - xs[a]!, ez = zs[b]! - zs[a]!;
        const el = Math.hypot(ex, ez);
        if (el < APRON_TINY) continue;
        // along one of the outline's lines: both ends on it (within ON_LINE: the cut leaves a corner that close where it is)
        const lineX = Math.abs(ez) > Math.abs(ex) ? xLines.find((v) => Math.abs(xs[a]! - v) <= ON_LINE && Math.abs(xs[b]! - v) <= ON_LINE) : undefined;
        const lineZ = Math.abs(ex) > Math.abs(ez) ? zLines.find((v) => Math.abs(zs[a]! - v) <= ON_LINE && Math.abs(zs[b]! - v) <= ON_LINE) : undefined;
        if (lineX === undefined && lineZ === undefined) continue;
        const alongZ = lineX !== undefined;
        const ts = [0, 1];
        for (const v of alongZ ? zLines : xLines) {
          const u = (v - (alongZ ? zs[a]! : xs[a]!)) / (alongZ ? ez : ex);
          if (u > 1e-6 && u < 1 - 1e-6) ts.push(u);
        }
        ts.sort((u, v) => u - v);
        for (let j = 0; j + 1 < ts.length; j++) {
          const t0 = ts[j]!, t1 = ts[j + 1]!;
          if ((t1 - t0) * el < APRON_TINY) continue;
          // its middle on the line, and into the lake ground: the side of the line strictly inside the outline
          const mx = lineX ?? xs[a]! + ((t0 + t1) / 2) * ex, mz = lineZ ?? zs[a]! + ((t0 + t1) / 2) * ez;
          if (!onOutline(mx, mz)) continue;
          let nx = alongZ ? 1 : 0, nz = alongZ ? 0 : 1;
          if (!strictlyIn(mx + nx * 0.01, mz + nz * 0.01)) {
            nx = -nx;
            nz = -nz;
            if (!strictlyIn(mx + nx * 0.01, mz + nz * 0.01)) continue;
          }
          const n = Math.max(1, Math.ceil(((t1 - t0) * el) / APRON_SEGMENT));
          const pts: number[] = [];
          for (let m = 0; m <= n; m++) pts.push(pointOn(a, b, t0 + ((t1 - t0) * m) / n));
          for (let m = 0; m < n; m++) {
            const p = pts[m]!, q = pts[m + 1]!;
            // the step anywhere along the piece (the lake's lawn need not be straight between its ends)
            let step = Math.max(stepAt(p, nx, nz) ?? 0, stepAt(q, nx, nz) ?? 0);
            for (let u = 0.25; u < 1; u += 0.25) {
              const h = top(xs[p]! + u * (xs[q]! - xs[p]!) + nx * 0.02, zs[p]! + u * (zs[q]! - zs[p]!) + nz * 0.02);
              if (h !== null) step = Math.max(step, after(p) + u * (after(q) - after(p)) - h);
            }
            if (step <= APRON_STEP) continue;
            const si = strips.length;
            strips.push({ p, q, nx, nz });
            const dx = xs[q]! - xs[p]!, dz = zs[q]! - zs[p]!;
            for (const [i, sx, sz] of [[p, dx, dz], [q, -dx, -dz]] as const) meetAt(i).push({ s: si, i, ex: sx, ez: sz });
          }
        }
      }
    // the run down from a top corner in a direction (one per corner and direction: the strips either side of it share it; `src`: the
    // corner whose attributes its rings take, by default its own. Two copies of a corner (the lawn splits its corners at its light map's
    // seams) each get their own run, in the same place: one run shared by both drew the light map's atlas between its charts across the
    // strip, in fine bands (review 2026-12-05: the south-west bank's end, x 112, z -69.5)): as far as
    // APRON_SLOPE takes the step there under the lake's lawn (at most APRON_MAX, never past the outline); its rings never over the line
    // at APRON_SLOPE nor the village's own ground (the bank's east face: the run is that face), and just under the lake's lawn where they
    // meet it
    const runs = new Map<string, number[]>();
    const runOf = (i: number, dx: number, dz: number, src = i): number[] => {
      const place = `${flat(i)}|${Math.round(dx * 1e3)},${Math.round(dz * 1e3)}`;
      const key = `${place}|${src}`;
      const had = runs.get(key);
      if (had) return had;
      const y0 = after(i);
      const edge = top(xs[i]! + dx * 0.02, zs[i]! + dz * 0.02);
      let reach = 0;
      while (reach + APRON_MARCH <= APRON_MAX + 1e-9 && inCut(xs[i]! + dx * (reach + APRON_MARCH), zs[i]! + dz * (reach + APRON_MARCH))) reach += APRON_MARCH;
      const end = Math.max(Math.min(APRON_MARCH, reach), Math.min(reach, (Math.max(0, y0 - (edge ?? y0)) + SINK_CLEAR) / APRON_SLOPE));
      const ring: number[] = [];
      let last = edge;
      for (let k = 1; k <= APRON_RINGS; k++) {
        const r = (end * k) / APRON_RINGS;
        const x = xs[i]! + dx * r, z = zs[i]! + dz * r;
        const h: number | null = top(x, z) ?? last;
        last = h;
        let y = Math.min(y0 - APRON_SLOPE * r, rawTop(x, z) ?? Infinity);
        if (h !== null && (y <= h + APRON_MEETS || k === APRON_RINGS)) y = Math.min(y, h - SINK_CLEAR);
        ring.push(xs.length);
        rings.push(xs.length);
        ringPlace.set(xs.length, `${place}#${k}`);
        xs.push(x);
        ys.push(y);
        zs.push(z);
        extra.push(sourceOf(src));
      }
      runs.set(key, ring);
      return ring;
    };
    // every apron triangle faces up as the lawn does (its corners counter-clockwise seen from above; an upright one as it comes)
    const face = (a: number, b: number, c: number): void => {
      const w = (zs[b]! - zs[a]!) * (xs[c]! - xs[a]!) - (xs[b]! - xs[a]!) * (zs[c]! - zs[a]!);
      if (w < -1e-9) apron.push(a, c, b);
      else apron.push(a, b, c);
    };
    const between = (u: number[], v: number[]): void => {
      for (let k = 0; k < APRON_RINGS; k++) {
        if (u[k] !== v[k]) face(u[k]!, v[k]!, v[k + 1]!);
        face(u[k]!, v[k + 1]!, u[k + 1]!);
      }
    };
    // each strip runs down its own inward normal
    for (const { p, q, nx, nz } of strips) between([p, ...runOf(p, nx, nz)], [q, ...runOf(q, nx, nz)]);
    // an outside corner of the lawn's edge (the bank's end: the lake ground wraps round it) is rounded: a fan of runs turning from one
    // strip's normal to the other's, so the end slopes down all round (the south side's long run at APRON_SLOPE turning into the east
    // face's short one). An inside corner (one strip's edge leaves it into the other's lake side) needs none: the two strips cross.
    // a copy of corner i (its place, after the sink) with corner j's attributes: one per pair
    const seamTops = new Map<string, number>();
    const seamTop = (i: number, j: number): number => {
      if (i === j) return i;
      const key = `${i}|${j}`;
      let c = seamTops.get(key);
      if (c === undefined) {
        c = xs.length;
        xs.push(xs[i]!);
        ys.push(after(i));
        zs.push(zs[i]!);
        extra.push(sourceOf(j));
        seamTops.set(key, c);
      }
      return c;
    };
    for (const { list } of meets) {
      const seen: Array<{ nx: number; nz: number; i: number; ex: number; ez: number }> = [];
      for (const m of list) {
        const st = strips[m.s]!;
        if (!seen.some((o) => o.nx * st.nx + o.nz * st.nz > 0.999)) seen.push({ nx: st.nx, nz: st.nz, i: m.i, ex: m.ex, ez: m.ez });
      }
      for (let a = 0; a < seen.length; a++)
        for (let b = a + 1; b < seen.length; b++) {
          const A = seen[a]!, B = seen[b]!;
          if (A.nx * B.ex + A.nz * B.ez > 1e-6 || B.nx * A.ex + B.nz * A.ez > 1e-6) continue;
          const cos = Math.max(-1, Math.min(1, A.nx * B.nx + A.nz * B.nz));
          const phi = Math.acos(cos);
          if (phi < 1e-3 || Math.PI - phi < 1e-3) continue;
          const n = Math.max(1, Math.ceil(phi / APRON_FAN));
          // the fan's runs start at A's corner; the first half takes A's attributes, the rest B's (the two strips' corners may be copies
          // from two charts of the light map, a millimetre apart: one fan face between them drew the atlas between the charts): at the
          // middle run the two meet as a seam, two copies in the same place, its top too (B's attributes at A's corner: with B's own
          // corner 0.6 mm off, a sliver of sky opened between the two halves, review 2026-12-05)
          const m = Math.floor(n / 2);
          const bTop = seamTop(A.i, B.i);
          const dir = (k: number): readonly [number, number] => {
            const t = k / n;
            const wa = Math.sin((1 - t) * phi) / Math.sin(phi), wb = Math.sin(t * phi) / Math.sin(phi);
            const dx = wa * A.nx + wb * B.nx, dz = wa * A.nz + wb * B.nz;
            const l = Math.hypot(dx, dz);
            return [dx / l, dz / l];
          };
          let prev = [A.i, ...runOf(A.i, A.nx, A.nz)];
          for (let k = 1; k <= n; k++) {
            if (k === m + 1) {
              const [dx, dz] = m === 0 ? [A.nx, A.nz] : dir(m);
              prev = [bTop, ...runOf(A.i, dx, dz, B.i)];
            }
            const [dx, dz] = dir(k);
            // the last is the other strip's own run (its corner may sit a millimetre off this one's)
            const next = k === n ? [B.i, ...runOf(B.i, B.nx, B.nz)] : k > m ? [bTop, ...runOf(A.i, dx, dz, B.i)] : [A.i, ...runOf(A.i, dx, dz)];
            between(prev, next);
            prev = next;
          }
        }
    }
  }
  // cut but nothing to sink, drop or close: the pieces would draw just what was there
  if (sink.size === 0 && dropped === 0 && apron.length === 0) return null;
  // the copy: every attribute with the new corners (interpolated along their edge: the pieces draw what their triangle drew) and the
  // apron's (its edge point's, the foot its top corner's)
  const count = xs.length;
  const slope = new Map<number, [number, number, number]>();
  // (the copies of a ring either side of a seam sum the faces of both: one normal)
  const byPlace = new Map<string, [number, number, number]>();
  for (const i of rings) {
    const k = ringPlace.get(i)!;
    const s = byPlace.get(k) ?? [0, 0, 0];
    byPlace.set(k, s);
    slope.set(i, s);
  }
  for (let t = 0; t < apron.length; t += 3) {
    const a = apron[t]!, b = apron[t + 1]!, c = apron[t + 2]!;
    const ux = xs[b]! - xs[a]!, uy = after(b) - after(a), uz = zs[b]! - zs[a]!;
    const vx = xs[c]! - xs[a]!, vy = after(c) - after(a), vz = zs[c]! - zs[a]!;
    // (twice the face's area long: the bigger faces count for more)
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) {
      const s = slope.get(i);
      if (s) {
        s[0] += nx;
        s[1] += ny;
        s[2] += nz;
      }
    }
  }
  for (const [i, s] of slope) {
    const l = Math.hypot(s[0], s[1], s[2]);
    if (l < 1e-12) {
      slope.delete(i);
      continue;
    }
    slope.set(i, [s[0] / l, s[1] / l, s[2] / l]);
  }
  const out = new BufferGeometry();
  sources.forEach((src, n) => {
    const size = src.itemSize;
    const Arr = src.array.constructor as new (length: number) => Float32Array;
    const arr = new Arr(count * size);
    arr.set(src.array as unknown as ArrayLike<number>);
    made.forEach(([p, q, t], e) => {
      const i = src.count + e;
      for (let k = 0; k < size; k++) arr[i * size + k] = arr[p * size + k]! + t * (arr[q * size + k]! - arr[p * size + k]!);
    });
    extra.forEach(([p, q, t], e) => {
      const i = count0 + e;
      for (let k = 0; k < size; k++) arr[i * size + k] = arr[p * size + k]! + t * (arr[q * size + k]! - arr[p * size + k]!);
    });
    // a ring's normal is its slope's (its faces' round it, by area), not the edge's it runs down from: the lawn's lighting and its steep
    // ground's side projection (groundNormals.ts) see the apron as the slope it is (review 2026-12-04)
    if (names[n] === "normal" && size === 3) for (const [i, v] of slope) arr.set(v, i * 3);
    const attr = new BufferAttribute(arr, size, src.normalized);
    attr.name = src.name;
    out.setAttribute(names[n]!, attr);
  });
  const p = out.getAttribute("position") as BufferAttribute;
  for (let i = pos.count; i < count; i++) p.setXYZ(i, xs[i]! - tx, ys[i]! - ty, zs[i]! - tz);
  for (const [i, d] of sink) p.setY(i, ys[i]! - d - ty);
  const all = [...drawn, ...apron];
  const within = [...innerDrawn, ...apron];
  const cover = new Float32Array(within.length * 3);
  within.forEach((i, k) => {
    cover[k * 3] = xs[i]!;
    cover[k * 3 + 1] = after(i);
    cover[k * 3 + 2] = zs[i]!;
  });
  out.setIndex(count > 65535 ? new Uint32BufferAttribute(all, 1) : new Uint16BufferAttribute(all, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return { geometry: out, clipped, sunk: sink.size, dropped, apron: apron.length / 3, cover };
}

/** Patch a clone of the village model. Safe to call again on the same clone (the second call finds nothing to take out). */
export function patchVillage(root: Object3D, seam: LakeSeam = DEFAULT_SEAM): VillagePatch {
  holes = seam.holes;
  const stats: PatchStats = { meshes: 0, trianglesRemoved: 0, instancesRemoved: 0 };
  const undo: Array<() => void> = [];
  const covers: Float32Array[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || KEEP.test(mesh.name)) return;
    const inst = o as InstancedMesh;
    if (inst.isInstancedMesh) {
      const attr = inst.instanceMatrix;
      const saved: Array<[number, Float32Array]> = [];
      for (let i = 0; i < inst.count; i++) {
        m4.fromArray(attr.array, i * 16);
        // the instance's world position: its translation plus the node's offset (the clone's nodes carry their own transform)
        const x = m4.elements[12] + inst.matrixWorld.elements[12];
        const z = m4.elements[14] + inst.matrixWorld.elements[14];
        const underRidge = FAR_FOREST.test(inst.name) && seam.ridgeCells.has(cellKey(x, z));
        if (!inside(x, z) && !underRidge) continue;
        saved.push([i, Float32Array.from(attr.array.slice(i * 16, i * 16 + 16))]);
        ZERO.toArray(attr.array as unknown as number[], i * 16);
      }
      if (saved.length > 0) {
        attr.needsUpdate = true;
        stats.instancesRemoved += saved.length;
        undo.push(() => {
          for (const [i, v] of saved) (attr.array as Float32Array).set(v, i * 16);
          attr.needsUpdate = true;
        });
      }
      return;
    }
    const geo = mesh.geometry;
    const lawn = VILLAGE_LAWN.test(mesh.name) && !Array.isArray(mesh.material) && mesh.material.name === "LM_grass" ? LAKE_LAWN : undefined;
    const e = mesh.matrixWorld.elements;
    // with the lake's lawn height known, a lawn triangle that straddles the outline is cut AT it (sinkUnderLake) instead of dropped by its
    // centre: dropping a 7 m triangle whose centre is over the lake ground took its tip outside the outline too (review 2026-12-04:
    // see-through notches of 0.3-0.5 m² along the north meadow's edge, the white triangle by the trees at the north-west corner)
    const seams = lawn !== undefined && seam.lawnTop !== undefined;
    const t = trimGeometry(geo, e[12], e[14], WATER.test(mesh.name) ? "centre" : "wholly", seams ? undefined : lawn);
    // what still straddles the lake ground's outline is cut at it, and the pieces inside sink under the lake's ground where they rose
    // over it (the trimmed copy, never drawn, is let go)
    const seamed = seams ? sinkUnderLake(t?.geometry ?? geo, e[12], e[13], e[14], seam.lawnTop!, seam.holes) : null;
    if (!t && !seamed) return;
    if (seamed && seamed.cover.length > 0) covers.push(seamed.cover);
    const next = seamed?.geometry ?? t!.geometry;
    mesh.geometry = next;
    stats.meshes++;
    stats.trianglesRemoved += t?.removed ?? 0;
    undo.push(() => {
      mesh.geometry = geo;
      next.dispose();
    });
  });
  let cover: LawnTop | undefined;
  if (covers.length > 0) {
    const all = new Float32Array(covers.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of covers) {
      all.set(c, at);
      at += c.length;
    }
    cover = topOfTriangles(all);
  }
  return {
    stats,
    cover,
    restore() {
      for (const u of undo.reverse()) u();
      undo.length = 0;
    },
  };
}
