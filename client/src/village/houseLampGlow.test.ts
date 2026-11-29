import { describe, expect, it } from "vitest";
import { BoxGeometry, BufferGeometry, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GLOW_FLAT, GLOW_ROUND, isRoundGlowPiece, prepareBulbMesh, prepareShadeMesh } from "./houseLampGlow";

const at = (g: BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z);
const glowC = (m: Mesh) => m.geometry.getAttribute("glowC");

describe("house lamp glow: the round look's piece centres (fix 2026-11-29)", () => {
  it("a bulb, a bell or a globe is round; a strip, a panel or a long bar is not", () => {
    expect(isRoundGlowPiece(0.17, 0.17, 0.17)).toBe(true); // opal bell
    expect(isRoundGlowPiece(0.28, 0.28, 0.28)).toBe(true); // globe
    expect(isRoundGlowPiece(0.06, 0.065, 0.06)).toBe(true); // a bulb inside a shade
    expect(isRoundGlowPiece(0.6, 0.01, 0.05)).toBe(false); // LED strip
    expect(isRoundGlowPiece(0.5, 0.4, 0.002)).toBe(false); // fire glow panel
    expect(isRoundGlowPiece(0.8, 0.8, 0.8)).toBe(false); // too big for a lamp
    expect(isRoundGlowPiece(0, 0, 0)).toBe(false);
  });

  it("each bulb piece gets its own centre; flat pieces stay flat", () => {
    const geo = mergeGeometries([
      at(new SphereGeometry(0.08, 12, 8).toNonIndexed(), 1, 2, 3),
      at(new BoxGeometry(0.6, 0.01, 0.05).toNonIndexed(), -2, 1, 0),
    ])!;
    const m = new Mesh(geo, new MeshBasicMaterial());
    prepareBulbMesh(m);
    const c = glowC(m)!;
    expect(c.itemSize).toBe(4);
    const first = [c.getX(0), c.getY(0), c.getZ(0), c.getW(0)];
    expect(first[0]).toBeCloseTo(1, 3);
    expect(first[1]).toBeCloseTo(2, 3);
    expect(first[2]).toBeCloseTo(3, 3);
    expect(first[3]).toBe(GLOW_ROUND);
    expect(c.getW(c.count - 1)).toBe(GLOW_FLAT);
    // idempotent
    prepareBulbMesh(m);
    expect(glowC(m)).toBe(c);
  });

  it("every shade is shaded round, its centre on its axis; glowT and the floor-lamp list stay as they were", () => {
    const geo = at(new BoxGeometry(0.34, 0.28, 0.34).toNonIndexed(), 5, 1.4, -2);
    const m = new Mesh(geo, new MeshBasicMaterial());
    const lamps = prepareShadeMesh(m, new Vector3());
    expect(lamps).toHaveLength(1);
    expect(lamps[0]!.floor).toBe(true);
    const c = glowC(m)!;
    for (let i = 0; i < c.count; i++) {
      expect(c.getX(i)).toBeCloseTo(5, 3);
      expect(c.getY(i)).toBeCloseTo(1.4, 3);
      expect(c.getZ(i)).toBeCloseTo(-2, 3);
      expect(c.getW(i)).toBe(GLOW_ROUND);
    }
    expect(m.geometry.getAttribute("glowT")).toBeTruthy();
  });
});
