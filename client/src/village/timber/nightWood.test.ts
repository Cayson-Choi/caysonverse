import { describe, expect, it } from "vitest";
import { MeshStandardMaterial, ShaderLib } from "three";
import { HOUSE_LOOK, patchHouseLight } from "../houses/housesPrep";
import { HOUSE_NIGHT_FADE, NIGHT_WOOD, patchNightWood, setNightWood } from "./nightWood";

/** Compile hooks run against three's own standard shader, as the renderer would (lit timber: houses' light, then the night wood). */
function patched(): { uniforms: Record<string, { value: unknown }>; fragmentShader: string; vertexShader: string } {
  const m = new MeshStandardMaterial();
  patchHouseLight(m, "nw-test");
  patchNightWood(m);
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader };
  m.onBeforeCompile(shader as never, undefined as never);
  expect(m.customProgramCacheKey()).toContain("|night-wood");
  return shader;
}

const count = (s: string, sub: string): number => s.split(sub).length - 1;

describe("night wood (rebuilt timber at night)", () => {
  it("every injection lands in three's lit shader (a silent miss would bring the violet back)", () => {
    const f = patched().fragmentShader;
    // the uniforms and helpers, declared once, after the houses' uHouseNight
    expect(count(f, "uniform vec3 uWoodNightTint;")).toBe(1);
    expect(f.indexOf("uniform float uHouseNight;")).toBeLessThan(f.indexOf("float woodNightW()"));
    expect(count(f, "void main() {")).toBe(1);
    // the albedo fade scaled by desat (and the houses' plain fade gone)
    expect(f).toContain("uHouseNight * uWoodNightDesat );");
    expect(f).not.toContain(HOUSE_NIGHT_FADE);
    // every directional light (sun / moon) neutralised
    const dirs = count(f, "getDirectionalLightInfo( directionalLight, directLight );");
    expect(dirs).toBeGreaterThan(0);
    expect(count(f, "directLight.color = woodNightLight( directLight.color );")).toBe(dirs);
    // sky light, environment and moon sheen, before three's indirect terms
    for (const line of ["reflectedLight.directSpecular *= wnSheen;", "irradiance = woodNightLight( irradiance );", "iblIrradiance = woodNightLight( iblIrradiance );", "radiance = woodNightLight( radiance ) * wnSheen;"]) expect(count(f, line)).toBe(1);
    expect(f.indexOf("radiance = woodNightLight( radiance )")).toBeLessThan(f.indexOf("#include <lights_fragment_end>"));
    // the warm lamp term comes after, untouched
    expect(f.indexOf("#include <lights_fragment_end>")).toBeLessThan(f.indexOf("if ( uVillageLit > 0.001 )"));
  });

  it("the night weight is 1 at full night and 0 by day (the day picture stays)", () => {
    const f = patched().fragmentShader;
    const k = Number(/uHouseNight \* ([\d.]+), 0\.0, 1\.0/.exec(f)?.[1]);
    expect(k * HOUSE_LOOK.nightDesaturate).toBeCloseTo(1, 4);
    // woodNightLight / wnSheen are mix( x, ..., w ): w = 0 gives x back
    expect(f).toContain("return mix( c, dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) * uWoodNightTint, woodNightW() );");
    expect(f).toContain("float wnSheen = mix( 1.0, uWoodNightSheen, woodNightW() );");
  });

  it("binds the shared uniforms (the DEV hook moves them live)", () => {
    const u = patched().uniforms;
    expect(u.uHouseNight).toBeDefined();
    const tint = u.uWoodNightTint.value as { toArray(): number[] };
    expect(tint.toArray()).toEqual([...NIGHT_WOOD.tint]);
    expect(u.uWoodNightDesat.value).toBe(NIGHT_WOOD.desat);
    expect(u.uWoodNightSheen.value).toBe(NIGHT_WOOD.sheen);
    setNightWood({ desat: 0.5 });
    expect(u.uWoodNightDesat.value).toBe(0.5);
    setNightWood({ desat: NIGHT_WOOD.desat });
  });
});
