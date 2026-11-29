import { describe, expect, it } from "vitest";
import { BoxGeometry, BufferAttribute, BufferGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, ShaderMaterial } from "three";
import { LIT_CANDLE_ROOMS, buildLotCandles, clusterFlames, flamePoints, flameScale } from "./lotCandles";

/** A flame card like the kit's: 4 vertices, `h` tall, its base at (x, y, z). */
function card(x: number, y: number, z: number, h = 0.04): number[] {
  return [x - 0.01, y, z, x + 0.01, y, z, x + 0.01, y + h, z, x - 0.01, y + h, z];
}
function cards(spots: Array<[number, number, number, number?]>): BufferGeometry {
  const g = new BufferGeometry();
  const p = spots.flatMap(([x, y, z, h]) => card(x, y, z, h));
  g.setAttribute("position", new BufferAttribute(new Float32Array(p), 3));
  const idx: number[] = [];
  spots.forEach((_, i) => idx.push(4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3));
  g.setIndex(idx);
  return g;
}

describe("lot room candles (성당: every candle lit)", () => {
  it("is on in the 성당 only", () => {
    expect(LIT_CANDLE_ROOMS.has("lot_chapel_nave")).toBe(true);
    expect(LIT_CANDLE_ROOMS.has("lot_church_nave")).toBe(false);
  });

  it("clusters the kit's flame cards into one spot per candle, base on the wax", () => {
    const pts: Array<[number, number, number]> = [];
    const g = cards([[3.85, 2.152, 12.1], [4.12, 2.152, 12.1], [0.33, 0.96, 9.53, 0.028], [0.33, 0.96, 9.59, 0.028]]);
    const P = g.getAttribute("position");
    for (let i = 0; i < P.count; i++) pts.push([P.getX(i), P.getY(i), P.getZ(i)]);
    pts.push([3.55, 1.75, 12.7]); // a stray single point (a glow ring's vertex) is no flame
    const s = clusterFlames(pts);
    expect(s).toHaveLength(4);
    const altar = s.find((c) => Math.abs(c.x - 3.85) < 1e-6)!;
    expect(altar.y).toBeCloseTo(2.152, 5);
    expect(altar.h).toBeCloseTo(0.04, 5);
    // two votives 6 cm apart stay two
    expect(s.filter((c) => Math.abs(c.x - 0.33) < 1e-6)).toHaveLength(2);
  });

  it("sizes an altar candle's flame above a votive's, within bounds", () => {
    expect(flameScale(0.028)).toBeLessThan(flameScale(0.045));
    expect(flameScale(0)).toBeGreaterThanOrEqual(0.8);
    expect(flameScale(1)).toBeLessThanOrEqual(1.35);
  });

  it("reads the flames of instanced parts (the chandeliers) and of mesh groups", () => {
    const fire = new ShaderMaterial();
    const brass = new MeshBasicMaterial();
    const root = new Group();
    const g = cards([[0, 0, 0]]);
    g.addGroup(0, 6, 1);
    const inst = new InstancedMesh(g, [brass, fire], 2);
    inst.setMatrixAt(0, new Matrix4().makeTranslation(1, 4, 5));
    inst.setMatrixAt(1, new Matrix4().makeTranslation(1, 4, 8));
    root.add(inst);
    const s = clusterFlames(flamePoints(root, fire));
    expect(s.map((c) => [c.x, c.y, c.z])).toEqual([[1, 4, 5], [1, 4, 8]]);
  });

  it("lights each visible candle (flame, halo, wax glow) and hides the kit's cards; a buried candle gets no flame", () => {
    const fire = new ShaderMaterial();
    const root = new Group();
    root.position.set(440, 0, 0);
    root.add(new Mesh(cards([[3.85, 2.152, 12.1], [0.6, 0.96, 9.56]]), fire));
    // a stone slab over the second candle
    const slab = new Mesh(new BoxGeometry(1, 0.1, 0.4), new MeshBasicMaterial());
    slab.position.set(0.6, 1.0, 9.56);
    root.add(slab);
    const c = buildLotCandles(root, fire)!;
    expect(c.spots).toHaveLength(1);
    expect(fire.visible).toBe(false);
    root.add(c.group);
    root.updateMatrixWorld(true);
    const cam = new PerspectiveCamera();
    cam.position.set(440 + 3.85, 1.7, 9);
    cam.updateMatrixWorld(true);
    c.update(1.5, cam);
    const flame = c.group.children.find((o) => o.name === "inst__candle_flame") as InstancedMesh;
    expect(flame.count).toBe(1);
    const m = new Matrix4();
    flame.getMatrixAt(0, m);
    const e = m.elements;
    // above the wax top, at the candle
    expect(e[12]).toBeCloseTo(3.85, 5);
    expect(e[13]).toBeGreaterThan(2.152);
    expect(e[14]).toBeCloseTo(12.1, 5);
    // the card faces the camera (its +z toward -z here: the camera is in front, at smaller z)
    expect(e[10]).toBeLessThan(-0.9);
    c.dispose();
  });
});
