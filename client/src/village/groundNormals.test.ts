import { BufferGeometry, Float32BufferAttribute } from "three";
import { describe, expect, it } from "vitest";
import { groundNormals, withGroundNormals } from "./groundNormals";

/** A ridge along z at x 0: two faces sloping down to each side, the ridge's corners duplicated (a light-map seam), the east face wound down. */
function ridge(): BufferGeometry {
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
  g.setIndex([0, 2, 1, 0, 3, 2, 7, 5, 4, 7, 6, 5]);
  return g;
}

/** A height field along x (rows at z 0 and z 2): a slope whose steepness turns sharply at one column, like a coarse hill's polygons. */
function kinked(heights: number[]): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  heights.forEach((h, i) => pos.push(i * 2, h, 0, i * 2, h, 2));
  for (let i = 0; i + 1 < heights.length; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const at = (n: Float32Array, i: number) => [n[i * 3]!, n[i * 3 + 1]!, n[i * 3 + 2]!] as const;
const angle = (a: readonly number[], b: readonly number[]) => Math.acos(Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!));

describe("groundNormals: smooth normals for a ground mesh", () => {
  it("welds corners by position across uv seams, area-weighted, every face turned up", () => {
    const n = groundNormals(ridge());
    expect(n.length).toBe(8 * 3);
    // the ridge: both sides' faces averaged to straight up, on both copies
    for (const i of [1, 2, 4, 5]) {
      expect(n[i * 3]).toBeCloseTo(0, 5);
      expect(n[i * 3 + 1]).toBeCloseTo(1, 5);
    }
    // the feet: their own face's normal (45 degrees), turned up whatever the winding
    const r = Math.SQRT1_2;
    expect(n[0]).toBeCloseTo(-r, 5);
    expect(n[1]).toBeCloseTo(r, 5);
    expect(n[6 * 3]).toBeCloseTo(r, 5);
    expect(n[6 * 3 + 1]).toBeCloseTo(r, 5);
  });

  it("flat ground stays straight up however many rounds of smoothing", () => {
    const n = groundNormals(kinked([0, 0, 0, 0, 0]), 3);
    for (let i = 0; i < n.length / 3; i++) expect([...at(n, i)].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 1, 0]);
  });

  it("smoothing spreads a sharp turn of the slope over its neighbours: the light changes gradually, not per triangle", () => {
    // flat, then a 45 degree slope: the turn is at column 4
    const g = kinked([0, 0, 0, 0, 0, 2, 4, 6, 8]);
    const sharp = groundNormals(g);
    const soft = groundNormals(g, 2);
    // the largest change of normal between neighbouring columns
    const step = (n: Float32Array) => {
      let worst = 0;
      for (let c = 0; c + 1 < 9; c++) worst = Math.max(worst, angle(at(n, c * 2), at(n, (c + 1) * 2)));
      return worst;
    };
    expect(step(sharp)).toBeGreaterThan(0.38);
    expect(step(soft)).toBeLessThan(step(sharp) * 0.75);
    // two rounds reach two rings: the slope's far end keeps its own tilt, the flat far end stays straight up
    expect(at(soft, 7 * 2)[1]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(at(soft, 0)[1]).toBeCloseTo(1, 6);
    // every normal is unit length and points up
    for (let i = 0; i < 18; i++) {
      const a = at(soft, i);
      expect(Math.hypot(...a)).toBeCloseTo(1, 5);
      expect(a[1]).toBeGreaterThan(0);
    }
  });

  it("withGroundNormals: a copy sharing every other attribute, the index and the groups; the source keeps its own normals", () => {
    const g = ridge();
    g.setAttribute("uv", new Float32BufferAttribute(new Array(16).fill(0), 2));
    g.setAttribute("normal", new Float32BufferAttribute(new Array(24).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    g.addGroup(0, 12, 0);
    g.computeBoundingBox();
    g.userData.tag = "lawn";
    const own = g.getAttribute("normal");
    const c = withGroundNormals(g, 1);
    expect(c).not.toBe(g);
    expect(c.getAttribute("position")).toBe(g.getAttribute("position"));
    expect(c.getAttribute("uv")).toBe(g.getAttribute("uv"));
    expect(c.index).toBe(g.index);
    expect(c.groups).toEqual(g.groups);
    expect(c.boundingBox!.equals(g.boundingBox!)).toBe(true);
    expect(c.userData.tag).toBe("lawn");
    expect(g.getAttribute("normal")).toBe(own);
    expect(c.getAttribute("normal")).not.toBe(own);
    expect(Array.from(c.getAttribute("normal").array)).toEqual(Array.from(groundNormals(g, 1)));
    // made once per source and smoothing (review 2026-12-04: each prepareVillage welded the lawns again): the next copy shares it
    const again = withGroundNormals(g, 1);
    expect(again).not.toBe(c);
    expect(again.getAttribute("normal")).toBe(c.getAttribute("normal"));
    expect(again.getAttribute("position")).toBe(g.getAttribute("position"));
    const other = withGroundNormals(g, 0);
    expect(other.getAttribute("normal")).not.toBe(c.getAttribute("normal"));
    expect(Array.from(other.getAttribute("normal").array)).toEqual(Array.from(groundNormals(g, 0)));
    // another source makes its own
    const g2 = ridge();
    expect(withGroundNormals(g2, 1).getAttribute("normal")).not.toBe(c.getAttribute("normal"));
  });
});
