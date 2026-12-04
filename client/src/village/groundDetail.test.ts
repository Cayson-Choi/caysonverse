import { describe, expect, it } from "vitest";
import { GRAIN_SIZE, GROUND_GRAIN_MATERIALS, GROUND_LAWN_PARS, GROUND_PARS, GROUND_SMOOTH_MATERIAL, LAKE_SUN_SHARE, grainBytes, groundMapFragment, lawnMapFragment } from "./groundDetail";

describe("groundDetail: close-up ground sharpness", () => {
  it("the grain is mean grey (the average colour does not change), varied and deterministic", () => {
    const a = grainBytes();
    expect(a.length).toBe(GRAIN_SIZE * GRAIN_SIZE * 4);
    let sum = 0;
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < a.length; i += 4) {
      sum += a[i]!;
      lo = Math.min(lo, a[i]!);
      hi = Math.max(hi, a[i]!);
    }
    const mean = sum / (a.length / 4);
    expect(mean).toBeGreaterThan(120);
    expect(mean).toBeLessThan(136);
    expect(hi - lo).toBeGreaterThan(60);
    expect(grainBytes()).toEqual(a);
  });

  it("the plaza atlas is the one unique-mapped material that gets the smooth tap, and it is a ground material", () => {
    expect(GROUND_GRAIN_MATERIALS).toContain(GROUND_SMOOTH_MATERIAL);
    expect(groundMapFragment(true)).toContain("villageSmoothTap( map");
    expect(groundMapFragment(false)).not.toContain("villageSmoothTap( map");
    expect(GROUND_PARS.endsWith("void main() {")).toBe(true);
  });

  it("the grain only acts where a texel is magnified, and replaces map_fragment's own sampling", () => {
    const f = groundMapFragment(false);
    expect(f).toContain("magnified");
    expect(f).toContain("diffuseColor *= sampledDiffuseColor");
  });

  it("the lawns' map_fragment: the lawn by world position; the west hill's earth in the village; the lake's edge flattening and sun share", () => {
    expect(GROUND_LAWN_PARS.endsWith("void main() {")).toBe(true);
    expect(GROUND_LAWN_PARS).toContain("void lawnSample( vec3 w, vec3 ng )");
    const village = lawnMapFragment(true, false);
    expect(village).toContain("lawnSample( vSsWorld, ssDayN );");
    expect(village).toContain("gEarth");
    // the earth patches take the lawn scan's own light and dark (no smooth smear), after the lawn is sampled
    expect(village).toContain("gEarth *= mix( 1.0, clamp( lawnGrain, 0.4, 1.8 ), 0.85 );");
    expect(village.indexOf("lawnSample(")).toBeLessThan(village.indexOf("lawnGrain"));
    expect(village).not.toContain("lakeVcW");
    // the village's live sun lights the blades (its n.l), never past the flat ground's dark side (ssDayNl 0 stays 0)
    expect(village).toContain("if ( ssDayNl > 1e-4 ) ssDayNl = max( pow( max( dot( lawnN, uSsSunDir ), 0.0 ), 0.65 ), 1.1e-4 );");
    const lake = lawnMapFragment(false, true);
    expect(lake).not.toContain("gEarth");
    expect(lake).toContain("lakeVcW");
    expect(lake).toContain(`float lawnShare = ${LAKE_SUN_SHARE.toFixed(2)} * ssDayLit * smoothstep( 0.05, 0.25, lawnFlat )`);
    // the blades' sun over the flat ground's; the floor (0.05) only where the share is already 0, so no relief gives exactly 1 (the lake
    // hills' dark triangles: a 0.2 floor under the flat n.l darkened every face that faced the sun at under 0.2)
    expect(lake).toContain("float lawnRatio = max( dot( lawnN, uSsSunDir ), 0.0 ) / max( lawnFlat, 0.05 );");
    expect(lake).not.toContain("ssDayNl = max(");
    // no grain or smooth tap on the lawn (the scan is never magnified at its real size)
    expect(village).not.toContain("magnified");
  });
});
