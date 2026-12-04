import { describe, expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute } from "three";
import { FOOTBRIDGE, TERRACE, footbridgeDeck, terraceDeck } from "./decks";
import { PINE_PITCH, profileAt } from "./timberGeometry";

/** An arched strip (its top faces) across x0..x1, along z0..z1, `y(z)` high. */
function arch(x0: number, x1: number, z0: number, z1: number, y: (z: number) => number, steps = 20): BufferGeometry {
  const P: number[] = [];
  for (let i = 0; i < steps; i++) {
    const za = z0 + ((z1 - z0) * i) / steps;
    const zb = z0 + ((z1 - z0) * (i + 1)) / steps;
    const a = [x0, y(za), za], b = [x1, y(za), za], c = [x1, y(zb), zb], d = [x0, y(zb), zb];
    // upward winding (seen from above: a, d, c then a, c, b)
    for (const p of [a, d, c, a, c, b]) P.push(...p);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(P, 3));
  return g;
}

function slab(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): BufferGeometry {
  const P: number[] = [];
  const q = (a: number[], b: number[], c: number[], d: number[]) => {
    for (const p of [a, b, c, a, c, d]) P.push(...p);
  };
  q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
  q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
  q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(P, 3));
  return g;
}

describe("the footbridge and the terrace decks", () => {
  it("the footbridge: boards across the span on the arch, the scan's pitch, gaps, closed undersides", () => {
    const y = (z: number) => 0.05 + 0.6 * Math.sin((Math.PI * (z - 71)) / 8);
    const g = footbridgeDeck(arch(-25, -23, 71, 79, y))!;
    expect(g).not.toBeNull();
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const prof: Array<[number, number]> = [];
    for (let i = 0; i <= 20; i++) prof.push([71 + (8 * i) / 20, y(71 + (8 * i) / 20)]);
    const rows = new Set<number>();
    let bottoms = 0;
    for (let i = 0; i < pos.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        expect(pos.getX(i + k)).toBeGreaterThanOrEqual(-25 - 1e-4);
        expect(pos.getX(i + k)).toBeLessThanOrEqual(-23 + 1e-4);
      }
      if (nor.getY(i) > 0.5) {
        // a board's top on the arch
        for (let k = 0; k < 3; k++) expect(pos.getY(i + k)).toBeCloseTo(profileAt(prof, pos.getZ(i + k)), 2);
        rows.add(Math.round(Math.min(pos.getZ(i), pos.getZ(i + 1), pos.getZ(i + 2)) * 1000));
        // across the span: the top's x runs from side to side
        const xs = [pos.getX(i), pos.getX(i + 1), pos.getX(i + 2)];
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2, 4);
      }
      if (nor.getY(i) < -0.5) bottoms++;
    }
    expect(rows.size).toBe(Math.round(8 / PINE_PITCH));
    expect(bottoms).toBe(rows.size * 2);
    expect(FOOTBRIDGE.gap).toBeGreaterThan(0);
  });

  it("the terrace: the top where the model had it, boards along z with staggered joints, all inside, the dark underlay", () => {
    const g = terraceDeck(slab(40.5, 0, -22.7, 46.3, 0.03, -7.5))!;
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const col = g.getAttribute("color");
    let tops = 0;
    let under = 0;
    for (let i = 0; i < pos.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        expect(pos.getX(i + k)).toBeGreaterThanOrEqual(40.5 - 1e-4);
        expect(pos.getX(i + k)).toBeLessThanOrEqual(46.3 + 1e-4);
        expect(pos.getZ(i + k)).toBeGreaterThanOrEqual(-22.7 - 1e-4);
        expect(pos.getZ(i + k)).toBeLessThanOrEqual(-7.5 + 1e-4);
        expect(pos.getY(i + k)).toBeLessThanOrEqual(0.03 + 1e-5);
        expect(pos.getY(i + k)).toBeGreaterThanOrEqual(-1e-5);
      }
      if (nor.getY(i) > 0.99) {
        if (col.getX(i) < 0.1) {
          under++;
          expect(pos.getY(i)).toBeLessThan(0.015);
          continue;
        }
        tops++;
        expect(pos.getY(i)).toBeCloseTo(0.03, 5);
        const zs = [pos.getZ(i), pos.getZ(i + 1), pos.getZ(i + 2)];
        const xs = [pos.getX(i), pos.getX(i + 1), pos.getX(i + 2)];
        // along z, at most a long board; across, one board's width
        expect(Math.max(...zs) - Math.min(...zs)).toBeLessThanOrEqual(TERRACE.joints.max + TERRACE.joints.min * 0.5 + 1e-4);
        expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(PINE_PITCH);
      }
    }
    expect(under).toBe(2);
    // joints: more board tops than one per row
    expect(tops / 2).toBeGreaterThan(Math.round(5.8 / PINE_PITCH) * 3);
  });
});
