import { Color, MeshStandardMaterial, type Texture } from "three";
import { LAWN, LAWN_ALL_PARS, lawnUniformsWith, type LawnMaps } from "../village/lawn";

/**
 * 케이슨랜드's lawn (texture roadmap track 1, 2026-12-04): the village's lawn (lawn.ts: the same scan by world position, the same variants,
 * tint and blade relief), lit by the park's own sun through a standard material, with the fairground's mower passes on top.
 *
 * It was Poly Haven leafy_grass at 5 m a tile (a smeared straw-and-leaf plate under a green tint) and before that ambientCG Grass001:
 * neither is loaded any more (~2 MB less of the park's download).
 */

/**
 * The lawn's colour over the park's light, by day and by night (linear). The old lawn's (leafy_grass × (0.4, 1.2, 0.26) by day,
 * × (0.2, 0.5, 0.32) by night) carried over to the new albedo, whose mean is the village's T_grass (LAWN.gain): the same green and
 * brightness under the park's sun as before.
 */
export const PARK_LAWN_COLOR = {
  day: [1.32, 1.62, 0.94] as const,
  night: [0.66, 0.675, 1.15] as const,
};

/** The fairground's mown passes (world xz): long, gently turning swaths that fade out before the rough beyond the coaster. */
const MOWER_PASSES = /* glsl */ `
  {
    vec2 p = vGvWorld.xz;
    vec2 inside = min( p - vec2( - 155.0, - 188.0 ), vec2( 375.0, 10.0 ) - p );
    float fairground = smoothstep( 0.0, 19.0, min( inside.x, inside.y ) );
    float course = p.x * 0.93 + p.y * 0.36 + 2.7 * sin( p.y * 0.034 );
    float swath = smoothstep( - 0.64, 0.64, cos( course * 0.49 ) ) * 2.0 - 1.0;
    diffuseColor.rgb *= 1.0 + fairground * swath * vec3( 0.17, 0.135, 0.09 );
  }`;

export interface ParkLawn {
  material: MeshStandardMaterial;
  dispose(): void;
}

/**
 * The park's lawn material for the terrain (world-metre uv). With `maps` null (the lawn's files failed) a plain green with the mower
 * passes: never a blank ground.
 */
export function parkLawnMaterial(maps: LawnMaps | null): ParkLawn {
  const own: Texture[] = [];
  const m = new MeshStandardMaterial({ color: new Color(...PARK_LAWN_COLOR.day), roughness: 0.92, metalness: 0 });
  m.name = "park_lawn";
  if (maps) {
    // clones (sharing the upload) whose repeat is the terrain's metres a tile: the census reads the real density; the shader samples
    // by world position
    const a = maps.albedo.clone();
    a.repeat.set(1 / LAWN.tileM, 1 / LAWN.tileM);
    a.needsUpdate = true;
    own.push(a);
    m.map = a;
    if (maps.normal) {
      const n = maps.normal.clone();
      n.repeat.copy(a.repeat);
      n.needsUpdate = true;
      own.push(n);
      // the shader's normal map rides as a plain property: the shader gate uploads it ahead; three's own normal map path stays off
      (m as MeshStandardMaterial & { lawnNormalMap?: Texture }).lawnNormalMap = n;
      m.userData.normalMap = `${n.name}:${(n.image as { width?: number } | null)?.width ?? 0}`;
    }
  }
  const uniforms = maps ? lawnUniformsWith(maps) : null;
  m.onBeforeCompile = (shader) => {
    if (uniforms) Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGvWorld;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvGvWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
    // the blades' relief and the slopes' side projections (by the terrain's smooth normal); not the village's swaths: the mower passes
    shader.fragmentShader =
      "#define LAWN_NORMAL\n#define LAWN_SLOPES\n#define LAWN_NO_SHEEN\n" +
      shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vGvWorld;")
        .replace("void main() {", `${LAWN_ALL_PARS}\nvoid main() {`)
        .replace("#include <map_fragment>", `#ifdef USE_MAP\n  lawnSample( vGvWorld, normalize( inverseTransformDirection( vNormal, viewMatrix ) ) );\n  diffuseColor.rgb *= lawnAlb;\n#endif${MOWER_PASSES}`)
        // the blades' tilt (world) on the view-space normal
        .replace(
          "#include <normal_fragment_maps>",
          "#include <normal_fragment_maps>\n#ifdef USE_MAP\n  normal = normalize( ( viewMatrix * vec4( normalize( inverseTransformDirection( normal, viewMatrix ) + lawnTilt * uLawnRelief ), 0.0 ) ).xyz );\n#endif",
        );
  };
  m.customProgramCacheKey = () => (maps ? "park-lawn" : "park-lawn-plain");
  return {
    material: m,
    dispose() {
      m.dispose();
      for (const t of own) t.dispose();
    },
  };
}
