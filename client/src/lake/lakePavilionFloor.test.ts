import { describe, expect, it } from "vitest";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "three";
import { LAKE_PAVILION_FLOOR, lakePavilionFloorBox, openLakePavilionGaps, underlayLakePavilion } from "./lakePavilionFloor";

/** A pavilion: two floor boards (0..0.05) with a gap, a bench above them, on the lake model's own coordinates. */
function pavilion(): Group {
  const root = new Group();
  const wood = new MeshStandardMaterial({ name: "M_lake_wood" });
  const mesh = (name: string, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new Mesh(new BoxGeometry(w, h, d).toNonIndexed(), wood);
    m.name = name;
    m.position.set(x, y, z);
    root.add(m);
  };
  mesh("lake_pavilion_2", 6, 0.05, 0.14, 112, 0.025, 30.575);
  mesh("lake_pavilion_2", 6, 0.05, 0.14, 112, 0.025, 30.725);
  mesh("lake_pavilion_2", 2.4, 0.06, 0.4, 112, 0.42, 31);
  // another facility's wood low on the ground: not the pavilion's
  mesh("lake_pier_2", 3, 0.05, 3, 120, 0.025, 30);
  return root;
}

describe("the lake pavilion's floor underlay", () => {
  it("covers exactly the floor boards, inside their thickness", () => {
    const root = pavilion();
    const box = lakePavilionFloorBox(root)!;
    expect(box.min.x).toBeCloseTo(109, 5);
    expect(box.max.x).toBeCloseTo(115, 5);
    expect(box.min.z).toBeCloseTo(30.505, 5);
    expect(box.max.z).toBeCloseTo(30.795, 5);
    const n = root.children.length;
    const under = underlayLakePavilion(root)!;
    expect(root.children.length).toBe(n + 1);
    const pos = under.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getY(i)).toBeCloseTo(LAKE_PAVILION_FLOOR.lift, 6);
      expect(pos.getY(i)).toBeLessThan(0.05);
      expect(pos.getX(i)).toBeGreaterThanOrEqual(109 - LAKE_PAVILION_FLOOR.margin - 1e-5);
      expect(pos.getX(i)).toBeLessThanOrEqual(115 + LAKE_PAVILION_FLOOR.margin + 1e-5);
    }
    // facing up
    under.geometry.computeVertexNormals();
    expect(under.geometry.getAttribute("normal").getY(0)).toBeCloseTo(1, 6);
  });

  it("the floor boards' long sides go (their light-map lines); their tops, their ends and the bench stay; the cached geometry is untouched", () => {
    const root = pavilion();
    const meshes = root.children.filter((o) => o.name === "lake_pavilion_2") as Mesh[];
    const before = meshes.map((m) => m.geometry);
    const counts = before.map((g) => (g.index ? g.index.count : g.getAttribute("position").count) / 3);
    const { geometries, dropped } = openLakePavilionGaps(root);
    // two boards x two long sides x two triangles; the bench is above the floor
    expect(dropped).toBe(8);
    expect(geometries).toHaveLength(2);
    for (const [i, m] of meshes.entries()) {
      if (i < 2) {
        expect(m.geometry).not.toBe(before[i]);
        expect(m.geometry.index!.count / 3).toBe(counts[i]! - 4);
        // the cached glTF's geometry keeps every triangle
        expect(before[i]!.index ? before[i]!.index!.count / 3 : before[i]!.getAttribute("position").count / 3).toBe(counts[i]);
      } else expect(m.geometry).toBe(before[i]);
    }
    // the pier's low wood is not the pavilion's
    const pier = root.children.find((o) => o.name === "lake_pier_2") as Mesh;
    expect(pier.geometry.index).toBeNull();
  });

  it("no pavilion, no underlay", () => {
    const root = new Group();
    expect(underlayLakePavilion(root)).toBeNull();
    expect(root.children.length).toBe(0);
  });
});
