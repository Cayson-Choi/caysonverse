import { useLayoutEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Color, DoubleSide, Mesh, MeshBasicMaterial, type Material, type Texture } from "three";
import { useLakeStore } from "../lake/lakeStore";
import { dayNight } from "./dayNightDriver";
import { LAWN_ALL_PARS, bindLawnMaterial, bindLawnUniforms, lawnFallbackOf, lawnIsLight, lawnKey } from "./lawn";
import { GROUND_GRADE } from "./villageModelPrep";
import type { VillageNodes } from "./villageModelPrep";
import { cutFarBackdrop, mountainLandTint } from "./mountains";
import { skylineClearsForest, skylineMode } from "./skyline/skylinePlacement";
import { buildOuterGround, groundMeshesIn, setOuterGround } from "./outerGround";

/** The far trees beyond this radius stand on the outer ground (the old backdrop's triangles beyond it are cut). */
export const OUTER_CUT_RADIUS = 140;
/** The outer ground's brightness against the lit lawn (measured at noon next to the lawn's rim; the lawn is light-mapped, this is not). */
const GRASS_MATCH = 1.2;

/** The village lawn's own texture (`T_grass`): the outer ground's until the lawn's maps are in (lawn.ts). */
const fallbackOf = (m: Material | Material[] | undefined): Texture | null => (m ? lawnFallbackOf(Array.isArray(m) ? m[0]! : m) : null);

/**
 * The village's outer ground (outerGround.ts): one mesh of the village's lawn (lawn.ts: the same scan by world position, the same
 * variants and tint; no relief, it is unlit), rolling foothills with shaded slopes, joined to the baked ground with no step. The old backdrop's flat
 * hills beyond it are cut and its far trees stand on this ground. Draws before nothing special: opaque, one draw call, no per-frame
 * work but two colour writes.
 */
export function OuterGround({ nodes }: { nodes: VillageNodes }) {
  const scene = useThree((s) => s.scene);
  const lakeDrawn = useLakeStore((s) => s.drawn);
  const built = useMemo(() => {
    const roots = [nodes.root];
    const lake = scene.getObjectByName("lake_ground_2")?.parent ?? null;
    if (lake) roots.push(lake);
    const meshes = groundMeshesIn(roots);
    const village = meshes.filter((m) => m.name.startsWith("village_lm"));
    const ground = buildOuterGround(meshes);
    const fallback = fallbackOf(village[0]?.material);
    const grade = GROUND_GRADE.LM_grass ?? [1.4, 1.34, 1.05];
    const material = new MeshBasicMaterial({ map: fallback ?? undefined, vertexColors: true, fog: false, side: DoubleSide });
    material.name = "M_outer_ground";
    material.color = new Color(grade[0]! * GRASS_MATCH, grade[1]! * GRASS_MATCH, grade[2]! * GRASS_MATCH);
    // the lawn's albedo once it is in (the mesh's uv is world metres: for the census); the village's T_grass until then. No relief: unlit
    if (fallback) bindLawnMaterial(material, 1, fallback, false);
    material.onBeforeCompile = (shader) => {
      bindLawnUniforms(shader.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vOgWorld;")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvOgWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
      // the light tier's lawn on the phone's quality, as the village's (lawn.ts LAWN_LIGHT: the two meet at the village's edge)
      shader.fragmentShader = (lawnIsLight() ? "#define LAWN_LIGHT\n" : "") + shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vOgWorld;")
        .replace("void main() {", `${LAWN_ALL_PARS}\nvoid main() {`)
        .replace("#include <map_fragment>", "#ifdef USE_MAP\n  lawnSample( vOgWorld, vec3( 0.0, 1.0, 0.0 ) );\n  diffuseColor.rgb *= lawnAlb;\n#endif");
    };
    material.customProgramCacheKey = () => `village-outer-ground${lawnKey()}`;
    const mesh = new Mesh(ground.geometry, material);
    mesh.name = "village_outer_ground";
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return { mesh, material, ground };
  }, [nodes, scene, lakeDrawn]);

  useLayoutEffect(() => {
    setOuterGround(built.ground);
    return () => setOuterGround(null);
  }, [built]);

  useLayoutEffect(() => {
    const cut = cutFarBackdrop(nodes.root, OUTER_CUT_RADIUS, built.ground.heightAt, skylineMode() === "on" ? skylineClearsForest : undefined);
    return () => cut.restore();
  }, [nodes, built]);

  useLayoutEffect(
    () => () => {
      built.ground.geometry.dispose();
      // (the lawn forgets it and frees its clones; never the fallback: the village's own T_grass)
      built.material.dispose();
    },
    [built],
  );

  useFrame(() => {
    // the land's time-of-day tint (golden hour, the moonlit dark): the same function the ridges use
    const t = mountainLandTint(dayNight.applied);
    const grade = GROUND_GRADE.LM_grass ?? [1.4, 1.34, 1.05];
    const n = dayNight.applied.night;
    // at night the lawn is a cool dark green like the baked lawn's night grade
    const nightK = 1 + (4.2 - 1) * n;
    built.material.color.setRGB(grade[0]! * GRASS_MATCH * t[0]! * nightK, grade[1]! * GRASS_MATCH * t[1]! * nightK, grade[2]! * GRASS_MATCH * t[2]! * nightK);
  });

  return <primitive object={built.mesh} dispose={null} />;
}
