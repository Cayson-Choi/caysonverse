import { describe, expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry, Vector3 } from "three";
import { LOT_ROOMS } from "@caysonverse/shared/village/villageLots";
import { OPAL_GLOW_UNITS, PENDANT_MAX, PENDANT_NEAR, ROOM_PENDANTS, drivePendantFades, patchOpalGlow, patchPendantFade, pendantFades, tagPendants } from "./roomPendants";

/** A mesh of the given triangles (room frame = world, origin 0). */
function triMesh(tris: number[][]): Mesh {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(tris.flat(), 3));
  g.setIndex([...Array(tris.length).keys()]);
  return new Mesh(g, new MeshStandardMaterial());
}

describe("room pendants (camera-blocking lamps, sweep 2026-11-28)", () => {
  it("lists the classroom's eight globes and the 대웅전's 연등 inside their rooms, within the shader's array", () => {
    for (const [unit, list] of Object.entries(ROOM_PENDANTS)) {
      const room = LOT_ROOMS.find((r) => r.unit.id === unit)!;
      expect(room, unit).toBeTruthy();
      expect(list.length).toBeLessThanOrEqual(PENDANT_MAX);
      for (const p of list) {
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(room.unit.interior.size.x);
        expect(p.z).toBeGreaterThan(0);
        expect(p.z).toBeLessThan(room.unit.interior.size.z);
        expect(p.y).toBeLessThan(room.unit.interior.ceiling);
      }
    }
    expect(ROOM_PENDANTS.lot_school_class).toHaveLength(8);
    expect(ROOM_PENDANTS.lot_temple_hall!.length).toBeGreaterThan(20);
    expect(OPAL_GLOW_UNITS.has("lot_school_class")).toBe(true);
  });

  it("tags a globe's sphere and its cord, never a triangle that leaves the column", () => {
    const sphere = new SphereGeometry(0.17, 8, 6).toNonIndexed();
    sphere.translate(4.0, 2.7, 3.9);
    const p = sphere.getAttribute("position");
    const tris: number[][] = [];
    for (let i = 0; i < p.count; i++) tris.push([p.getX(i), p.getY(i), p.getZ(i)]);
    const globe = tris.length / 3;
    // the cord (a thin sliver up to the ceiling) and a bunting string crossing the column
    tris.push([4.0, 2.9, 3.9], [4.003, 3.69, 3.9], [3.997, 3.69, 3.9]);
    tris.push([3.0, 2.8, 3.9], [4.0, 2.82, 3.9], [5.0, 2.8, 3.92]);
    const m = triMesh(tris);
    const n = tagPendants(m, ROOM_PENDANTS.lot_school_class!, { x: 0, z: 0 }, 3.7);
    expect(n).toBe(globe + 1);
    const tag = m.geometry.getAttribute("aPend");
    expect(tag.getX(0)).toBe(1);
    expect(tag.getX(globe * 3)).toBe(1); // the cord
    expect(tag.getX(globe * 3 + 4)).toBe(0); // the bunting's middle vertex stays the room's
  });

  it("leaves a mesh with nothing under the pendants untouched", () => {
    const m = triMesh([[1, 0.4, 1], [1.2, 0.4, 1], [1, 0.4, 1.2]]);
    expect(tagPendants(m, ROOM_PENDANTS.lot_school_class!, { x: 0, z: 0 }, 3.7)).toBe(0);
    expect(m.geometry.getAttribute("aPend")).toBeUndefined();
  });

  it("tags an instanced 연등 per copy (a copy hanging at a lantern is that lantern)", () => {
    const list = ROOM_PENDANTS.lot_temple_hall!;
    const inst = new InstancedMesh(new SphereGeometry(0.2, 6, 4), new MeshStandardMaterial(), 2);
    inst.setMatrixAt(0, new Matrix4().makeTranslation(list[3]!.x, 3.55, list[3]!.z));
    inst.setMatrixAt(1, new Matrix4().makeTranslation(0.2, 1.0, 0.2));
    expect(tagPendants(inst, list, { x: 0, z: 0 }, 6)).toBe(1);
    const tag = inst.geometry.getAttribute("aPend");
    expect(tag.getX(0)).toBe(4);
    expect(tag.getX(1)).toBe(0);
  });

  it("fades a globe that hangs on the sight line or near the lens, and brings it back once clear", () => {
    const fades = pendantFades();
    const c = [{ x: 0, y: 2.7, z: 2, r: 0.17 }];
    // the lens at 4 m behind the player, the globe right on the line to the chest
    const cam = new Vector3(0, 3.3, 4);
    for (let i = 0; i < 30; i++) drivePendantFades(fades, c, cam, 0, 0, 1.5, 1 / 30);
    expect(fades.value[0]).toBe(0);
    // the lens moved off to the side: clear again
    cam.set(4, 3.3, 0);
    for (let i = 0; i < 30; i++) drivePendantFades(fades, c, cam, 0, 0, 1.5, 1 / 30);
    expect(fades.value[0]).toBe(1);
    // near the lens (but off every sight line): faded
    cam.set(0.2, 2.7, 2 + PENDANT_NEAR * 0.8);
    for (let i = 0; i < 30; i++) drivePendantFades(fades, c, cam, 6, 6, 1.5, 1 / 30);
    expect(fades.value[0]).toBe(0);
    // the other pendants were never touched
    expect(fades.value.slice(1).every((v) => v === 1)).toBe(true);
  });

  it("patches a room material once, with its own program key and the fade uniform", () => {
    const m = new MeshStandardMaterial();
    const fades = pendantFades();
    patchPendantFade(m, fades);
    patchPendantFade(m, fades);
    expect(m.customProgramCacheKey()).toMatch(/\|pendfade2$/);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: "void main() {\n#include <project_vertex>\n}",
      fragmentShader: "void main() {\n}",
    };
    m.onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uPendFade).toBe(fades);
    expect(shader.uniforms.uPendLamp).toBe(fades.lamp);
    expect(shader.fragmentShader).toContain("#define PEND_TAGGED");
    expect(shader.vertexShader).toContain("attribute float aPend;");
    expect(shader.vertexShader.match(/#include <project_vertex>/g)).toHaveLength(1);
    expect(shader.fragmentShader).toContain("discard");
    const g = new MeshBasicMaterial();
    patchOpalGlow(g);
    expect(g.customProgramCacheKey()).toMatch(/\|opal$/);
  });
});
