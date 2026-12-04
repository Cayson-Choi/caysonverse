import { describe, expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute } from "three";
import { DANCHEONG, PINE_BOARDS } from "./timberGeometry";
import { MARU, PAVILION, PAVILION_SIDES, PavilionCeiling, RoofHeights, pavilionCeiling, pavilionFloor, pavilionPaint, pavilionRoof, underFacing, underGap } from "./pavilion";
import { pbrSetInfo } from "../pbr/pbrLibrary";

type Soup = { P: number[]; N: number[] };

/** An axis-aligned box as an unindexed triangle soup (outward normals). */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Soup {
  const P: number[] = [];
  const N: number[] = [];
  const q = (a: number[], b: number[], c: number[], d: number[], n: number[]) => {
    for (const p of [a, b, c, a, c, d]) {
      P.push(p[0]!, p[1]!, p[2]!);
      N.push(n[0]!, n[1]!, n[2]!);
    }
  };
  q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
  q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]);
  q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]);
  q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
  q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]);
  q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
  return { P, N };
}

function geometry(...soups: Soup[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(soups.flatMap((s) => s.P), 3));
  g.setAttribute("normal", new Float32BufferAttribute(soups.flatMap((s) => s.N), 3));
  g.setAttribute("uv", new Float32BufferAttribute(new Array((soups.reduce((t, s) => t + s.P.length, 0) / 3) * 2).fill(0.5), 2));
  return g;
}

/**
 * A hip roof as parts_nature.py builds the pavilion's (centre cx, cz): four planes from the eave (half size E at y yE) up to an open
 * crown (half size 0.6 at y yC), and a ridge cap box sitting on the crown (a separate part).
 */
const ROOF = { cx: -16, cz: 62, E: 3.3, yE: 3.3, yC: 4.6 };
function hipRoof(withCap = true): BufferGeometry {
  const { cx, cz, E, yE, yC } = ROOF;
  const k = PAVILION.crown;
  const P: number[] = [];
  const N: number[] = [];
  for (const side of PAVILION_SIDES) {
    const pt = (w: number, a: number, y: number) => [cx + side.o[0] * w + side.e[0] * a, y, cz + side.o[2] * w + side.e[2] * a];
    const rise = yC - yE;
    const run = E - k;
    const n = [side.o[0] * rise, run, side.o[2] * rise];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!);
    // a grid of tiles' faces (the real roof has thousands): rows up the slope, columns between the hips
    const G = 8;
    const at = (i: number, j: number) => {
      const w = E - (run * i) / G;
      const a = -w + (2 * w * j) / G;
      return pt(w, a, yE + (rise * i) / G);
    };
    for (let i = 0; i < G; i++)
      for (let j = 0; j < G; j++) {
        const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j + 1), d = at(i + 1, j);
        for (const p of [a, b, c, a, c, d]) {
          P.push(...p);
          N.push(n[0]! / l, n[1]! / l, n[2]! / l);
        }
      }
  }
  const soups: Soup[] = [{ P, N }];
  if (withCap) soups.push(box(cx - 0.18, yC, cz - 0.6, cx + 0.18, yC + 0.2, cz + 0.6));
  return geometry(...soups);
}

/** Every triangle's corners. */
function tris(g: BufferGeometry): number[][][] {
  const pos = g.getAttribute("position");
  const out: number[][][] = [];
  for (let t = 0; t < pos.count / 3; t++) out.push([0, 1, 2].map((k) => [pos.getX(t * 3 + k), pos.getY(t * 3 + k), pos.getZ(t * 3 + k)]));
  return out;
}

/** Whether some triangle (seen from above) covers the plan point. */
function covers(g: BufferGeometry, x: number, z: number): boolean {
  return tris(g).some(([a, b, c]) => {
    const s = (p: number[], q: number[]) => (q[0]! - p[0]!) * (z - p[2]!) - (q[2]! - p[2]!) * (x - p[0]!);
    const d1 = s(a!, b!), d2 = s(b!, c!), d3 = s(c!, a!);
    return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
  });
}

describe("the pavilion (정자)", () => {
  it("the pine boards' tile is the library set's", () => {
    expect(PINE_BOARDS.tile).toBeCloseTo(pbrSetInfo("wood_pine_natural").tileMeters, 3);
  });

  it("the 우물마루: frames a little proud of the 청판, everything inside the slab, the dark under the gaps", () => {
    const slab = box(-18.4, 0.3, 59.6, -13.6, 0.55, 64.4);
    const sleepers = [box(-18.3, 0.1, 61.9, -13.7, 0.3, 62.1), box(-18.3, 0.1, 60, -13.7, 0.3, 60.2)];
    const g = pavilionFloor(geometry(slab, ...sleepers))!;
    expect(g).not.toBeNull();
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const col = g.getAttribute("color");
    const uv = g.getAttribute("uv");
    let frameTops = 0;
    let boardTops = 0;
    let dark = 0;
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getX(i)).toBeGreaterThanOrEqual(-18.4 - 1e-4);
      expect(pos.getX(i)).toBeLessThanOrEqual(-13.6 + 1e-4);
      expect(pos.getZ(i)).toBeGreaterThanOrEqual(59.6 - 1e-4);
      expect(pos.getZ(i)).toBeLessThanOrEqual(64.4 + 1e-4);
      expect(pos.getY(i)).toBeLessThanOrEqual(0.55 + MARU.proud + 1e-5);
      expect(pos.getY(i)).toBeGreaterThanOrEqual(0.1 - 1e-5);
      expect(uv.getX(i)).not.toBeNaN();
      if (nor.getY(i) > 0.99) {
        if (Math.abs(pos.getY(i) - (0.55 + MARU.proud)) < 1e-5) frameTops++;
        else if (Math.abs(pos.getY(i) - 0.55) < 1e-5) boardTops++;
        if (col.getX(i) < 0.15) dark++;
      }
    }
    expect(frameTops).toBeGreaterThan(0);
    expect(boardTops).toBeGreaterThan(frameTops);
    // one underlay quad per panel (2 halves x 5 bays)
    expect(dark).toBe(2 * MARU.bays * 6);
    // the 청판's boards run along x: on a board top u changes with x at the scan's scale
    for (let i = 0; i < pos.count; i += 3) {
      if (nor.getY(i) < 0.99 || Math.abs(pos.getY(i) - 0.55) > 1e-5) continue;
      for (let k = 1; k < 3; k++) {
        const dx = pos.getX(i + k) - pos.getX(i);
        expect(Math.abs(uv.getX(i + k) - uv.getX(i))).toBeCloseTo(Math.abs(dx) / PINE_BOARDS.tile, 4);
      }
    }
  });

  it("the painted members: columns with 주의초 heads, the 창방 on the 머리초 strip, the crossing beams no longer share planes", () => {
    const B = PAVILION;
    const cols = [
      [-18.1, 59.9],
      [-13.9, 59.9],
      [-18.1, 64.1],
      [-13.9, 64.1],
    ].map(([x, z]) => box(x! - 0.13, 0.55, z! - 0.13, x! + 0.13, B.beamTop, z! + 0.13));
    const beamX = box(-18.35, B.beamBottom, 59.75, -13.65, B.beamTop, 60.05);
    const beamZ = box(-18.25, B.beamBottom, 59.65, -17.95, B.beamTop, 64.35);
    const rail = box(-18.1, 0.9, 64.0, -13.9, 0.96, 64.06);
    const g = pavilionPaint(geometry(...cols, beamX, beamZ, rail))!;
    const pos = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    const inRegion = (r: keyof typeof DANCHEONG, v: number) => {
      const reg = DANCHEONG[r] as readonly number[];
      return v >= reg[1]! && v <= reg[3]!;
    };
    let head = 0;
    let beamA = 0;
    for (let i = 0; i < pos.count; i++) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      if (inRegion("column_head", v)) {
        head++;
        // the heads sit under the beams, a 0.42 m band
        expect(pos.getY(i)).toBeGreaterThanOrEqual(B.beamBottom - B.head - 1e-4);
      }
      if (inRegion("beam_a", v)) beamA++;
      // the beam along z is 1 cm inside the beam along x's top and bottom
      const x = pos.getX(i), z = pos.getZ(i), y = pos.getY(i);
      if (x > -18.26 && x < -17.94 && z > 60.4 && z < 63.6 && y > B.beamBottom - 0.001) {
        expect(Math.abs(y - B.beamBottom)).toBeGreaterThan(0.005);
        expect(Math.abs(y - B.beamTop)).toBeGreaterThan(0.005);
      }
    }
    expect(head).toBeGreaterThan(0);
    expect(beamA).toBeGreaterThan(0);
  });

  it("the roof's heights: the tiled planes only (not the ridge cap on the crown)", () => {
    const r = new RoofHeights(hipRoof());
    const { cx, cz } = ROOF;
    expect(r.at(cx + 0.61, cz)).toBeCloseTo(ROOF.yC - (0.01 * (ROOF.yC - ROOF.yE)) / (ROOF.E - 0.6), 3);
    expect(r.at(cx, cz)).toBeNull();
    expect(r.at(cx + 2, cz + 0.2)).toBeLessThan(ROOF.yC);
  });

  it("the ceiling, the 도리, the 서까래 and the 추녀 stay under the tiles and inside the eave, above the 창방", () => {
    const roof = hipRoof();
    const heights = new RoofHeights(roof);
    const C = new PavilionCeiling(heights);
    expect(C.eave).toBeCloseTo(ROOF.E, 6);
    expect(C.yCrown).toBeLessThan(ROOF.yC);
    const g = pavilionCeiling(roof)!;
    expect(g).not.toBeNull();
    const pos = g.getAttribute("position");
    let under = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      expect(Math.abs(x - ROOF.cx)).toBeLessThanOrEqual(ROOF.E + 0.02);
      expect(Math.abs(z - ROOF.cz)).toBeLessThanOrEqual(ROOF.E + 0.02);
      // inside the 창방's frame nothing hangs below its top; outside it (the eaves' corners) nothing below its bottom
      const inside = Math.abs(x - ROOF.cx) < PAVILION.beamLine && Math.abs(z - ROOF.cz) < PAVILION.beamLine;
      expect(y).toBeGreaterThanOrEqual((inside ? PAVILION.beamTop : PAVILION.beamBottom) - 1e-3);
      const top = heights.at(x, z);
      if (top !== null) {
        expect(y).toBeLessThanOrEqual(top + 1e-3);
        under++;
      }
    }
    expect(under).toBeGreaterThan(pos.count * 0.9);
    // the ceiling closes the plan: no sky between the eave and the crown
    for (const [dx, dz] of [
      [0, 0],
      [1.2, 0.3],
      [-2.5, 1],
      [0.4, -3.1],
      [3.1, 3.0],
    ]) expect(covers(g, ROOF.cx + dx!, ROOF.cz + dz!)).toBe(true);
  });

  it("the ceiling reads in depth: boards dark where they meet a rafter and open between, rafters lit underneath and dark against the boards", () => {
    // the shades: monotonic, the corner about half the open board, a rafter's top under half its underside
    expect(underGap(-0.01)).toBeCloseTo(0.5, 6);
    expect(underGap(0.09)).toBeCloseTo(1, 6);
    expect(underGap(0.03)).toBeGreaterThan(underGap(0.01));
    expect(underFacing(-1)).toBeCloseTo(1, 6);
    expect(underFacing(0.75)).toBeCloseTo(0.42, 6);
    expect(underFacing(0)).toBeGreaterThan(underFacing(0.5));
    const g = pavilionCeiling(hipRoof())!;
    const pos = g.getAttribute("position");
    const col = g.getAttribute("color");
    const nrm = g.getAttribute("normal");
    // the boards (뇌록: green over red) of the south side's middle band, across one metre of the eave: dark and open columns in turn
    const boards: Array<[number, number]> = [];
    let litUnder = 0;
    let darkTop = 0;
    for (let i = 0; i < pos.count; i++) {
      const r = col.getX(i), gr = col.getY(i), b = col.getZ(i);
      const x = pos.getX(i) - ROOF.cx, w = ROOF.cz - pos.getZ(i);
      if (gr > r * 1.15) {
        if (w > 1.2 && w < 1.6 && Math.abs(x) < 0.5) boards.push([x, gr]);
      } else if (Math.abs(r - gr) < 1e-6 && Math.abs(gr - b) < 1e-6) {
        // a member's corner: facing down, lit; facing up into the boards, dark
        if (nrm.getY(i) < -0.9 && r > 0.95) litUnder++;
        if (nrm.getY(i) > 0.5 && r < 0.6) darkTop++;
      }
    }
    expect(boards.length).toBeGreaterThan(20);
    const gs = boards.map(([, v]) => v);
    expect(Math.min(...gs)).toBeLessThan(Math.max(...gs) * 0.6);
    // the open middles fall half way between the rafters (0.3 m apart): bright samples are not all on one side
    const bright = boards.filter(([, v]) => v > Math.max(...gs) * 0.95).map(([x]) => x);
    expect(Math.max(...bright) - Math.min(...bright)).toBeGreaterThan(0.25);
    expect(litUnder).toBeGreaterThan(100);
    expect(darkTop).toBeGreaterThan(100);
  });

  it("the tile roof: its own faces, the crown closed under the cap, an eave edge on every side", () => {
    const roof = hipRoof(false);
    const n = roof.getAttribute("position").count;
    const g = pavilionRoof(roof, 2);
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    expect(pos.count).toBeGreaterThan(n);
    // the input's faces come first, unchanged
    for (let i = 0; i < n; i++) expect(pos.getY(i)).toBeCloseTo(roof.getAttribute("position").getY(i), 6);
    expect(covers(roof, ROOF.cx, ROOF.cz)).toBe(false);
    expect(covers(g, ROOF.cx, ROOF.cz)).toBe(true);
    // the eave edge faces out on each side, at the eave line
    for (const side of PAVILION_SIDES) {
      let found = 0;
      for (let i = n; i < pos.count; i++) {
        const dot = nor.getX(i) * side.o[0] + nor.getZ(i) * side.o[2];
        if (dot > 0.99) {
          found++;
          const w = (pos.getX(i) - ROOF.cx) * side.o[0] + (pos.getZ(i) - ROOF.cz) * side.o[2];
          expect(w).toBeCloseTo(ROOF.E, 4);
        }
      }
      expect(found).toBeGreaterThan(0);
    }
  });
});
