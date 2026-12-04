import { PARK_SHOPS } from "@caysonverse/shared/village/parkArea";
import type { BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { buildShops } from "./ParkShops";
import { ROOF_FLAT_UV } from "./pbr";

const built = buildShops();
const WALL_H = 4.4;

/** The triangles of a geometry as vertex index triples. */
function triangles(g: BufferGeometry): [number, number, number][] {
  const idx = g.index!;
  const out: [number, number, number][] = [];
  for (let i = 0; i < idx.count; i += 3) out.push([idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)]);
  return out;
}

describe("park shop roofs", () => {
  it("keeps every gable under its roof (the stepped gables came through the tiles near the ridge)", () => {
    const p = built.render.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      if (y <= WALL_H + 1e-6) continue;
      const s = PARK_SHOPS.find((q) => Math.abs(z - q.z) <= q.w / 2 + 0.01 && Math.abs(x - q.x) <= q.d / 2 + 0.01);
      expect(s).toBeDefined();
      const half = s!.d / 2;
      const alpha = Math.atan2(s!.roofH, half + 0.45);
      // the tiles' underside over this point (the slab's centre line, less its half thickness)
      const d = Math.abs(x - s!.x);
      const under = WALL_H + s!.roofH / 2 + 0.06 - (d - (half / 2 + 0.22)) * Math.tan(alpha) - 0.11 / Math.cos(alpha);
      expect(y).toBeLessThan(under);
    }
  });

  it("shows no tile texture on the roofs' undersides (the eaves' soffits are timber boarding)", () => {
    const n = built.roof.getAttribute("normal");
    // (an underside faces down at -cos(pitch), -0.78 or lower; the tiles' eave edges face out and down at -sin(pitch), -0.62 or higher)
    for (const t of triangles(built.roof)) for (const i of t) expect(n.getY(i)).toBeGreaterThan(-0.7);
  });
});

describe("park shop roof edges", () => {
  it("draws the tile slabs' edges and the ridge's sides on one flat spot of the tiles (their grooves glinted there in dashes)", () => {
    const n = built.roof.getAttribute("normal");
    const uv = built.roof.getAttribute("uv");
    let edges = 0;
    for (const t of triangles(built.roof))
      for (const i of t) {
        // the tops face up at cos(pitch) (0.76 or more) or straight up; edges, sides and ends are steeper
        if (Math.abs(n.getY(i)) >= 0.7) continue;
        expect(uv.getX(i)).toBeCloseTo(ROOF_FLAT_UV[0], 5);
        expect(uv.getY(i)).toBeCloseTo(ROOF_FLAT_UV[1], 5);
        edges++;
      }
    expect(edges).toBeGreaterThan(6 * 3 * 4 * 4 - 1);
  });
});

describe("park shop surfaces", () => {
  it("maps the render and the stone in world metres (no face stretched, no two shops alike)", () => {
    for (const g of [built.render, built.dressed]) {
      const p = g.getAttribute("position");
      const n = g.getAttribute("normal");
      const uv = g.getAttribute("uv");
      for (let i = 0; i < p.count; i++) {
        const [nx, ny, nz] = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
        const [u, v] = ny >= nx && ny >= nz ? [p.getX(i), p.getZ(i)] : nx >= nz ? [p.getZ(i), p.getY(i)] : [p.getX(i), p.getY(i)];
        expect(uv.getX(i)).toBeCloseTo(u, 4);
        expect(uv.getY(i)).toBeCloseTo(v, 4);
      }
    }
  });

  it("runs the oak's grain along every member's length, at one uv unit a metre", () => {
    const p = built.oak.getAttribute("position");
    const uv = built.oak.getAttribute("uv");
    let checked = 0;
    for (const [a, b, c] of triangles(built.oak)) {
      // the triangle's extent along u and v against its size in the world (uv metres: equal)
      const du = Math.max(uv.getX(a), uv.getX(b), uv.getX(c)) - Math.min(uv.getX(a), uv.getX(b), uv.getX(c));
      const dv = Math.max(uv.getY(a), uv.getY(b), uv.getY(c)) - Math.min(uv.getY(a), uv.getY(b), uv.getY(c));
      const e = (i: number, j: number) => Math.hypot(p.getX(i) - p.getX(j), p.getY(i) - p.getY(j), p.getZ(i) - p.getZ(j));
      const longest = Math.max(e(a, b), e(b, c), e(c, a));
      if (longest < 0.05) continue;
      expect(du).toBeGreaterThanOrEqual(dv - 1e-6);
      expect(Math.hypot(du, dv)).toBeCloseTo(longest, 3);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
