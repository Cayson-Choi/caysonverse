import { describe, expect, it } from "vitest";
import { Texture, Vector3, Vector4 } from "three";
import { LOT_ROOMS } from "@caysonverse/shared/village/villageLots";
import { CAFE_STOREY } from "@caysonverse/shared/village/cafeRoom";
import { WINDOW_VIEWS, WINDOW_VIEW_NEAR_REACH, gardenWindow } from "./gardenWindow";
import { WINDOW_VIEW_NEAR_MARGIN, windowViewProxy } from "./LotRoom";

type Uniforms = { uViewEye: { value: Vector3 }; uViewGround: { value: number }; uViewNear: { value: Vector4 }; uViewNearOn: { value: number }; uViewNearReach: { value: number } };
const uniformsOf = (unit: string) => {
  const room = LOT_ROOMS.find((r) => r.unit.id === unit)!;
  const m = gardenWindow([new Texture()], WINDOW_VIEWS[unit], room.origin, 1, windowViewProxy(room));
  return { room, u: m.userData.windowView as Uniforms, m };
};

describe("the café's window views (sweep 2026-11-28: smeared streaks)", () => {
  it("the upstairs salon reads the ground floor's bake a storey down: its eye and the ground plane under its floor", () => {
    const { u } = uniformsOf("lot_cafe_upstairs");
    expect(u.uViewGround.value).toBeCloseTo(-CAFE_STOREY, 6);
    expect(u.uViewEye.value.y).toBeCloseTo(WINDOW_VIEWS.lot_cafe_upstairs!.eyeRoom[1] - CAFE_STOREY, 6);
    const down = uniformsOf("lot_cafe_room").u;
    expect(down.uViewGround.value).toBeCloseTo(0, 9);
    expect(down.uViewEye.value.y).toBeCloseTo(1.6, 6);
  });

  it("the café's ground floor stands its terrace on a near wall round the building; the salon, the classroom and the reading room keep the plain proxy", () => {
    for (const unit of ["lot_cafe_room"]) {
      const { room, u } = uniformsOf(unit);
      expect(u.uViewNearOn.value).toBe(1);
      expect(u.uViewNearReach.value).toBe(WINDOW_VIEW_NEAR_REACH);
      const n = u.uViewNear.value;
      const s = room.unit.interior.size;
      expect(n.x).toBeCloseTo(room.origin.x - WINDOW_VIEW_NEAR_MARGIN, 6);
      expect(n.y).toBeCloseTo(room.origin.x + s.x + WINDOW_VIEW_NEAR_MARGIN, 6);
      expect(n.z).toBeCloseTo(room.origin.z - WINDOW_VIEW_NEAR_MARGIN, 6);
      expect(n.w).toBeCloseTo(room.origin.z + s.z + WINDOW_VIEW_NEAR_MARGIN, 6);
      // the bake's eye stands inside the near wall
      const e = u.uViewEye.value;
      expect(e.x > n.x && e.x < n.y && e.z > n.z && e.z < n.w).toBe(true);
    }
    for (const unit of ["lot_cafe_upstairs", "lot_school_class", "lot_library_reading"]) {
      const { u } = uniformsOf(unit);
      expect(u.uViewNearOn.value).toBe(0);
      if (unit !== "lot_cafe_upstairs") expect(u.uViewGround.value).toBeCloseTo(0, 9);
    }
  });

  it("the shader carries the near wall (its own program key)", () => {
    const { m } = uniformsOf("lot_cafe_room");
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: "#include <common>\n#include <project_vertex>", fragmentShader: "#include <common>\n#include <map_fragment>" };
    m.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain("uViewNear");
    expect(shader.fragmentShader).toContain("uViewNear.w");
    expect(shader.fragmentShader).toContain("viewAll");
    expect(m.customProgramCacheKey()).toBe("lot-window-village-view-5");
  });
});
