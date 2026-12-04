import { describe, expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute } from "three";
import { BOARD_LOOK, DANCHEONG, PINE_BOARDS, PINE_PITCH, boardsGeometry, capOpenEnds, connectedParts, deckBoards, grainMembers, hash01, principalAxis, profileAt, regionUv, rowV, toneOf } from "./timberGeometry";

/** An axis-aligned box as an unindexed triangle soup (12 triangles, outward normals). */
function boxSoup(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): { P: number[]; N: number[] } {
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
function soup(...boxes: Array<{ P: number[]; N: number[] }>): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(boxes.flatMap((b) => b.P), 3));
  g.setAttribute("normal", new Float32BufferAttribute(boxes.flatMap((b) => b.N), 3));
  return g;
}

describe("timberGeometry", () => {
  it("the scan's boards: 13 to a 1.89 m tile, v inside each board's seams", () => {
    expect(PINE_PITCH).toBeCloseTo(0.1454, 3);
    expect(rowV(0, 0)).toBeCloseTo(PINE_BOARDS.edge / 13, 6);
    expect(rowV(0, 1)).toBeCloseTo((1 - PINE_BOARDS.edge) / 13, 6);
    expect(rowV(12, 1)).toBeLessThan(1);
    // rows wrap (negative and past the last)
    expect(rowV(13, 0.5)).toBeCloseTo(rowV(0, 0.5), 6);
    expect(rowV(-1, 0.5)).toBeCloseTo(rowV(12, 0.5), 6);
  });

  it("hash and tone are deterministic and bounded", () => {
    for (let i = 0; i < 200; i++) {
      const h = hash01(i, 3);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      const t = toneOf(i, 0.08);
      for (const c of t) expect(Math.abs(c - 1)).toBeLessThan(0.12);
    }
    expect(hash01(5, 1)).toBe(hash01(5, 1));
    expect(hash01(5, 1)).not.toBe(hash01(6, 1));
  });

  it("a deck: boards fill the rectangle at the scan's pitch with gaps, staggered joints, the top at the given height", () => {
    const boards = deckBoards({ minX: 0, maxX: 15, minZ: 0, maxZ: 5.8, grain: "x", top: () => 0.03, thickness: 0.03, gap: 0.006, joints: { min: 1.8, max: 3.6 }, spread: 0.06, seed: 4 });
    const rows = new Set(boards.map((b) => Math.round(b.a[2] * 1000)));
    expect(rows.size).toBe(Math.round(5.8 / PINE_PITCH));
    for (const b of boards) {
      expect(b.a[1]).toBeCloseTo(0.03, 6);
      const L = b.b[0] - b.a[0];
      const W = b.d[2] - b.a[2];
      expect(L).toBeGreaterThan(0.05);
      expect(L).toBeLessThanOrEqual(3.6 + 1.8 * 0.5 + 1e-6);
      expect(W).toBeCloseTo(5.8 / 40 - 0.006, 4);
      expect(b.row).toBeGreaterThanOrEqual(0);
      expect(b.row).toBeLessThan(13);
    }
    // the joints of neighbouring rows do not line up
    const firstCut = (z: number) => Math.min(...boards.filter((b) => Math.round(b.a[2] * 1000) === z && b.a[0] > 0.01).map((b) => b.a[0]));
    const zs = [...rows].sort((a, b) => a - b);
    let same = 0;
    for (let i = 1; i < zs.length; i++) if (Math.abs(firstCut(zs[i]!) - firstCut(zs[i - 1]!)) < 0.05) same++;
    expect(same).toBeLessThan(4);
  });

  it("a deck following a profile (the footbridge's arch): every board's top on it", () => {
    const prof: Array<[number, number]> = [[70, 0.03], [75, 0.15], [80, 0.03]];
    const boards = deckBoards({ minX: -26, maxX: -22, minZ: 70, maxZ: 80, grain: "x", top: (_x, z) => profileAt(prof, z), thickness: 0.035, gap: 0.008, spread: 0.06, seed: 1 });
    for (const b of boards) {
      expect(b.a[1]).toBeCloseTo(profileAt(prof, b.a[2]), 6);
      expect(b.c[1]).toBeCloseTo(profileAt(prof, b.c[2]), 6);
      expect(b.b[0] - b.a[0]).toBeCloseTo(4, 6);
    }
    expect(profileAt(prof, 72.5)).toBeCloseTo(0.09, 6);
    expect(profileAt(prof, 60)).toBe(0.03);
  });

  it("boards as solids: top up, long edges and ends shaded, the top's v inside one scan board", () => {
    const boards = deckBoards({ minX: 0, maxX: 2, minZ: 0, maxZ: PINE_PITCH * 2, grain: "x", top: () => 0.5, thickness: 0.04, gap: 0.006, spread: 0, seed: 2 });
    expect(boards).toHaveLength(2);
    const g = boardsGeometry(boards).geometry();
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const uv = g.getAttribute("uv");
    const col = g.getAttribute("color");
    // per board: top 2 + edges 4 + ends 4 triangles
    expect(pos.count).toBe(2 * 10 * 3);
    let tops = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const ny = nor.getY(i);
      if (ny > 0.99) {
        tops++;
        expect(col.getX(i)).toBeCloseTo(1, 6);
        const vs = [uv.getY(i), uv.getY(i + 1), uv.getY(i + 2)];
        const row = Math.floor(vs[0]! * 13);
        for (const v of vs) {
          expect(v * 13 - row).toBeGreaterThanOrEqual(BOARD_LOOK.edge - 1e-6);
          expect(v * 13 - row).toBeLessThanOrEqual(1 - BOARD_LOOK.edge + 1e-6);
        }
        // the winding agrees with the normal
        const ax = pos.getX(i + 1) - pos.getX(i), az = pos.getZ(i + 1) - pos.getZ(i);
        const bx = pos.getX(i + 2) - pos.getX(i), bz = pos.getZ(i + 2) - pos.getZ(i);
        expect(az * bx - ax * bz).toBeGreaterThan(0);
      } else expect(col.getX(i)).toBeLessThan(0.7);
      for (let k = 0; k < 3; k++) expect(pos.getY(i + k)).toBeGreaterThanOrEqual(0.46 - 1e-6);
    }
    expect(tops).toBe(4);
  });

  it("connected parts and their long axes", () => {
    const g = soup(boxSoup(0, 0, 0, 0.09, 1.2, 0.09), boxSoup(1, 1, 0, 1.06, 1.06, 3));
    const { part, count } = connectedParts(g.getAttribute("position").array);
    expect(count).toBe(2);
    expect(part[0]).not.toBe(part[12]);
    const post = principalAxis([[0, 0, 0], [0.09, 0, 0], [0, 1.2, 0], [0.09, 1.2, 0.09], [0, 1.2, 0.09], [0.09, 0, 0.09]]);
    expect(Math.abs(post[1])).toBeGreaterThan(0.99);
    const rail = principalAxis([[1, 1, 0], [1.06, 1, 0], [1, 1.06, 3], [1.06, 1.06, 3], [1, 1, 3], [1.06, 1.06, 0]]);
    expect(Math.abs(rail[2])).toBeGreaterThan(0.99);
  });

  it("grain runs along each part: a post's sides along y, a rail's along z, the ends as end grain (darker, squeezed)", () => {
    const g = soup(boxSoup(0, 0, 0, 0.09, 1.2, 0.09), boxSoup(1, 1, 0, 1.06, 1.06, 3));
    const out = grainMembers(g, { tile: 1.83, grain: "v", spread: 0.05, endShade: 0.6, seed: 3 });
    const pos = out.getAttribute("position");
    const uv = out.getAttribute("uv");
    const col = out.getAttribute("color");
    // the post's +z side (triangles 0, 1): v (the oak's grain) changes with y, u with x
    const dv = uv.getY(2) - uv.getY(0);
    const dy = pos.getY(2) - pos.getY(0);
    expect(Math.abs(dv)).toBeCloseTo(Math.abs(dy) / 1.83, 4);
    // the post's top (triangles 8, 9) is end grain: shaded
    expect(col.getX(8 * 3)).toBeLessThan(col.getX(0) * 0.7);
    // the rail's +z end (triangles 12, 13) is end grain, its side (triangles 16, 17) is not, and along z on it v runs
    expect(col.getX(12 * 3)).toBeLessThan(col.getX(16 * 3));
    const i = 16 * 3;
    let found = false;
    for (let k = 1; k < 3; k++) {
      const dz = pos.getZ(i + k) - pos.getZ(i);
      if (Math.abs(dz) > 1) {
        expect(Math.abs(uv.getY(i + k) - uv.getY(i))).toBeCloseTo(Math.abs(dz) / 1.83, 4);
        found = true;
      }
    }
    expect(found).toBe(true);
  });

  it("dancheong regions: inside the atlas, padded, glTF v (t 0 = the region's bottom row)", () => {
    const [u0, v0] = regionUv("beam_a", 0, 1);
    const [u1, v1] = regionUv("beam_a", 1, 0);
    expect(u0).toBeCloseTo(DANCHEONG.pad, 6);
    expect(u1).toBeCloseTo(1 - DANCHEONG.pad, 6);
    expect(v0).toBeCloseTo(0.5 + DANCHEONG.pad, 6);
    expect(v1).toBeCloseTo(0.6 - DANCHEONG.pad, 6);
    const [, pv] = regionUv("paint", 0.5, 0.5);
    expect(pv).toBeCloseTo(0.94, 6);
    // clamped
    expect(regionUv("rafter", 2, -1)).toEqual(regionUv("rafter", 1, 0));
  });
});

/** An open hexagonal tube along z (six sides, no ends), as the footbridge's handrail comes in village.glb. */
function hexTube(z0: number, z1: number, r = 0.05): BufferGeometry {
  const P: number[] = [];
  const N: number[] = [];
  for (let i = 0; i < 6; i++) {
    const a0 = (i * Math.PI) / 3;
    const a1 = ((i + 1) * Math.PI) / 3;
    const p = (a: number, z: number) => [r * Math.cos(a), 1 + r * Math.sin(a), z];
    const nm = [Math.cos((a0 + a1) / 2), Math.sin((a0 + a1) / 2), 0];
    for (const v of [p(a0, z0), p(a0, z1), p(a1, z1), p(a0, z0), p(a1, z1), p(a1, z0)]) {
      P.push(v[0]!, v[1]!, v[2]!);
      N.push(nm[0]!, nm[1]!, nm[2]!);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new Float32BufferAttribute(N, 3));
  return g;
}

describe("capOpenEnds: a member open at its end (the footbridge's handrail)", () => {
  it("closes both ends of an open tube with caps facing out along it", () => {
    const g = capOpenEnds(hexTube(0, 2));
    const p = g.getAttribute("position");
    const n = g.getAttribute("normal");
    expect(p.count).toBe(36 + 2 * 6 * 3);
    const ends = { lo: 0, hi: 0 };
    for (let t = 12; t < p.count / 3; t++) {
      const v = (k: number): [number, number, number] => [p.getX(t * 3 + k), p.getY(t * 3 + k), p.getZ(t * 3 + k)];
      const [a, b, c] = [v(0), v(1), v(2)];
      const z = (a[2] + b[2] + c[2]) / 3;
      expect(Math.abs(z) < 1e-6 || Math.abs(z - 2) < 1e-6).toBe(true);
      const nz = n.getZ(t * 3);
      expect(nz).toBeCloseTo(z > 1 ? 1 : -1, 5);
      if (z > 1) ends.hi++;
      else ends.lo++;
      // wound to face its normal (single-sided)
      const gz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      expect(gz * nz).toBeGreaterThan(0);
    }
    expect(ends).toEqual({ lo: 6, hi: 6 });
  });

  it("leaves closed parts, and an open face lying along its part, as they are", () => {
    const box = boxSoup(0, 0, 0, 0.1, 0.1, 2);
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(box.P, 3));
    g.setAttribute("normal", new Float32BufferAttribute(box.N, 3));
    expect(capOpenEnds(g)).toBe(g);
    // one board face, long in x: its open edge loop lies along the part (its plane's normal across the axis)
    const f = new BufferGeometry();
    f.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 2, 0, 0, 2, 0, 0.15, 0, 0, 0, 2, 0, 0.15, 0, 0, 0.15], 3));
    f.setAttribute("normal", new Float32BufferAttribute(Array.from({ length: 6 }, () => [0, 1, 0]).flat(), 3));
    expect(capOpenEnds(f)).toBe(f);
  });

  it("grainMembers gives the caps end grain and the part's tone", () => {
    const out = grainMembers(hexTube(0, 2), { tile: 1, grain: "u", seed: 3, spread: 0, endShade: 0.7 });
    const c = out.getAttribute("color");
    expect(out.getAttribute("position").count).toBe(72);
    // the side's colour vs a cap's: the cap is the end-grain shade of it
    expect(c.getX(40) / c.getX(0)).toBeCloseTo(0.7, 3);
  });
});
