import { describe, expect, it } from "vitest";
import { ShaderLib, Texture } from "three";
import { LAWN, LAWN_FLAT_NORMAL, lawnUniforms } from "../village/lawn";
import { PARK_LAWN_COLOR, parkLawnMaterial } from "./parkLawn";
import { PARK_SETS } from "./pbr";

const maps = () => {
  const albedo = new Texture();
  albedo.name = "lawn_albedo";
  const normal = new Texture();
  normal.name = "lawn_normal";
  normal.image = { width: 1024, height: 1024 };
  return { albedo, normal };
};
const compile = (m: ReturnType<typeof parkLawnMaterial>["material"]) => {
  const shader = { uniforms: {} as Record<string, { value: unknown }>, fragmentShader: ShaderLib.standard.fragmentShader, vertexShader: ShaderLib.standard.vertexShader };
  m.onBeforeCompile(shader as never, null as never);
  return shader;
};
const count = (text: string, sub: string) => text.split(sub).length - 1;

describe("케이슨랜드's lawn: the village's lawn under the park's own sun", () => {
  it("every anchor the patch replaces occurs exactly once in three's standard shaders", () => {
    for (const a of ["#include <common>", "void main() {", "#include <map_fragment>", "#include <normal_fragment_maps>"]) expect(count(ShaderLib.standard.fragmentShader, a), a).toBe(1);
    for (const a of ["#include <common>", "#include <project_vertex>"]) expect(count(ShaderLib.standard.vertexShader, a), a).toBe(1);
  });

  it("reads the scan by world position with its own uniforms (it never waits on the village's switch), tilts the lit normal, keeps the mower passes", () => {
    const mm = maps();
    const lawn = parkLawnMaterial(mm);
    const m = lawn.material;
    expect(m.map!.source).toBe(mm.albedo.source);
    expect(m.map!.repeat.x).toBeCloseTo(1 / LAWN.tileM, 9);
    expect(m.normalMap).toBeNull(); // three's own normal map path stays off
    expect(m.userData.normalMap).toBe("lawn_normal:1024");
    expect(m.roughness).toBeGreaterThan(0.85);
    expect(m.color.toArray()).toEqual([...PARK_LAWN_COLOR.day]);
    const s = compile(m);
    expect(s.uniforms.uLawnNormal!.value).toBe(mm.normal);
    expect(s.uniforms.uLawnNormal).not.toBe(lawnUniforms.uLawnNormal);
    expect(s.uniforms.uLawnTile!.value).toBe(LAWN.tileM);
    expect(s.fragmentShader.startsWith("#define LAWN_NORMAL\n#define LAWN_SLOPES\n#define LAWN_NO_SHEEN\n")).toBe(true);
    // the slopes' projections by the terrain's smooth (interpolated) normal
    expect(count(s.fragmentShader, "lawnSample( vGvWorld, normalize( inverseTransformDirection( vNormal, viewMatrix ) ) );")).toBe(1);
    expect(count(s.fragmentShader, "inverseTransformDirection( normal, viewMatrix ) + lawnTilt * uLawnRelief")).toBe(1);
    expect(s.fragmentShader.indexOf("lawnTilt * uLawnRelief")).toBeGreaterThan(s.fragmentShader.indexOf("#include <normal_fragment_maps>"));
    expect(s.fragmentShader).toContain("float swath = smoothstep( - 0.64, 0.64, cos( course * 0.49 ) ) * 2.0 - 1.0;");
    expect(s.vertexShader).toContain("vGvWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
    expect(m.customProgramCacheKey()).toBe("park-lawn");
    // its clones go with it; the shared scan stays
    const freed: string[] = [];
    m.map!.addEventListener("dispose", () => freed.push("albedo"));
    mm.albedo.addEventListener("dispose", () => freed.push("scan"));
    lawn.dispose();
    expect(freed).toEqual(["albedo"]);
  });

  it("the light tier (no normal map): the scan's albedo, the flat normal, no relief", () => {
    const mm = { ...maps(), normal: null };
    const lawn = parkLawnMaterial(mm);
    const m = lawn.material;
    expect(m.map!.source).toBe(mm.albedo.source);
    expect((m as unknown as { lawnNormalMap?: Texture }).lawnNormalMap).toBeUndefined();
    expect(m.userData.normalMap).toBeUndefined();
    const s = compile(m);
    expect(s.uniforms.uLawnNormal!.value).toBe(LAWN_FLAT_NORMAL);
    expect(s.uniforms.uLawnRelief!.value).toBe(0);
    expect(m.customProgramCacheKey()).toBe("park-lawn");
    lawn.dispose();
  });

  it("without the maps (their files failed) a plain green with the mower passes: never a blank ground", () => {
    const lawn = parkLawnMaterial(null);
    expect(lawn.material.map).toBeNull();
    expect(lawn.material.customProgramCacheKey()).toBe("park-lawn-plain");
    expect(compile(lawn.material).fragmentShader).toContain("float swath");
  });

  it("the park no longer loads the old lawn sets (Grass001, LeafyGrass)", () => {
    expect(PARK_SETS as readonly string[]).not.toContain("Grass001");
    expect(PARK_SETS as readonly string[]).not.toContain("LeafyGrass");
  });
});
