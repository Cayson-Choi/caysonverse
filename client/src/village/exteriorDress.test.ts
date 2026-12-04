import { afterEach, describe, expect, it, vi } from "vitest";
import { BufferGeometry, DataTexture, DoubleSide, Float32BufferAttribute, FrontSide, Group, Mesh, MeshBasicMaterial, type Material } from "three";
import { applyDress, type AppliedDress } from "./ExteriorDress";
import { DRESS_RULES, findSplits, type DressBox, type FaceRule, type Rebuild } from "./exteriorFaces";
import { pbrSetInfo, type PbrSet } from "./pbr/pbrLibrary";

function fakeSet(id: string): PbrSet {
  const t = () => new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  return { id, tier: "1k", info: pbrSetInfo(id), map: t(), normalMap: t(), orm: t() };
}
const BOTH = new Map([["roof_giwa", fakeSet("roof_giwa")], ["dancheong_wood", fakeSet("dancheong_wood")]]);
const ROOF_ONLY = new Map([["roof_giwa", BOTH.get("roof_giwa")!]]);

/** A village cell with a roof slab of two triangles (LM_roof) in BOX, and one more triangle outside it. */
const BOX: DressBox = [-1, 3, -1, 3, 5, 3];
function village(): { root: Group; cell: Mesh } {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute([0, 4, 0, 0, 4, 2, 2, 4, 2, 0, 4, 0, 2, 4, 2, 2, 4, 0, 10, 4, 0, 10, 4, 2, 12, 4, 2], 3));
  g.setAttribute("normal", new Float32BufferAttribute(Array.from({ length: 9 }, () => [0, 1, 0]).flat(), 3));
  g.setAttribute("uv", new Float32BufferAttribute(new Array(18).fill(0.5), 2));
  const mat = new MeshBasicMaterial();
  mat.name = "LM_roof";
  const cell = new Mesh(g, mat);
  cell.name = "village_lm_0";
  const root = new Group();
  root.add(cell);
  return { root, cell };
}
const ROOF: FaceRule = { id: "roof", material: "LM_roof", box: BOX, surface: "giwa", rebuild: (f) => f, backedBy: "ceiling" };
const ceiling = (rebuild: Rebuild): FaceRule => ({ id: "ceiling", material: "LM_roof", box: BOX, surface: "dancheongUnder", rebuild, keep: true });
const sideOf = (d: AppliedDress, name: string): number | undefined => (d.added.find((m) => m.name === name)?.material as Material | undefined)?.side;
const triangles = (m: Mesh): number => (m.geometry.index?.count ?? m.geometry.getAttribute("position").count) / 3;

describe("exterior dress: the pavilion roof and its ceiling (code review 12-04)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("the real rules: the roof is backed by the ceiling, a rebuilt rule", () => {
    const roof = DRESS_RULES.find((r) => r.id === "pavilion-roof")!;
    const under = DRESS_RULES.find((r) => r.id === roof.backedBy);
    expect(under?.rebuild).toBeTypeOf("function");
    expect(under?.keep).toBe(true);
  });

  it("with its ceiling built, the roof is single-sided; the ceiling is built first whatever the order", async () => {
    const { root, cell } = village();
    const times: Array<[string, number]> = [];
    const d = (await applyDress(root, findSplits(root, [ROOF, ceiling((f) => f)]), BOTH, null, { times })) as AppliedDress;
    expect(d.added.map((m) => m.name).sort()).toEqual(["dress__ceiling", "dress__roof"]);
    expect(sideOf(d, "dress__roof")).toBe(FrontSide);
    expect(times.map((t) => t[0]).slice(0, 2)).toEqual(["ceiling", "roof"]);
    expect(triangles(cell)).toBe(1); // the roof took its two faces; the ceiling only read them
    d.undo();
    expect(triangles(cell)).toBe(3);
  });

  it("no ceiling (its set did not load): the roof stays double-sided, no sky through it from under", async () => {
    const { root } = village();
    const d = (await applyDress(root, findSplits(root, [ROOF, ceiling((f) => f)]), ROOF_ONLY, null)) as AppliedDress;
    expect(d.added.map((m) => m.name)).toEqual(["dress__roof"]);
    expect(sideOf(d, "dress__roof")).toBe(DoubleSide);
  });

  it("no ceiling (its rebuild failed or made nothing): the roof stays double-sided", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const rebuild of [
      () => {
        throw new Error("ceiling");
      },
      () => null,
    ] as Rebuild[]) {
      const { root, cell } = village();
      const d = (await applyDress(root, findSplits(root, [ceiling(rebuild), ROOF]), BOTH, null)) as AppliedDress;
      expect(d.added.map((m) => m.name)).toEqual(["dress__roof"]);
      expect(sideOf(d, "dress__roof")).toBe(DoubleSide);
      expect(triangles(cell)).toBe(1);
    }
    expect(err).toHaveBeenCalledTimes(1);
  });
});

describe("exterior dress: built in steps, put in at once", () => {
  afterEach(() => vi.restoreAllMocks());

  it("pauses after every rebuilt group and after the plain surfaces; nothing is in the village before the last", async () => {
    const { root, cell } = village();
    const seen: number[] = [];
    const d = (await applyDress(root, findSplits(root, [ROOF, ceiling((f) => f)]), BOTH, null, {
      pause: async () => {
        seen.push(root.children.length);
      },
    })) as AppliedDress;
    expect(seen).toEqual([1, 1, 1]);
    expect(root.children.length).toBe(3);
    expect(d.added.every((m) => m.parent === root)).toBe(true);
    expect(cell.parent).toBe(root);
  });

  it("cancelled between steps: nothing added, the village's meshes untouched", async () => {
    const { root, cell } = village();
    const before = cell.geometry;
    let n = 0;
    const r = await applyDress(root, findSplits(root, [ROOF, ceiling((f) => f)]), BOTH, null, { pause: async () => void n++, cancelled: () => n >= 1 });
    expect(r).toBe("cancelled");
    expect(root.children).toEqual([cell]);
    expect(cell.geometry).toBe(before);
  });

  it("a mesh another patch swapped while it ran: its faces picked again; the same faces keep what was made, changed ones are made again", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    // a patch rebuilt the cell's index around the same faces (and cut its far triangle): the roof's mesh is kept, the right faces go
    {
      const { root, cell } = village();
      const reindexed = cell.geometry.clone();
      reindexed.setIndex([3, 4, 5, 0, 1, 2]);
      const made: BufferGeometry[] = [];
      const ROOF_SEEN: FaceRule = { ...ROOF, rebuild: (f) => (made.push(f), f) };
      const d = (await applyDress(root, findSplits(root, [ROOF_SEEN, ceiling((f) => f)]), BOTH, null, {
        pause: async () => {
          cell.geometry = reindexed;
        },
      })) as AppliedDress;
      expect(made.length).toBe(1);
      expect(d.added.find((m) => m.name === "dress__roof")!.geometry).toBe(made[0]);
      expect(triangles(cell)).toBe(0);
      d.undo();
      expect(cell.geometry).toBe(reindexed);
    }
    // a patch reordered the cell's triangles before the roof's step (the far one first): the roof is still made from its own two faces,
    // read on the geometry they were picked on (the swapped one's triangle 0 is the far one: no stray face, no NaN)
    {
      const { root, cell } = village();
      const reordered = cell.geometry.clone();
      reordered.setIndex([6, 7, 8, 0, 1, 2, 3, 4, 5]);
      const d = (await applyDress(root, findSplits(root, [ROOF, ceiling((f) => f)]), BOTH, null, {
        pause: async () => {
          cell.geometry = reordered;
        },
      })) as AppliedDress;
      const roof = d.added.find((m) => m.name === "dress__roof")!;
      const pos = roof.geometry.getAttribute("position");
      expect(pos.count).toBe(6);
      for (let i = 0; i < pos.count; i++) expect(pos.getX(i)).toBeGreaterThanOrEqual(0), expect(pos.getX(i)).toBeLessThanOrEqual(2);
      expect(triangles(cell)).toBe(1); // the far triangle stays
      const left = cell.geometry.index!;
      expect([left.getX(0), left.getX(1), left.getX(2)]).toEqual([6, 7, 8]);
    }
    // a patch moved one of the roof's faces away: the roof is made again from the one left
    {
      const { root, cell } = village();
      const moved = cell.geometry.clone();
      const p = moved.getAttribute("position");
      for (let i = 3; i < 6; i++) p.setY(i, 40);
      const d = (await applyDress(root, findSplits(root, [ROOF, ceiling((f) => f)]), BOTH, null, {
        pause: async () => {
          cell.geometry = moved;
        },
      })) as AppliedDress;
      expect(triangles(d.added.find((m) => m.name === "dress__roof")!)).toBe(1);
      expect(triangles(d.added.find((m) => m.name === "dress__ceiling")!)).toBe(1);
      expect(sideOf(d, "dress__roof")).toBe(FrontSide);
      expect(triangles(cell)).toBe(2);
    }
    expect(err).not.toHaveBeenCalled();
  });
});
