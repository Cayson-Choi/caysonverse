import { describe, expect, it } from "vitest";
import { MeshStandardMaterial, ShaderChunk, ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from "three";
import { NORMAL_MAPS_BEVELLED, patchCastleStone } from "./castleStone";

/** Run the material's onBeforeCompile on three's real physical (standard) shader sources, as the renderer does. */
function fragmentOf(m: MeshStandardMaterial): string {
  const shader = {
    vertexShader: ShaderLib.physical.vertexShader,
    fragmentShader: ShaderLib.physical.fragmentShader,
    uniforms: {},
  } as unknown as WebGLProgramParametersWithUniforms;
  m.onBeforeCompile(shader, {} as WebGLRenderer);
  return shader.fragmentShader;
}

describe("castle cut stone: the block bevel reaches the normal (code review 2026-12-04: it never did)", () => {
  it("the expanded normal chunk adds the bevel right after the map's own normalScale", () => {
    expect(NORMAL_MAPS_BEVELLED).not.toBe(ShaderChunk.normal_fragment_maps);
    expect(NORMAL_MAPS_BEVELLED).toContain("mapN.xy *= normalScale;\n\tmapN.xy += cwTilt;");
    expect(NORMAL_MAPS_BEVELLED.match(/mapN\.xy \+= cwTilt;/g)).toHaveLength(1);
  });

  for (const ground of [true, false]) {
    it(`a patched material's fragment shader tilts the normal by cwTilt, after cwTilt is computed (ground ${ground})`, () => {
      const m = new MeshStandardMaterial();
      patchCastleStone(m, 3, { ground });
      const frag = fragmentOf(m);
      expect(frag).not.toContain("#include <normal_fragment_maps>");
      expect(frag.match(/mapN\.xy \+= cwTilt;/g)).toHaveLength(1);
      const declared = frag.indexOf("vec2 cwTilt = vec2(");
      const used = frag.indexOf("mapN.xy += cwTilt;");
      expect(declared).toBeGreaterThan(-1);
      expect(declared).toBeLessThan(used);
      // the other patches still land
      expect(frag).toContain("roughnessFactor = mix( roughnessFactor, 0.97, cwMortar );");
      expect(frag).toContain("cwBlock( cwUv, cwId, cwD );");
      expect("CW_GROUND" in (m.defines ?? {})).toBe(ground);
    });
  }
});
