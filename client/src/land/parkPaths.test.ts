import { describe, expect, it } from "vitest";
import { PARK_PLAZA, PARK_SHOP_WALKS } from "@caysonverse/shared/village/parkArea";
import { insidePolygon } from "../village/ground/pathJunctions";
import { fillOwner, padGeometry, parkJunctions, parkKerbGeometry, parkRegions, type PadRect } from "./parkPaths";

// the pads as ParkWorld lays them
const PADS: readonly PadRect[] = [
  [40, -161, 18, 54, "p"],
  [161, -112, 368, 12, "p"],
  [2, -62.5, 12, 87, "g"],
  [2, -13, 18, 12, "p"],
  ...PARK_SHOP_WALKS.map((r): PadRect => [(r.minX + r.maxX) / 2, (r.minZ + r.maxZ) / 2, r.maxX - r.minX, r.maxZ - r.minZ, "p", r.minX < 40 ? "w" : "e"]),
];

// owner 2026-11-29: "이어지는 부분을 좀 봐봐 뭔가 부드럽게 이어지지 않잖아" — 케이슨랜드's joins the same as the village's
describe("케이슨랜드's paths where they meet", () => {
  const j = parkJunctions(PADS, PARK_PLAZA);
  const regions = parkRegions(PADS, PARK_PLAZA);

  it("every join is found and rounded: each shop walk off the promenade, the promenade and the avenue into the plaza, the gravel approach", () => {
    // 6 walks x 2 corners, less the two whose plaza-side corner lies on the plaza (they meet it instead), 4 avenue / plaza, 2 + 2 gravel
    expect(j.corners.length).toBe(PARK_SHOP_WALKS.length * 2 - 2 + 2 + 4 + 4);
    expect(j.corners.filter((c) => !c.centre)).toEqual([]);
    expect(j.fills).toHaveLength(j.corners.length);
    for (const f of j.fills) expect(fillOwner(PADS, f.regions)).not.toBeNull();
  });

  it("no kerb stone stands on any paving or a fillet's wedge, and the kerb only ends at a shop's step or on the gravel", () => {
    const bad: string[] = [];
    for (const run of j.kerbs) {
      run.pts.forEach((p, i) => {
        const a = run.pts[Math.max(0, i - 1)];
        const b = run.pts[Math.min(run.pts.length - 1, i + 1)];
        const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const m = { x: p.x + ((b.z - a.z) / l) * 0.07, z: p.z - ((b.x - a.x) / l) * 0.07 };
        const on = regions.find((r) => insidePolygon(r.outline, m)) ?? j.fills.find((f) => insidePolygon(f.fan, m));
        if (on) bad.push(`(${m.x.toFixed(2)}, ${m.z.toFixed(2)})`);
      });
      if (run.closed) continue;
      for (const p of [run.pts[0], run.pts[run.pts.length - 1]]) {
        const atStep = PARK_SHOP_WALKS.some((w) => (Math.abs(p.x - w.minX) < 1e-3 || Math.abs(p.x - w.maxX) < 1e-3) && p.z >= w.minZ - 1e-3 && p.z <= w.maxZ + 1e-3);
        const onGravel = Math.abs(p.x - -4) < 1e-3 || Math.abs(p.x - 8) < 1e-3;
        expect(atStep || onGravel, `kerb end (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).toBe(true);
      }
    }
    expect(bad).toEqual([]);
  });

  it("the wedges are paved with their pad's own uv (the stone runs on) and the kerb stays a light mesh", () => {
    const fans = j.fills.filter((f) => fillOwner(PADS, f.regions) === 0).map((f) => f.fan);
    expect(fans.length).toBeGreaterThan(0);
    const g = padGeometry(PADS[0], fans);
    const pos = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) {
      expect(uv.getX(i)).toBeCloseTo((pos.getX(i) - 31) / 18, 5);
      expect(uv.getY(i)).toBeCloseTo((-161 - pos.getZ(i) + 27) / 54, 5);
    }
    const idx = g.getIndex()!;
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => idx.getX(t + k));
      const cr = (pos.getZ(b) - pos.getZ(a)) * (pos.getX(c) - pos.getX(a)) - (pos.getX(b) - pos.getX(a)) * (pos.getZ(c) - pos.getZ(a));
      expect(cr).toBeGreaterThanOrEqual(0); // faces up
    }
    expect(parkKerbGeometry(j).getIndex()!.count / 3).toBeLessThan(12000);
  });
});
