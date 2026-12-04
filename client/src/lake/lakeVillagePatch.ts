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
import { DEFAULT_SEAM, cellKey, type LakeSeam, type LawnTop, type SeamRect } from "./lakeModelPrep";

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
 * lake lawn near its south-east corner: a lighter / darker wedge cut across the meadow. A village lawn triangle whose centre is in the lake
 * lawn's footprint goes too (the lake ground covers it).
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
/** A vertex this close (m) to a cut line is on it. */
const ON_LINE = 1e-4;

export interface SeamedLawn {
  geometry: BufferGeometry;
  /** Triangles cut at the outline, and corners sunk. */
  clipped: number;
  sunk: number;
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
export function sinkUnderLake(geo: BufferGeometry, tx: number, ty: number, tz: number, top: LawnTop, cut: readonly SeamRect[]): SeamedLawn | null {
  const pos = geo.getAttribute("position") as BufferAttribute | undefined;
  if (!pos || cut.length === 0 || geo.groups.length > 0 || Object.keys(geo.morphAttributes).length > 0) return null;
  const names = Object.keys(geo.attributes);
  const sources = names.map((n) => geo.getAttribute(n) as BufferAttribute);
  if (sources.some((a) => (a as unknown as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute)) return null;
  const index = geo.index;
  const triCount = Math.floor((index ? index.count : pos.count) / 3);
  const corner = (t: number, k: number): number => (index ? index.getX(t * 3 + k) : t * 3 + k);
  const inCut = (x: number, z: number): boolean => cut.some((r) => inRect(r, x, z));
  // strictly inside: every point around it is inside too (a corner on the outline, or on its notch, is not)
  const D = 1e-3;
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
      const into = inCut(cx / p.length, cz / p.length) ? inner : keep;
      for (let k = 1; k + 1 < p.length; k++) into.push(p[0]!, p[k]!, p[k + 1]!);
    }
  }
  // the corners that may sink: strictly inside the outline and in no triangle that is not (never one an outside piece shares)
  const fixed = new Set(keep);
  const need = new Map<number, number>();
  const cap = new Map<number, number>();
  const tri = [0, 0, 0];
  const ins = [false, false, false];
  const wts = [0, 0, 0];
  for (let t = 0; t < inner.length; t += 3) {
    let any = false;
    for (let k = 0; k < 3; k++) {
      tri[k] = inner[t + k]!;
      ins[k] = !fixed.has(tri[k]!) && strictlyIn(xs[tri[k]!]!, zs[tri[k]!]!);
      any ||= ins[k]!;
    }
    if (!any) continue;
    for (const [u, w] of SINK_SAMPLES) {
      wts[0] = 1 - u - w;
      wts[1] = u;
      wts[2] = w;
      let wIn = 0;
      for (let k = 0; k < 3; k++) if (ins[k]) wIn += wts[k]!;
      if (wIn <= 0) continue;
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 3; k++) {
        x += wts[k]! * xs[tri[k]!]!;
        y += wts[k]! * ys[tri[k]!]!;
        z += wts[k]! * zs[tri[k]!]!;
      }
      const h = top(x, z);
      if (h === null) {
        // the lake's lawn does not cover this point: it may not visibly move
        for (let k = 0; k < 3; k++) if (ins[k]) cap.set(tri[k]!, Math.min(cap.get(tri[k]!) ?? Infinity, SEAM_UNCOVERED_MOVE / wIn));
        continue;
      }
      const rise = y - h + SINK_CLEAR;
      if (rise > 0) for (let k = 0; k < 3; k++) if (ins[k]) need.set(tri[k]!, Math.max(need.get(tri[k]!) ?? 0, Math.min(rise / wIn, SINK_MAX)));
    }
  }
  const sink = new Map<number, number>();
  for (const [i, d] of need) {
    const s = Math.min(d, cap.get(i) ?? Infinity);
    if (s > 0) sink.set(i, s);
  }
  // cut but nothing to sink: the pieces would draw just what was there
  if (sink.size === 0) return null;
  // the copy: every attribute with the new corners (interpolated along their edge: the pieces draw what their triangle drew)
  const count = xs.length;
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
    const attr = new BufferAttribute(arr, size, src.normalized);
    attr.name = src.name;
    out.setAttribute(names[n]!, attr);
  });
  const p = out.getAttribute("position") as BufferAttribute;
  for (let i = pos.count; i < count; i++) p.setXYZ(i, xs[i]! - tx, ys[i]! - ty, zs[i]! - tz);
  for (const [i, d] of sink) p.setY(i, ys[i]! - d - ty);
  const all = [...keep, ...inner];
  out.setIndex(count > 65535 ? new Uint32BufferAttribute(all, 1) : new Uint16BufferAttribute(all, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return { geometry: out, clipped, sunk: sink.size };
}

/** Patch a clone of the village model. Safe to call again on the same clone (the second call finds nothing to take out). */
export function patchVillage(root: Object3D, seam: LakeSeam = DEFAULT_SEAM): VillagePatch {
  holes = seam.holes;
  const stats: PatchStats = { meshes: 0, trianglesRemoved: 0, instancesRemoved: 0 };
  const undo: Array<() => void> = [];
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
    const t = trimGeometry(geo, e[12], e[14], WATER.test(mesh.name) ? "centre" : "wholly", lawn);
    // what still straddles the lake ground's outline is cut at it, and the pieces inside sink under the lake's ground where they rose
    // over it (the trimmed copy, never drawn, is let go)
    const seamed = lawn && seam.lawnTop ? sinkUnderLake(t?.geometry ?? geo, e[12], e[13], e[14], seam.lawnTop, seam.holes) : null;
    if (!t && !seamed) return;
    const next = seamed?.geometry ?? t!.geometry;
    mesh.geometry = next;
    stats.meshes++;
    stats.trianglesRemoved += t?.removed ?? 0;
    undo.push(() => {
      mesh.geometry = geo;
      next.dispose();
    });
  });
  return {
    stats,
    restore() {
      for (const u of undo.reverse()) u();
      undo.length = 0;
    },
  };
}
