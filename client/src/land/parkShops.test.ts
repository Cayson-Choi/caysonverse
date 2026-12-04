import { PARK_SHOPS } from "@caysonverse/shared/village/parkArea";
import type { BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { buildShops } from "./ParkShops";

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

describe("park shop roof tiles", () => {
  it("lays the clay tiles' courses along the eaves at their true size (u along the eave, v up the slope, in metres)", () => {
    const p = built.roof.getAttribute("position");
    const n = built.roof.getAttribute("normal");
    const uv = built.roof.getAttribute("uv");
    let tops = 0;
    for (const [a, b, c] of triangles(built.roof)) {
      const flat = [b, c].every((i) => Math.abs(n.getX(i) - n.getX(a)) < 1e-6 && Math.abs(n.getY(i) - n.getY(a)) < 1e-6 && Math.abs(n.getZ(i) - n.getZ(a)) < 1e-6);
      // the slabs' tops (the ridge's half-round has smooth normals, its ends face along the ridge)
      if (!flat || n.getY(a) < 0.7) continue;
      for (const i of [a, b, c]) expect(uv.getX(i)).toBeCloseTo(p.getZ(i), 5);
      const j = jacobian(built.roof, a, b, c);
      expect(j.t).toBeCloseTo(1, 2);
      expect(j.b).toBeCloseTo(1, 2);
      // v up the slope: its direction rises
      expect(j.by).toBeGreaterThan(0.5);
      tops++;
    }
    expect(tops).toBe(PARK_SHOPS.length * 2 * 2);
  });

  it("faces every roof, timber and joinery surface outward (the chamfered members and the half-round ridge wound right)", () => {
    for (const g of [built.roof, built.oak, built.painted]) {
      const p = g.getAttribute("position");
      const n = g.getAttribute("normal");
      for (const [a, b, c] of triangles(g)) {
        const e1 = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)];
        const e2 = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)];
        const gn = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
        if (Math.hypot(gn[0]!, gn[1]!, gn[2]!) < 1e-9) continue;
        const vn = [n.getX(a) + n.getX(b) + n.getX(c), n.getY(a) + n.getY(b) + n.getY(c), n.getZ(a) + n.getZ(b) + n.getZ(c)];
        expect(gn[0]! * vn[0]! + gn[1]! * vn[1]! + gn[2]! * vn[2]!).toBeGreaterThan(0);
      }
    }
  }, 30_000); // every vertex of the six shops: about 2 s alone, far more beside a browser run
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

  it("maps the oak and the joinery in metres with the grain along each face's longer side (no stretch, no shear)", () => {
    for (const g of [built.oak, built.painted]) {
      const p = g.getAttribute("position");
      const n = g.getAttribute("normal");
      const uv = g.getAttribute("uv");
      let checked = 0;
      for (const [a, b, c] of triangles(g)) {
        // the boxes and planed members (flat faces; the window boxes' iron stays are round tubes, mapped round)
        if (![b, c].every((i) => Math.abs(n.getX(i) - n.getX(a)) < 1e-6 && Math.abs(n.getY(i) - n.getY(a)) < 1e-6 && Math.abs(n.getZ(i) - n.getZ(a)) < 1e-6)) continue;
        const e = (i: number, j: number) => Math.hypot(p.getX(i) - p.getX(j), p.getY(i) - p.getY(j), p.getZ(i) - p.getZ(j));
        const sides = [e(a, b), e(b, c), e(c, a)];
        const longest = Math.max(...sides);
        if (longest < 0.05) continue;
        const j = jacobian(g, a, b, c);
        if (!Number.isFinite(j.t)) continue;
        // (float32 positions 170 m out: a few parts in ten thousand)
        expect(j.t).toBeCloseTo(1, 2);
        expect(j.b).toBeCloseTo(1, 2);
        expect(Math.abs(j.tb)).toBeLessThan(5e-3);
        // a rectangle's half (a right triangle): u along the face's longer side
        const [s0, s1, s2] = [...sides].sort((x, y) => x - y) as [number, number, number];
        if (Math.abs(s0 * s0 + s1 * s1 - s2 * s2) < 1e-6) {
          const du = Math.max(uv.getX(a), uv.getX(b), uv.getX(c)) - Math.min(uv.getX(a), uv.getX(b), uv.getX(c));
          const dv = Math.max(uv.getY(a), uv.getY(b), uv.getY(c)) - Math.min(uv.getY(a), uv.getY(b), uv.getY(c));
          expect(du).toBeGreaterThanOrEqual(dv - 1e-6);
        }
        checked++;
      }
      expect(checked).toBeGreaterThan(1000);
    }
  }, 30_000); // every vertex of the six shops: about 2 s alone, far more beside a browser run

  it("chamfers the timbers' long arrises (brand-new joinery: crisp edges that catch the light)", () => {
    const n = built.oak.getAttribute("normal");
    let chamfers = 0;
    for (let i = 0; i < n.count; i++) {
      // a chamfer faces out between two of a member's sides: no component dominates
      const m = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))].sort((x, y) => y - x);
      if (m[0]! < 0.8 && m[1]! > 0.5) chamfers++;
    }
    expect(chamfers).toBeGreaterThan(2000);
  });
});

/** The UV map's tangent (dP/du) and bitangent (dP/dv) lengths over a triangle, their dot, and the bitangent's rise. */
function jacobian(g: BufferGeometry, a: number, b: number, c: number): { t: number; b: number; tb: number; by: number } {
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const P = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)];
  const [pa, pb, pc] = [P(a), P(b), P(c)];
  const e1 = pb.map((x, k) => x - pa[k]!);
  const e2 = pc.map((x, k) => x - pa[k]!);
  const du1 = uv.getX(b) - uv.getX(a);
  const dv1 = uv.getY(b) - uv.getY(a);
  const du2 = uv.getX(c) - uv.getX(a);
  const dv2 = uv.getY(c) - uv.getY(a);
  const det = du1 * dv2 - du2 * dv1;
  if (Math.abs(det) < 1e-12) return { t: NaN, b: NaN, tb: NaN, by: NaN };
  const T = e1.map((x, k) => (x * dv2 - e2[k]! * dv1) / det);
  const B = e2.map((x, k) => (x * du1 - e1[k]! * du2) / det);
  const len = (v: number[]) => Math.hypot(v[0]!, v[1]!, v[2]!);
  return { t: len(T), b: len(B), tb: (T[0]! * B[0]! + T[1]! * B[1]! + T[2]! * B[2]!) / (len(T) * len(B)), by: B[1]! / len(B) };
}
