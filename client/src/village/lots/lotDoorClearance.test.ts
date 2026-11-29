import { Group, Matrix4, Object3D, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { REAL_DOORS, hangOn, leafParts, type LeafSpec } from "./lotDoors";
import { HINGE_IRON, HINGE_KNUCKLE, triBoxOverlap } from "./lotDoorCheck";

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

describe("the church door's iron straps clear the jamb (owner 2026-11-29: 교회 정문이 열릴 때 쇠 경첩 장식이 벽에 살짝 닿아요)", () => {
  // the church's leaves in door space as dressLotDoors hangs them: the 2.2 m opening, the hinge stile 12 mm off each jamb
  const gap = REAL_DOORS.lot_church_main.hingeGap;
  const ht = 0.048;
  const leaves: LeafSpec[] = [
    { s0: -1.1 + gap, s1: -0.0222, hinge: "s0", y0: 0.035, y1: 3.375, ht },
    { s0: 0.0222, s1: 1.1 - gap, hinge: "s1", y0: 0.035, y1: 3.375, ht },
  ];
  /**
   * The hinge stile's vertices of a kit (within HINGE_IRON of the axis: what passes the jamb) in (u: from the hinge axis into the leaf, w:
   * out of the room face), the knuckles on the axis left out.
   */
  const around = (L: LeafSpec, pos: number[]) => {
    const hingeS = L.hinge === "s0" ? L.s0 : L.s1;
    const into = L.hinge === "s0" ? 1 : -1;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < pos.length; i += 3) {
      const u = (pos[i]! - hingeS) * into;
      const w = pos[i + 2]! + ht;
      const r = Math.hypot(u, w);
      if (r >= HINGE_KNUCKLE && r <= HINGE_IRON) pts.push([u, w]);
    }
    return pts;
  };

  it("hangs the church's leaves a hinge gap of at least 1 cm (and at most 1.5 cm: shut, it still sits in its frame)", () => {
    expect(gap).toBeGreaterThanOrEqual(0.01);
    expect(gap).toBeLessThanOrEqual(0.015);
  });

  it("keeps every strap, nail head and terminal on the leaf: nothing past the hinge stile's edge", () => {
    for (const L of leaves) {
      const { metal } = leafParts("church", L, [0.5, 0.35, 0.2], [0.1, 0.1, 0.1]);
      const pts = around(L, metal.g.pos);
      expect(pts.length).toBeGreaterThan(50);
      for (const [u] of pts) expect(u).toBeGreaterThanOrEqual(-0.001);
    }
  });

  it("swings oak and iron shut -> 90 deg open about the room-face hinge corner without crossing the jamb's face", () => {
    for (const L of leaves) {
      const { oak, metal } = leafParts("church", L, [0.5, 0.35, 0.2], [0.1, 0.1, 0.1]);
      const pts = [...around(L, oak.g.pos), ...around(L, metal.g.pos)];
      let nearest = Infinity;
      for (let k = 0; k <= 40; k++) {
        const th = (k / 40) * (Math.PI / 2);
        for (const [u, w] of pts) nearest = Math.min(nearest, u * Math.cos(th) + w * Math.sin(th));
      }
      // the jamb's face is `gap` behind the hinge axis: at least 1 cm of air all the way
      expect(nearest + gap).toBeGreaterThanOrEqual(0.01);
    }
  });
});
