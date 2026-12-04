import { describe, expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Texture } from "three";
import { LAKE_AREA, LAKE_DECKS, LAKE_LAMPS, LAKE_SHOP } from "@caysonverse/shared/village/lakeLayout";
import { clapboardGeometry } from "./lakeOfficeJoinery";
import { DEFAULT_SEAM, cellKey, lawnTopOf, prepareLakeStructures, seamOf, smoothGroundNormals, structureMaterial } from "./lakeModelPrep";
import { lakeShoreField } from "./lakeWater";
import { groundNormals } from "../village/groundNormals";
import { LAWN_NORMAL_SMOOTHING } from "../village/villageModelPrep";

const onDeck = (x: number, z: number) => LAKE_DECKS.some((d) => x >= d.box.minX && x <= d.box.maxX && z >= d.box.minZ && z <= d.box.maxZ);

describe("the lake's lamps (D1 put 2-4 in the water; F stands them on the pier, B's model now has them there)", () => {
  it("lamps 2-4 now stand on a deck, inside its edge", () => {
    for (const k of [1, 2, 3]) expect(onDeck(LAKE_LAMPS[k]!.x, LAKE_LAMPS[k]!.z), `lamp ${k + 1}`).toBe(true);
  });
});

describe("the facilities' light-mapped materials", () => {
  it("cuts cedar courses around the counter opening and samples its original lightmap at the raised lips", () => {
    const src = new BufferGeometry();
    const z = LAKE_SHOP.maxZ;
    src.setAttribute("position", new Float32BufferAttribute([100, 1.5, z, 104, 1.5, z, 104, 0.4, z, 100, 0.4, z], 3));
    src.setAttribute("normal", new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    src.setAttribute("color", new Float32BufferAttribute(new Array(12).fill(1), 3));
    src.setAttribute("uv1", new Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    src.setIndex([0, 2, 1, 0, 3, 2]);
    const boards = clapboardGeometry(src);
    const p = boards.getAttribute("position"), bake = boards.getAttribute("uv1");
    const depths = new Set<number>();
    for (let i = 0; i < p.count; i++) {
      depths.add(Math.round((p.getZ(i) - z) * 1000));
      expect(p.getY(i)).toBeLessThanOrEqual(1.5);
      expect(bake.getX(i)).toBeCloseTo((p.getX(i) - 100) / 4, 4);
      expect(bake.getY(i)).toBeCloseTo((p.getY(i) - 0.4) / 1.1, 4);
    }
    expect(depths.has(24)).toBe(true);
    expect(depths.has(0)).toBe(true);
    boards.dispose();
    src.dispose();
  });
  const src = (over: Partial<MeshStandardMaterial> = {}) => Object.assign(new MeshStandardMaterial({ name: "M_lake_wood", color: "#aa8855", vertexColors: true }), over);
  it("a lit wood material becomes one light-mapped basic copy (the same copy every time), with B's colour and vertex colours", () => {
    const day = new Texture();
    const m = src();
    const a = structureMaterial(m, day);
    expect(a).toBeInstanceOf(MeshBasicMaterial);
    expect(a.lightMap).toBe(day);
    expect(a.vertexColors).toBe(true);
    expect(a.color.getHex()).toBe(m.color.getHex());
    expect(structureMaterial(m, day)).toBe(a);
  });
  it("prepareLakeStructures: glass and emissive keep their own material; helpers hide; a mesh without UV1 keeps its own", () => {
    const day = new Texture();
    const geo = new BufferGeometry();
    geo.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    geo.setAttribute("uv1", new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
    const wood = src();
    const glass = new MeshStandardMaterial({ name: "M_lake_glass", transparent: true, opacity: 0.4 });
    const bulb = new MeshStandardMaterial({ name: "M_lake_emit", emissive: "#ffeeaa", emissiveIntensity: 2 });
    const root = new Group();
    const mk = (name: string, m: MeshStandardMaterial, g = geo) => {
      const o = new Mesh(g, m);
      o.name = name;
      root.add(o);
      return o;
    };
    const a = mk("lake_pier", wood);
    const b = mk("lake_glass", glass);
    const c = mk("lake_bulb", bulb);
    const noUv = mk("lake_nouv", wood, new BufferGeometry().setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)));
    const helper = mk("col__lake_bench_1", wood);
    const r = prepareLakeStructures(root, day, null);
    expect((a.material as unknown as MeshBasicMaterial).lightMap).toBe(day);
    expect(b.material).toBe(glass);
    expect(c.material).toBe(bulb);
    expect(noUv.material).toBe(wood);
    expect(helper.visible).toBe(false);
    expect(r.glows.map((g) => g.material)).toEqual([bulb]);
  });
});

describe("the seam with the village (lake.glb extras.lake.seam)", () => {
  it("takes the file's rectangles and the ridge's footprint", () => {
    const ridge = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
    ridge.geometry.setAttribute("position", new Float32BufferAttribute([200, 5, 10, 201, 5, 11], 3));
    const s = seamOf({ lake: { seam: { groundHole: { minX: 95.5, maxX: 112, minZ: -69.5, maxZ: 45.5 }, backdropHole: { minX: 112, maxX: 190, minZ: -70, maxZ: 49 } } } }, ridge);
    expect(s.holes).toHaveLength(2);
    expect(s.ridgeCells.has(cellKey(200, 10))).toBe(true);
    expect(s.ridgeCells.has(cellKey(0, 0))).toBe(false);
  });
  it("without extras: the lake zone", () => {
    expect(seamOf(undefined, null).holes).toEqual([LAKE_AREA]);
    expect(DEFAULT_SEAM.ridgeCells.size).toBe(0);
  });
});

describe("the water's shore distance field", () => {
  it("is 0 on land and grows toward the middle", () => {
    const f = lakeShoreField();
    const { width, height } = f.texture.image as { width: number; height: number };
    const at = (x: number, z: number) => {
      const i = Math.floor(((x - f.box.minX) / (f.box.maxX - f.box.minX)) * width);
      const j = Math.floor(((z - f.box.minZ) / (f.box.maxZ - f.box.minZ)) * height);
      return (f.texture.image.data as Uint8Array)[(j * width + i) * 4]!;
    };
    expect(at(f.box.minX + 0.5, f.box.minZ + 0.5)).toBe(0);
    expect(at(150, -12)).toBeGreaterThan(at(114, -12));
  });
});

describe("the lake lawn's smooth normals (its ground comes without any)", () => {
  it("welds corners by position across uv seams, every face turned up, softened like the village's lawn; a mesh with normals keeps its own", () => {
    // a ridge along z at x 0: two faces sloping down to each side, the ridge's corners duplicated (a light-map seam), the east face wound down
    const g = new BufferGeometry();
    g.setAttribute(
      "position",
      new Float32BufferAttribute(
        [
          -2, 0, 0, 0, 2, 0, 0, 2, 4, -2, 0, 4, // west face's own corners
          0, 2, 0, 0, 2, 4, 2, 0, 4, 2, 0, 0, // east face's (the ridge again)
        ],
        3,
      ),
    );
    g.setIndex([0, 2, 1, 0, 3, 2, 7, 5, 4, 7, 6, 5]); // the east face's two wound down
    smoothGroundNormals(g);
    const n = g.getAttribute("normal");
    expect(n.count).toBe(8);
    expect(LAWN_NORMAL_SMOOTHING).toBeGreaterThan(0);
    expect(Array.from(n.array)).toEqual(Array.from(groundNormals(g, LAWN_NORMAL_SMOOTHING)));
    // the ridge: both sides' faces averaged to straight up, on both copies
    for (const i of [1, 2, 4, 5]) {
      expect(n.getX(i)).toBeCloseTo(0, 5);
      expect(n.getY(i)).toBeCloseTo(1, 5);
    }
    // the feet: their own face's tilt (45 degrees) softened toward the ridge's, turned up whatever the winding
    const r = Math.SQRT1_2;
    for (const [i, side] of [[0, -1], [6, 1]] as const) {
      expect(n.getX(i) * side).toBeGreaterThan(0);
      expect(n.getX(i) * side).toBeLessThan(r);
      expect(n.getY(i)).toBeGreaterThan(r);
    }
    // idempotent: a geometry with normals is left alone
    const before = g.getAttribute("normal");
    smoothGroundNormals(g);
    expect(g.getAttribute("normal")).toBe(before);
  });
});

describe("the lake lawn's height for the village patch (lawnTopOf)", () => {
  it("reads its triangles in world space: interpolated inside, the highest of two layers, null off it; the seam carries it", () => {
    // a ramp from y 0 (x 0) to y 2 (x 4), 4 x 4 m, its mesh moved to (100, 1, 40)
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 4, 2, 0, 4, 2, 4, 0, 0, 4], 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    const ramp = new Mesh(g, new MeshBasicMaterial());
    ramp.position.set(100, 1, 40);
    const top = lawnTopOf([ramp])!;
    expect(top(102, 42)).toBeCloseTo(2, 5);
    expect(top(101, 41)).toBeCloseTo(1.5, 5);
    expect(top(103.9, 43.9)).toBeCloseTo(2.95, 5);
    expect(top(99, 42)).toBeNull();
    expect(top(102, 45)).toBeNull();
    // a second layer over the first: the higher one
    const g2 = new BufferGeometry();
    g2.setAttribute("position", new Float32BufferAttribute([0, 5, 0, 4, 5, 0, 0, 5, 4], 3));
    const roof = new Mesh(g2, new MeshBasicMaterial());
    roof.position.set(100, 0, 40);
    expect(lawnTopOf([ramp, roof])!(101, 41)).toBeCloseTo(5, 5);
    expect(lawnTopOf([])).toBeUndefined();
    expect(seamOf(undefined, null, [ramp]).lawnTop!(102, 42)).toBeCloseTo(2, 5);
    expect(seamOf(undefined, null).lawnTop).toBeUndefined();
  });
});
