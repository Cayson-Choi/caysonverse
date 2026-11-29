import { Group, Matrix4, Object3D, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { REAL_DOORS, hangOn } from "./lotDoors";
import { triBoxOverlap } from "./lotDoorCheck";

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

describe("the library door's clearance (owner 2026-11-29: 도서관 문이 열릴 때 벽에 5cm쯤 닿아요)", () => {
  it("tells a triangle inside, touching or beside a box apart", () => {
    const min = v(0, 0, 0);
    const max = v(1, 1, 1);
    expect(triBoxOverlap(v(0.5, 0.5, 0.5), v(2, 0.5, 0.5), v(0.5, 2, 0.5), min, max)).toBe(true);
    expect(triBoxOverlap(v(1, -1, -1), v(1, 3, -1), v(1, -1, 3), min, max)).toBe(true); // a wall face on the box's own face
    expect(triBoxOverlap(v(1.011, -1, -1), v(1.011, 3, -1), v(1.011, -1, 3), min, max)).toBe(false); // 11 mm off it
    expect(triBoxOverlap(v(2, 2, 0), v(3, 2, 0), v(2, 3, 0), min, max)).toBe(false);
    // a sliver past the box's corner: the boxes overlap, only the triangle's own plane separates them; moved in, it cuts the corner
    expect(triBoxOverlap(v(2.15, -0.05, 0.5), v(-0.05, 2.15, 0.5), v(2.15, -0.05, 0.6), min, max)).toBe(false);
    expect(triBoxOverlap(v(1.95, -0.05, 0.5), v(-0.05, 1.95, 0.5), v(1.95, -0.05, 0.6), min, max)).toBe(true);
  });

  it("hangs the library's leaves a hinge gap of at least 1 cm off their jambs", () => {
    expect(REAL_DOORS.lot_library_main.hingeGap).toBeGreaterThanOrEqual(0.01);
  });

  it("moves a leaf's hinge axis without moving the leaf", () => {
    const parent = new Group();
    parent.position.set(-50, 0, 15);
    parent.rotation.y = Math.PI / 2;
    const pivot = new Group();
    pivot.position.set(0.3, 0, 1.1);
    pivot.rotation.y = 0.2;
    parent.add(pivot);
    const leaf = new Object3D();
    leaf.position.set(0, 0.035, 0.04);
    leaf.scale.set(1, 0.98, 1);
    pivot.add(leaf);
    parent.updateMatrixWorld(true);
    const before = leaf.matrixWorld.clone();
    const axisBefore = new Vector3().setFromMatrixPosition(pivot.matrixWorld);
    const along = v(0, 0, -1);
    hangOn(pivot, leaf, along, 0.019);
    parent.updateMatrixWorld(true);
    const after = leaf.matrixWorld.clone();
    for (let i = 0; i < 16; i++) expect(after.elements[i]!).toBeCloseTo(before.elements[i]!, 9);
    const axisAfter = new Vector3().setFromMatrixPosition(pivot.matrixWorld);
    expect(axisAfter.clone().sub(axisBefore).distanceTo(along.clone().multiplyScalar(0.019))).toBeLessThan(1e-9);
    // turning it now turns about the new axis: a point on that axis stays put
    pivot.rotation.y += Math.PI / 2;
    parent.updateMatrixWorld(true);
    expect(new Vector3().setFromMatrixPosition(pivot.matrixWorld).distanceTo(axisAfter)).toBeLessThan(1e-9);
    expect(new Matrix4().copy(leaf.matrixWorld).equals(after)).toBe(false);
  });
});
