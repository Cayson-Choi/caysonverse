import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import fixture from "./lakeSeam.fixture.json";
import { lawnTopOf, type LakeSeam, type LawnTop, type SeamRect } from "./lakeModelPrep";
import { SEAM_UNCOVERED_MOVE, patchVillage } from "./lakeVillagePatch";

/**
 * The village lawn meeting the lake's on the REAL geometry (lakeSeam.fixture.json: village.glb's village_lm_11 LM_grass as loaded, and
 * lake.glb's ground as the game draws it (lake_ground_1..5 after lakeModelPrep: the trail's worn edge) and the outer ground as built,
 * within 2 m of the lake ground's whole outline and in three boxes: the north meadow with the north-west corner, the south-west corner
 * and the trail's entry; the seam's holes from lake.glb). Review 2026-12-04: the old sink dragged up to 33 m² of uncovered village lawn
 * down by 0.3–3.75 m (pits and see-through holes beside the bank at x 112).
 */
interface Prim {
  pos: number[];
  idx: number[];
}
const OUTLINE = fixture.outline as Array<[number, number, number, number]>;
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

describe("walking round the lake ground's whole outline (review 2026-12-04: no sky or void through the ground)", () => {
  const lakeLawn = topOf(geometryOf(fixture.lake, false));
  const root = new Group();
  const m = new MeshBasicMaterial();
  m.name = "LM_grass";
  const cell = new Mesh(geometryOf(fixture.village, false), m);
  cell.name = "village_lm_11_8";
  root.add(cell);
  patchVillage(root, { holes, ridgeCells: new Set(), lawnTop: lakeLawn });
  const village = topOf(cell.geometry);
  const grounds = [fixture.lake, fixture.lakeDirt, fixture.lakeMud, fixture.lakeGravel, fixture.lakeRock].filter((p) => p.idx.length > 0);
  const lake = lawnTopOf(grounds.map((p) => new Mesh(geometryOf(p, false))))!;
  const outer = topOf(geometryOf(fixture.outer, false));
  const max = (...v: Array<number | null>): number | null => v.reduce<number | null>((a, b) => (b === null ? a : a === null ? b : Math.max(a, b)), null);
  // every cm round the outline, with its normal out of the lake ground
  const walk: Array<{ x: number; z: number; ox: number; oz: number }> = [];
  for (const [ax, az, bx, bz] of OUTLINE) {
    const len = Math.hypot(bx - ax, bz - az);
    let ox = (bz - az) / len, oz = -(bx - ax) / len;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if (inHoles(mx + ox * 0.01, mz + oz * 0.01)) {
      ox = -ox;
      oz = -oz;
    }
    for (let k = 0, n = Math.round(len / 0.01); k <= n; k++) walk.push({ x: ax + ((bx - ax) * k) / n, z: az + ((bz - az) * k) / n, ox, oz });
  }

  it("the ground is there on both sides of the line, all the way round: no gap a centimetre wide", () => {
    expect(walk.length).toBeGreaterThan(42000); // 427 m
    const bad: string[] = [];
    for (const { x, z, ox, oz } of walk)
      for (const d of [0.005, 0.01, 0.02, 0.05]) {
        const ix = x - ox * d, iz = z - oz * d, uxo = x + ox * d, uzo = z + oz * d;
        if (max(lake(ix, iz), village(ix, iz)) === null && bad.length < 10) bad.push(`inside (${ix.toFixed(3)}, ${iz.toFixed(3)})`);
        if (max(village(uxo, uzo), outer(uxo, uzo)) === null && bad.length < 10) bad.push(`outside (${uxo.toFixed(3)}, ${uzo.toFixed(3)})`);
      }
    expect(bad).toEqual([]);
  });

  it("where the village lawn stands over the lake's ground at the line, the ground goes on down from its edge: nothing to see under it", () => {
    // a step up from the lake's ground to the village lawn's edge left open is a window under the village (the white triangle by the
    // trees at the north-west corner: the bank 2.2 m over the meadow). Across the line (2 mm either side) the topmost ground is
    // continuous: the apron goes on down from the edge, no window over a centimetre
    let steps = 0, worst = 0;
    const bad: string[] = [];
    for (const { x, z, ox, oz } of walk) {
      const edge = village(x + ox * 0.002, z + oz * 0.002);
      if (edge === null) continue;
      const lakeIn = lake(x - ox * 0.002, z - oz * 0.002);
      if (lakeIn === null || edge - lakeIn <= 0.01) continue;
      steps++;
      const ground = max(lakeIn, village(x - ox * 0.002, z - oz * 0.002))!;
      worst = Math.max(worst, edge - ground);
      if (edge - ground > 0.01 && bad.length < 10) bad.push(`(${x.toFixed(2)}, ${z.toFixed(2)}): edge ${edge.toFixed(3)}, 2 mm in ${ground.toFixed(3)}`);
    }
    expect(steps).toBeGreaterThan(500); // the bank's two ends (x 112) and the small steps along the meadow
    expect(bad).toEqual([]);
    expect(worst).toBeLessThanOrEqual(0.01);
  });
});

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
    // the trim alone left about 40 m² of the village lawn more than 10 cm over the lake's lawn (the dark wedges on the north meadow)
    expect(was.area).toBeGreaterThan(30);
    // now only the bank's ends stand over it (x 112: the village 2-2.5 m over the lake ground's edge), sloping down from the outline
    // into the meadow (the apron, at most APRON_MAX = 6 m on): nothing anywhere else
    const ends = [{ minX: 105, maxX: 119, minZ: 39, maxZ: 49 }, { minX: 105, maxX: 119, minZ: -70, maxZ: -63 }];
    const elsewhere = over((x, z) => (ends.some((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) ? null : v1(x, z)));
    expect(elsewhere.area).toBe(0);
    const now = over(v1);
    expect(now.area).toBeGreaterThan(5); // the ends do close (see the outline walk below)
    expect(now.area).toBeLessThan(was.area);
    // the north meadow's wedges (x 116–155, z 40–47) are gone
    for (let x = 116; x <= 155; x += 0.5)
      for (let z = 40; z <= 47; z += 0.5) {
        const g = lake(x, z), y = v1(x, z);
        if (g !== null && y !== null) expect(y - g, `(${x}, ${z})`).toBeLessThan(0.1);
      }
  });

  it("nothing of the ORIGINAL lawn outside the outline goes missing or moves (the trim's centre rule took the tips of 7 m triangles)", () => {
    // the baseline is the untrimmed lawn: the trim alone (v0) had already lost them (review 2026-12-04: notches of 0.3-0.5 m², about
    // 2.8 m² along x 113-152 on the north edge, e.g. (148,43)(148,50)(152,43); the white triangle by the trees at the north-west corner)
    const original = topOf(geometryOf(fixture.village, false));
    let checked = 0, lostByTrim = 0;
    const bad: string[] = [];
    for (const [x, z] of grid()) {
      if (inHoles(x, z)) continue;
      const a = original(x, z);
      if (a === null) continue;
      checked++;
      if (v0(x, z) === null) lostByTrim++;
      const b = v1(x, z);
      if ((b === null || Math.abs(b - a) > 1e-4) && bad.length < 8) bad.push(`(${x}, ${z}): ${a.toFixed(3)} -> ${b === null ? "gone" : b.toFixed(3)}`);
    }
    expect(checked).toBeGreaterThan(3000);
    expect(lostByTrim * cellArea).toBeGreaterThan(2); // what the old rule lost here (about 2.8 m²)
    expect(bad).toEqual([]);
    for (const [x, z] of [[113.2, 49.2], [112.05, 49.4], [120.3, 49.3], [141.3, 49.3], [149, 49.5]] as const) expect(v1(x, z), `(${x}, ${z})`).not.toBeNull();
  });

  it("every copy of a split corner sinks the same (the lawn splits corners at its light map's seams): no crack opens along their edge", () => {
    // every corner split into one copy per triangle: the worst case
    const split = geometryOf(fixture.village, true).toNonIndexed();
    const root = new Group();
    const m = new MeshBasicMaterial();
    m.name = "LM_grass";
    const cell = new Mesh(split, m);
    cell.name = "village_lm_11_8";
    root.add(cell);
    patchVillage(root, { holes, ridgeCells: new Set(), lawnTop: lake });
    const g = cell.geometry;
    expect(g).not.toBe(split);
    const p0 = split.getAttribute("position"), p1 = g.getAttribute("position");
    const ys = new Map<string, Set<number>>();
    let sunk = 0;
    for (let i = 0; i < p0.count; i++) {
      const k = `${Math.round(p0.getX(i) * 1e3)},${Math.round(p0.getY(i) * 1e3)},${Math.round(p0.getZ(i) * 1e3)}`;
      const y = Math.round(p1.getY(i) * 1e4);
      if (y !== Math.round(p0.getY(i) * 1e4)) sunk++;
      (ys.get(k) ?? ys.set(k, new Set()).get(k)!).add(y);
    }
    expect(sunk).toBeGreaterThan(10);
    const torn = [...ys].filter(([, v]) => v.size > 1).map(([k, v]) => `${k}: ${[...v].map((y) => y / 1e4).join(" / ")}`);
    expect(torn).toEqual([]);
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
    const onOutline = (x: number, z: number) => holes.some((r) => Math.abs(x - r.minX) < 1e-3 || Math.abs(x - r.maxX) < 1e-3 || Math.abs(z - r.minZ) < 1e-3 || Math.abs(z - r.maxZ) < 1e-3);
    let rings = 0;
    for (let i = was; i < pos.count; i++) {
      expect(n.getY(i)).toBeCloseTo(1, 5);
      // the point its uv is (the uv is linear in the position): a new corner on the outline (a cut's, or the apron's top along an edge)
      // has its own; an apron ring down in the meadow, that of the edge point it runs down from (on the outline, at most 6 m off)
      const ex = (uv.getX(i) - 0.25) * 7, ez = (uv.getY(i) + 0.5) * 7;
      expect(onOutline(ex, ez), `${pos.getX(i)}, ${pos.getZ(i)} from ${ex}, ${ez}`).toBe(true);
      const off = Math.hypot(ex - pos.getX(i), ez - pos.getZ(i));
      expect(off).toBeLessThan(6.01);
      if (off > 1e-3) rings++;
    }
    expect(rings).toBeGreaterThan(0);
    // the loader's geometry is never edited
    expect(Array.from(after.original.getAttribute("position").array.slice(0, 9))).toEqual(Array.from(Float32Array.from(fixture.village.pos.slice(0, 9), (v) => v / 1000)));
    after.patch.restore();
    expect(after.cell.geometry).toBe(after.original);
    before.patch.restore();
  });
});
