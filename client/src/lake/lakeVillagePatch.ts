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

/** Where a straddling triangle is tested against the lake's ground (barycentric weights of its corners b and c). */
const SINK_SAMPLES: ReadonlyArray<readonly [number, number]> = (() => {
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= 8; i++) for (let j = 0; i + j <= 8; j++) out.push([i / 8, j / 8]);
  return out;
})();
/** The most a corner sinks (m), and the clearance it sinks to under the lake's ground. */
const SINK_MAX = 4;
const SINK_CLEAR = 0.06;

/**
 * The village lawn's triangles that still straddle the lake lawn's edge (their centre outside: big 7 m triangles on its north edge)
 * rose up to 1.3 m over the lake's ground: dark wedges cut across its hills. Their corners inside the lake lawn sink (each by what
 * its triangles need, at most SINK_MAX) until the triangle is under the lake's ground wherever that ground is; the outer corners
 * stay, so the village's slope meets the lake's near the lake ground's own edge. New positions for the vertices that move, or null.
 */
export function sinkUnderLake(geo: BufferGeometry, tx: number, ty: number, tz: number, top: LawnTop): BufferAttribute | null {
  const pos = geo.getAttribute("position") as BufferAttribute | undefined;
  if (!pos) return null;
  const index = geo.index;
  const triCount = Math.floor((index ? index.count : pos.count) / 3);
  const corner = (t: number, k: number): number => (index ? index.getX(t * 3 + k) : t * 3 + k);
  const sink = new Map<number, number>();
  const cx = [0, 0, 0], cy = [0, 0, 0], cz = [0, 0, 0];
  const ins = [false, false, false];
  for (let t = 0; t < triCount; t++) {
    let any = false;
    for (let k = 0; k < 3; k++) {
      const i = corner(t, k);
      cx[k] = pos.getX(i) + tx;
      cy[k] = pos.getY(i) + ty;
      cz[k] = pos.getZ(i) + tz;
      ins[k] = inRect(LAKE_LAWN, cx[k]!, cz[k]!);
      any ||= ins[k]!;
    }
    if (!any) continue;
    // the sink this triangle needs: at each point over the lake's ground, its rise over that ground shared by the inside corners' weight
    let need = 0;
    for (const [u, w] of SINK_SAMPLES) {
      const wts = [1 - u - w, u, w];
      let wIn = 0;
      for (let k = 0; k < 3; k++) if (ins[k]) wIn += wts[k]!;
      // next to the outer corners the triangle stays (the slope comes up to meet the village)
      if (wIn < 0.2) continue;
      const x = wts[0]! * cx[0]! + wts[1]! * cx[1]! + wts[2]! * cx[2]!;
      const z = wts[0]! * cz[0]! + wts[1]! * cz[1]! + wts[2]! * cz[2]!;
      const h = top(x, z);
      if (h === null) continue;
      const rise = wts[0]! * cy[0]! + wts[1]! * cy[1]! + wts[2]! * cy[2]! - h + SINK_CLEAR;
      if (rise > 0) need = Math.max(need, rise / wIn);
    }
    if (need <= 0) continue;
    need = Math.min(need, SINK_MAX);
    for (let k = 0; k < 3; k++) if (ins[k]) sink.set(corner(t, k), Math.max(sink.get(corner(t, k)) ?? 0, need));
  }
  if (sink.size === 0) return null;
  const out = pos.clone();
  for (const [i, d] of sink) out.setY(i, pos.getY(i) - d);
  return out;
}

/** A copy of `geo` sharing its attributes and index (the patch's own geometry, freed by `restore`). */
function shareCopy(geo: BufferGeometry): BufferGeometry {
  const out = new BufferGeometry();
  for (const name of Object.keys(geo.attributes)) out.setAttribute(name, geo.getAttribute(name));
  out.setIndex(geo.index);
  for (const g of geo.groups) out.addGroup(g.start, g.count, g.materialIndex);
  out.boundingSphere = geo.boundingSphere?.clone() ?? null;
  out.boundingBox = geo.boundingBox?.clone() ?? null;
  return out;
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
    // what still straddles the lake lawn's edge sinks under the lake's ground where it rose over it
    const sunk = lawn && seam.lawnTop ? sinkUnderLake(t?.geometry ?? geo, e[12], e[13], e[14], seam.lawnTop) : null;
    if (!t && !sunk) return;
    const next = t?.geometry ?? shareCopy(geo);
    if (sunk) next.setAttribute("position", sunk);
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
