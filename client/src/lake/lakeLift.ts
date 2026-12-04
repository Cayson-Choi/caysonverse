// The lake's plants that the village lawn closes over where it meets the lake ground (lakeVillagePatch.ts's cover: the bank's ends at the
// north-west and south-west corners slope down into the meadow) stand on that lawn instead of inside it. Review 2026-12-04: a forest tree's
// base 1.4-1.7 m and a shrub 2.3 m under the bank's end (trunks rising out of the mound's top, shrubs gone).

import { Matrix4, type InstancedMesh } from "three";
import type { LawnTop } from "./lakeModelPrep";

/** A plant's base more than this (m) under the village lawn is lifted (less is the lawn's own grass round its foot). */
export const LIFT_MIN = 0.03;
/**
 * It stands on the lowest of the lawn round its foot (this far, m, all round: about a trunk's radius; on the bank's steep east face the
 * uphill side goes into the slope, the downhill side touches it, nothing floats) and this much (m) into it.
 */
export const LIFT_R = 0.2;
export const LIFT_SINK = 0.03;
const RING: ReadonlyArray<readonly [number, number]> = Array.from({ length: 6 }, (_, k) => [Math.cos((k * Math.PI) / 3) * LIFT_R, Math.sin((k * Math.PI) / 3) * LIFT_R] as const);

/** The height a plant whose base is at (x, y, z) stands at: lifted onto the lawn that buries it, else y itself. Never lower. */
export function liftedBase(cover: LawnTop, x: number, y: number, z: number): number {
  const c = cover(x, z);
  if (c === null || c <= y + LIFT_MIN) return y;
  let low = c;
  for (const [dx, dz] of RING) {
    const h = cover(x + dx, z + dz);
    if (h !== null) low = Math.min(low, h);
  }
  return Math.max(y, low - LIFT_SINK);
}

/** Lift the instances of these meshes whose base (their world position) the lawn buries; returns the undo. */
export function liftInstances(meshes: readonly InstancedMesh[], cover: LawnTop): () => void {
  const undo: Array<() => void> = [];
  const m = new Matrix4();
  const w = new Matrix4();
  const inv = new Matrix4();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    inv.copy(mesh.matrixWorld).invert();
    const arr = mesh.instanceMatrix.array as Float32Array;
    const saved: Array<[number, Float32Array]> = [];
    for (let i = 0; i < mesh.count; i++) {
      m.fromArray(arr, i * 16);
      w.multiplyMatrices(mesh.matrixWorld, m);
      const e = w.elements;
      const y = liftedBase(cover, e[12], e[13], e[14]);
      if (y === e[13]) continue;
      saved.push([i, arr.slice(i * 16, i * 16 + 16)]);
      e[13] = y;
      m.multiplyMatrices(inv, w).toArray(arr, i * 16);
    }
    if (saved.length === 0) continue;
    const bounds = (): void => {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.boundingSphere) mesh.computeBoundingSphere();
      if (mesh.boundingBox) mesh.computeBoundingBox();
    };
    bounds();
    undo.push(() => {
      for (const [i, v] of saved) arr.set(v, i * 16);
      bounds();
    });
  }
  return () => {
    for (const u of undo.reverse()) u();
    undo.length = 0;
  };
}
