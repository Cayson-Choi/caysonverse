import { describe, expect, it } from "vitest";
import { BoxGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three";
import { LIFT_MIN, LIFT_R, LIFT_SINK, liftInstances, liftedBase } from "./lakeLift";
import type { LawnTop } from "./lakeModelPrep";

// a bank's end: 2 m high at x <= 0, sloping down at 0.6 to x = 3.33, nothing beyond (the lake's own lawn there)
const bank: LawnTop = (x) => (x > 10 / 3 ? null : x <= 0 ? 2 : 2 - 0.6 * x);

describe("the lake's plants the village lawn buries stand on it (review 2026-12-04: trunks out of the mound's top)", () => {
  it("a buried base goes up onto the lowest of the lawn round its foot, just into it; one not buried stays", () => {
    // at x 1 the lawn is 1.4; round the foot (LIFT_R) its lowest is lower: the downhill side touches, the uphill one is in the slope
    const y = liftedBase(bank, 1, 0.5, 0);
    expect(y).toBeCloseTo(2 - 0.6 * (1 + LIFT_R) - LIFT_SINK, 5);
    expect(y).toBeLessThan(bank(1, 0)!);
    expect(liftedBase(bank, 1, 1.5, 0)).toBe(1.5); // over the lawn
    expect(liftedBase(bank, 1, 1.4 - LIFT_MIN / 2, 0)).toBe(1.4 - LIFT_MIN / 2); // its own grass round its foot
    expect(liftedBase(bank, 5, 0.2, 0)).toBe(0.2); // off the village lawn
    // never lower than it was (a lawn far lower round its foot than over it)
    expect(liftedBase((x, z) => (x === 0 && z === 0 ? 1 : 0.3), 0, 0.5, 0)).toBe(0.5);
  });

  it("lifts the buried instances of a mesh in world space, leaves the rest, and the undo puts them back", () => {
    const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 3);
    mesh.position.set(1, 0.25, 0); // the node's own offset (the file's nodes carry one)
    const scale = new Vector3(1.2, 1.2, 1.2);
    const places = [new Vector3(0, 0.25, 0), new Vector3(-0.5, 2.5, 0), new Vector3(9, 0, 0)]; // buried at x 1, over the bank, off it
    places.forEach((p, i) => mesh.setMatrixAt(i, new Matrix4().compose(p, new Quaternion(), scale)));
    const before = Float32Array.from(mesh.instanceMatrix.array);
    mesh.computeBoundingSphere();
    const r0 = mesh.boundingSphere!.center.y;
    const undo = liftInstances([mesh], bank);
    const m = new Matrix4();
    const at = (i: number) => {
      mesh.getMatrixAt(i, m);
      return new Vector3().setFromMatrixPosition(m.premultiply(mesh.matrixWorld));
    };
    expect(at(0).y).toBeCloseTo(liftedBase(bank, 1, 0.5, 0), 5);
    expect(at(0).x).toBeCloseTo(1, 6);
    expect(at(1).y).toBeCloseTo(2.75, 5);
    expect(at(2).y).toBeCloseTo(0.25, 6);
    // its scale is its own
    mesh.getMatrixAt(0, m);
    expect(new Vector3().setFromMatrixScale(m).x).toBeCloseTo(1.2, 5);
    expect(mesh.boundingSphere!.center.y).toBeGreaterThan(r0); // culled where it now stands
    undo();
    expect(Array.from(mesh.instanceMatrix.array)).toEqual(Array.from(before));
  });
  it("lift, undo, lift again gives the same matrices and bounds (the lake scene's effect re-runs: its cleanup undoes first); twice is once", () => {
    const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 2);
    mesh.position.set(0.5, 0, 0);
    [new Vector3(0.3, 0.2, 0), new Vector3(1.2, 0.1, 0.4)].forEach((p, i) => mesh.setMatrixAt(i, new Matrix4().compose(p, new Quaternion(), new Vector3(1, 1, 1))));
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox();
    const sphere0 = mesh.boundingSphere!.clone(), box0 = mesh.boundingBox!.clone();
    const undo1 = liftInstances([mesh], bank);
    const once = Float32Array.from(mesh.instanceMatrix.array);
    const sphere1 = mesh.boundingSphere!.clone(), box1 = mesh.boundingBox!.clone();
    expect(box1.min.y).toBeGreaterThan(box0.min.y);
    undo1();
    expect(mesh.boundingSphere!.equals(sphere0)).toBe(true);
    expect(mesh.boundingBox!.equals(box0)).toBe(true);
    const undo2 = liftInstances([mesh], bank);
    expect(Array.from(mesh.instanceMatrix.array)).toEqual(Array.from(once));
    expect(mesh.boundingSphere!.equals(sphere1)).toBe(true);
    expect(mesh.boundingBox!.equals(box1)).toBe(true);
    // lifting what is lifted moves nothing (no double lift)
    const undo3 = liftInstances([mesh], bank);
    expect(Array.from(mesh.instanceMatrix.array)).toEqual(Array.from(once));
    undo3();
    undo2();
    expect(mesh.boundingBox!.equals(box0)).toBe(true);
  });
});
