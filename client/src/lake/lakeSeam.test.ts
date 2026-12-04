import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import fixture from "./lakeSeam.fixture.json";
import { lawnTopOf, type LakeSeam, type LawnTop, type SeamRect } from "./lakeModelPrep";
import { SEAM_UNCOVERED_MOVE, patchVillage } from "./lakeVillagePatch";

/**
 * The village lawn meeting the lake's on the REAL geometry (lakeSeam.fixture.json: village.glb's village_lm_11 LM_grass and lake.glb's
 * lake_ground LM_grass triangles around the lake ground's outline, the north meadow with the north-west corner, the south-west corner and
 * the trail's entry; the seam's holes from lake.glb). Review 2026-12-04: the old sink dragged up to 33 m² of uncovered village lawn down by
 * 0.3–3.75 m (pits and see-through holes beside the bank at x 112).
 */
interface Prim {
  pos: number[];
  idx: number[];
}
const holes = fixture.holes as SeamRect[];
const boxes = fixture.boxes as SeamRect[];

function geometryOf(p: Prim, uv: boolean): BufferGeometry {
  const g = new BufferGeometry();
  const pos = Float32Array.from(p.pos, (v) => v / 1000);
  g.setAttribute("position", new BufferAttribute(pos, 3));
  if (uv) {
    // a uv that is a linear function of the position (as the lawn's lightmap uv is, near enough): a new corner's must be its own
    const t = new Float32Array((pos.length / 3) * 2);
    for (let i = 0; i < pos.length / 3; i++) {
      t[i * 2] = pos[i * 3]! / 7 + 0.25;
      t[i * 2 + 1] = pos[i * 3 + 2]! / 7 - 0.5;
    }
    g.setAttribute("uv", new BufferAttribute(t, 2));
    const n = new Float32Array(pos.length);
    for (let i = 0; i < pos.length / 3; i++) n[i * 3 + 1] = 1;
    g.setAttribute("normal", new BufferAttribute(n, 3));
  }
  g.setIndex(p.idx);
  return g;
}
const topOf = (g: BufferGeometry): LawnTop => lawnTopOf([new Mesh(g)])!;
const inHoles = (x: number, z: number) => holes.some((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ);
/** Every 25 cm of the fixture's boxes (the outline's own lines left out: the two grounds' edges meet there). */
function* grid(): Generator<[number, number]> {
  for (const b of boxes)
    for (let x = b.minX + 0.125; x < b.maxX; x += 0.25)
      for (let z = b.minZ + 0.125; z < b.maxZ; z += 0.25) {
        if (holes.some((r) => Math.abs(x - r.minX) < 0.01 || Math.abs(x - r.maxX) < 0.01 || Math.abs(z - r.minZ) < 0.01 || Math.abs(z - r.maxZ) < 0.01)) continue;
        yield [x, z];
      }
}

function patched(seam: Partial<LakeSeam>) {
  const root = new Group();
  const m = new MeshBasicMaterial();
  m.name = "LM_grass";
  const cell = new Mesh(geometryOf(fixture.village, true), m);
  cell.name = "village_lm_11_8";
  root.add(cell);
  const original = cell.geometry;
  const patch = patchVillage(root, { holes, ridgeCells: new Set(), ...seam });
  return { cell, original, patch };
}

describe("the village lawn at the lake ground's outline, on the real geometry", () => {
  const lake = topOf(geometryOf(fixture.lake, false));
  const before = patched({}); // the trim alone (no lake lawn height: nothing sinks)
  const after = patched({ lawnTop: lake });
  const v0 = topOf(before.cell.geometry);
  const v1 = topOf(after.cell.geometry);
  const cellArea = 0.25 * 0.25;

  it("no village lawn the lake's lawn does not cover moves more than a few cm, and none goes missing (no pit, no hole)", () => {
    let checked = 0, worst = 0;
    const bad: string[] = [];
    for (const [x, z] of grid()) {
      if (lake(x, z) !== null) continue;
      const a = v0(x, z);
      if (a === null) continue;
      checked++;
      const b = v1(x, z);
      if (b === null) {
        if (bad.length < 8) bad.push(`(${x}, ${z}): gone`);
        continue;
      }
      worst = Math.max(worst, Math.abs(b - a));
      if (Math.abs(b - a) > SEAM_UNCOVERED_MOVE + 1e-3 && bad.length < 8) bad.push(`(${x}, ${z}): ${a.toFixed(2)} -> ${b.toFixed(2)}`);
    }
    expect(checked).toBeGreaterThan(5000);
    expect(bad).toEqual([]);
    expect(worst).toBeLessThanOrEqual(SEAM_UNCOVERED_MOVE + 1e-3);
    // the review's own points: the bank's west face by the north-west corner and the south-west corner keep their height
    for (const [x, z] of [[111, 46], [111, 47.5], [110, 48.9], [109, -72], [110.5, -74], [113, 50.5]] as const) expect(v1(x, z)!, `(${x}, ${z})`).toBeCloseTo(v0(x, z)!, 2);
    // outside the outline nothing moves at all
    for (const [x, z] of grid()) if (!inHoles(x, z) && v0(x, z) !== null) expect(Math.abs(v1(x, z)! - v0(x, z)!)).toBeLessThan(1e-4);
  });

  it("the straddling triangles go under the lake's lawn: what stands over it is only the bank's end on the outline", () => {
    const over = (top: LawnTop) => {
      let area = 0, far = 0;
      for (const [x, z] of grid()) {
        const g = lake(x, z);
        const y = top(x, z);
        if (g === null || y === null || y - g <= 0.1) continue;
        area += cellArea;
        // how far inside the outline it stands
        const d = Math.min(...holes.filter((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ).map((r) => Math.min(x - r.minX, r.maxX - x, z - r.minZ, r.maxZ - z)));
        if (d > 2.5) far += cellArea;
      }
      return { area, far };
    };
    const was = over(v0);
    const now = over(v1);
    // the trim alone left about 40 m² of the village lawn more than 10 cm over the lake's lawn (the dark wedges on the north meadow)
    expect(was.area).toBeGreaterThan(30);
    expect(now.area).toBeLessThan(was.area * 0.2);
    // and what is left hugs the outline (the bank's ends at x 112, where the village stands 2 m over the lake ground's edge)
    expect(now.far).toBe(0);
    // the north meadow's wedges (x 116–155, z 40–47) are gone
    for (let x = 116; x <= 155; x += 0.5)
      for (let z = 40; z <= 47; z += 0.5) {
        const g = lake(x, z), y = v1(x, z);
        if (g !== null && y !== null) expect(y - g, `(${x}, ${z})`).toBeLessThan(0.1);
      }
  });

  it("the cut triangles' new corners carry their edge's uv and normal, and restore gives the original back", () => {
    const g = after.cell.geometry;
    expect(g).not.toBe(after.original);
    const pos = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    const n = g.getAttribute("normal");
    const was = after.original.getAttribute("position").count;
    expect(pos.count).toBeGreaterThan(was); // corners on the outline were added
    expect(uv.count).toBe(pos.count);
    expect(n.count).toBe(pos.count);
    for (let i = was; i < pos.count; i++) {
      expect(uv.getX(i)).toBeCloseTo(pos.getX(i) / 7 + 0.25, 4);
      expect(uv.getY(i)).toBeCloseTo(pos.getZ(i) / 7 - 0.5, 4);
      expect(n.getY(i)).toBeCloseTo(1, 5);
      // every new corner lies on the outline
      expect(holes.some((r) => Math.abs(pos.getX(i) - r.minX) < 1e-3 || Math.abs(pos.getX(i) - r.maxX) < 1e-3 || Math.abs(pos.getZ(i) - r.minZ) < 1e-3 || Math.abs(pos.getZ(i) - r.maxZ) < 1e-3)).toBe(true);
    }
    // the loader's geometry is never edited
    expect(Array.from(after.original.getAttribute("position").array.slice(0, 9))).toEqual(Array.from(Float32Array.from(fixture.village.pos.slice(0, 9), (v) => v / 1000)));
    after.patch.restore();
    expect(after.cell.geometry).toBe(after.original);
    before.patch.restore();
  });
});
