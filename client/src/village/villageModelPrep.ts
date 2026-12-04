import { versionedUrl } from "./modelUrl";
import { SETTS_MATERIALS, SETTS_RELIEF, fixSettsUv } from "./settsRelief";
import { GRASS_MATERIALS, GROUND_SMOOTH_MATERIAL, GROUND_GRAIN_MATERIALS, GROUND_LAWN_PARS, GROUND_PARS, groundGrainTexture, groundMapFragment, lawnMapFragment } from "./groundDetail";
import { LAWN, bindLawnMaterial, bindLawnUniforms, isLawnMap, lawnDefines, lawnKey, setLawnLight, unbindLawnMaterial } from "./lawn";
import { withGroundNormals } from "./groundNormals";
import {
  Box3,
  BufferGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix3,
  Matrix4,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  Vector2,
  Vector3,
  Vector4,
  type Material,
  type Mesh,
  type Object3D,
  type ShaderMaterial,
  type Texture,
} from "three";
import { clearGlassMaterial, memorialCardHide, patchCardHide, type ClearGlass } from "./portal/clearGlass";
import {
  COLLIDER_PREFIX,
  LIGHTMAP_INTENSITY,
  LIGHTMAP_MATERIAL_PREFIX,
  configureLightmap,
  isMesh,
  lightmapMaterial,
  materialsOf,
} from "../game/hub/hubModelPrep";
import {
  WATER,
  ACES_IN_INV,
  ACES_OUT_INV,
  FLAT_SKY_MAPPING,
  INVERSE_TONE_GLSL,
  createWaterMaterial,
  makeRippleTexture,
  type SkyMapping,
} from "./villageWater";
import {
  createFountainWater,
  findFountainWater,
  fountainDayNight,
  fountainPoolGeometry,
  makeFountainNoise,
  tickFountain,
  type FountainWater,
} from "./fountainWater";
import type { ToneCurve } from "../game/quality";
import { NEAR_FADE_KEY } from "../game/clickPick";
import { renderScale } from "../game/renderScale";
import { VILLAGE_LAYOUT } from "@caysonverse/shared/village/villageLayout";
import type { DayNightState } from "./dayNightBlend";
import { SS_DAY_FUNCTION, SS_FRAGMENT_PARS, SS_MAIN_TOP, SS_VERTEX_PARS, SS_VERTEX_WORLD, bindSunShadowUniforms } from "./sunShadows";

/** Rounds of neighbour averaging on the lawns' ground normals (groundNormals.ts): the west hill's triangles stop showing as patches of light. */
export const LAWN_NORMAL_SMOOTHING = 2;

/**
 * The village model (`village.glb`, 케이슨 마을 Task 6) dressed for the game (Task 7) — the pure part, unit-tested
 * with a hand-built node tree (villageModelPrep.test.ts), the same way as the hub's (hubModelPrep.ts).
 *
 * The file's contract (Task 6 report, checked by scripts/check-school-glb.ts `village`):
 *  - `LM_*` materials are unlit with a baked light on the second UV set: the hub's recipe as it is (channel 1,
 *    flipY false, sRGB, `lightMapIntensity` 1.6π). Some carry a tint in COLOR_0 (the loader turns vertex colours on).
 *  - Foliage (`M_leaf_*`, MASK, double-sided) and trunks (`M_bark`) have their light in COLOR_0; many are GPU
 *    instances (EXT_mesh_gpu_instancing: one InstancedMesh, one draw call, per node). Left as loaded.
 *  - `M_sky` is a dome 1.4 km out (display-referred): no fog, never tone-mapped (the rich tier pre-distorts it by
 *    the inverse of its final tone curve, villageWater.ts). The backdrop has its haze baked in and takes no fog:
 *    `M_backdrop` (the hills and the far range) and the forest on the hills, the instanced `inst__far_*` cards (their
 *    leaf material is copied for them, as the village's own trees share it and stay in the fog).
 *  - `M_water` gets the runtime water (villageWater.ts). The waterfall is its own model (falls/, waterfall.glb). The plaza fountain's
 *    water is cut down to its three pools (their own copy of the water, with the landing rings and foam) and the jets,
 *    curtains and drops are drawn anew at run time (fountainWater.ts); `fountain: "old"` keeps the model's tubes.
 *  - `M_glow_plot` (the plots' outline strips) glows: its colour is pushed past white (the rich tier blooms it) and
 *    it shows through the fog.
 *  - Day and night (Task 7A, dayNightBlend.ts): every `LM_*` blends the day light map with the night one (`village_lm_night.webp`,
 *    the same UV set: the moon, and the lamps' and windows' pools) by one shared weight; the foliage's vertex light and
 *    the far hills and forest take the time of day's tint; `M_window` and `M_lamp` (copies) glow warm and past
 *    white at night (the rich tier's bloom picks them up); the fountain's lights glow in the water. `M_glass` is not emissive and goes
 *    dark with the lit weight (`nightGlass`).
 *  - `M_moon` (the node `fountain_moon`, put in by scripts/patch-village-moon.mjs) is the fountain's crescent: unlit
 *    with normals and no light map; it gets the bake's own light on it as a smooth function of the normal (a probe) and
 *    the night bake's fountain lights, blended like the light maps, and a glaze (`moonMaterial`, `MOON_PROBE`).
 *  - `col__*` are the collision boxes (shared/…/generated/villageColliders.ts is generated from them): hidden.
 *  - The ground's flat layers lie 1-3 cm above each other (plaza and road +0.01, plot lawns +0.02, lanes +0.018,
 *    forecourt +0.03); with the far plane at 1.6 km their materials get a polygon offset, the upper layer winning.
 *  - Brightness (the Task 7 gate, with the scene's neutral tone curve and exposure, sceneLighting.ts): the bake's
 *    ambient lift is raised at runtime on the light-mapped materials and the village's foliage (`LIGHT_LIFT`), and the
 *    lawns and plaza get a small grade (`GROUND_GRADE`).
 *
 * `prepareVillage` works on a CLONE of the cached glTF scene. The shared materials are changed idempotently (the
 * light map, the lift, the grade, fog and tone flags, the polygon offset); everything else that changes is a copy
 * made here, listed in `own` and released with `disposeVillage`.
 */

export const VILLAGE_MODEL_URL = versionedUrl("/models/village/village.glb");
export const VILLAGE_LIGHTMAP_URL = versionedUrl("/models/village/village_lm.webp");
/** The night light map: baked on the same UV set as the day one (art/village/tools/bake_village.py --night). */
export const VILLAGE_NIGHT_LIGHTMAP_URL = versionedUrl("/models/village/village_lm_night.webp");

/**
 * The village camera's planes (m): the sky dome is 1.4 km out (and the far range 1.1 km), so the far plane is past
 * it. The near plane is twice the school's 0.1: the ground's 1-2 cm layers then keep their depth order twice as far
 * (the depth buffer's resolution goes with the near plane, not the far one). The village's spring arm stops the camera
 * 0.3 m in front of a wall (activeMap.ts `VILLAGE_CAMERA_PAD`), so a camera pressed into a corner keeps clear of it.
 */
export const VILLAGE_CAMERA_PLANES = { near: 0.2, far: 1600 } as const;

/** The instanced forest cards on the backdrop's hills (`inst__far_<variant>_<k>`). */
export const BACKDROP_FOREST_PREFIX = "inst__far_";

export const MATERIAL = {
  sky: "M_sky",
  backdrop: "M_backdrop",
  glowPlot: "M_glow_plot",
  water: "M_water",
  window: "M_window",
  /** The café's and the flower kiosk's painted interiors behind their shop glass (art: A_shop_glass). */
  shop: "M_shop",
  lamp: "M_lamp",
  glass: "M_glass",
  moon: "M_moon",
} as const;

/** How far past white the plot outlines are pushed (×). The rich tier's bloom starts at luminance 1.6. */
export const GLOW_BOOST = 3.2;

/**
 * The ground's flat layers and their polygon offset (units; more negative is drawn over the rest). The base grass
 * (`LM_grass`, y = 0) has none.
 */
export const GROUND_LAYER_OFFSET: Readonly<Record<string, number>> = {
  LM_plaza: -1,
  // vrb2: the plaza disc's own materials since the rebuild (setts + sidewalk pavers, the ring road with its markings)
  LM_setts: -1,
  LM_road: -1,
  LM_road_x: -1,
  LM_walk: -1,
  LM_lawn: -1,
  LM_concrete: -2,
  LM_stone: -2,
};

/**
 * Where the village's ground decals lie (the avatars' blob shadows, the rich tier's shadow floor; game/groundDecal.ts):
 * 5 cm up, over the memorial forecourt's top (3 cm), with a polygon offset stronger than every ground layer's on both
 * terms (factor -2 against -1, units -8 against -1/-2), as the plot markers do. At the default 3 cm without an offset
 * they drew under the offset layers and the avatars lost their shadows on the forecourt (Task 7 review I2).
 */
export const VILLAGE_GROUND_DECAL = { y: 0.05, polygonOffsetFactor: -2, polygonOffsetUnits: -8 } as const;

/**
 * The bake's ambient lift, raised at runtime (light units: 1 = the albedo as it is). The light map stores light from
 * Cycles with a +0.10 lift (Task 6) and the foliage its light in COLOR_0; under the tone curve the shadowed sides,
 * the dark woods and the leaf undersides fell near black (luma p5 0.00-0.04 in the Task 6 frames). This adds the same
 * light everywhere on the light-mapped materials and the village's own foliage and trunks, which lifts the shadows
 * most (a re-bake with a higher LM_LIFT would do the same, Task 6 report). The backdrop's forest keeps its light.
 */
export const LIGHT_LIFT = 0.2;

/**
 * A colour grade on the ground (× the material's colour, linear). The lawns brighter and sunnier, toward the owner's
 * style picture (art/village/refs/owner_village_style.webp): the ground holds most of every frame, so they carry the
 * frame's brightness. The pale granite plaza darker (0.7), so its paving pattern holds under the exposure and stays
 * below the neutral curve's shoulder, where a live 0.7x shadow still reads (Task 7 review m8; at 0.86 the rich tier's
 * shoulder wiped the avatars' shadows off the paving).
 */
export const GROUND_GRADE: Readonly<Record<string, readonly [number, number, number]>> = {
  LM_grass: [1.4, 1.34, 1.05],
  LM_lawn: [1.4, 1.34, 1.05],
  LM_plaza: [0.7, 0.7, 0.7],
  // vrb2: what T_plaza was, as its own real-scale textures: the same grade
  LM_setts: [0.7, 0.7, 0.7],
  LM_road: [0.7, 0.7, 0.7],
  LM_road_x: [0.7, 0.7, 0.7],
  LM_walk: [0.7, 0.7, 0.7],
};

/**
 * The same grade at night (× the light-mapped light): the day's sunny lime would stay vivid under the moon, so the lawns
 * move toward a cool dark green with the night weight (Task 7A). The plaza's grade is neutral and stays.
 */
export const GROUND_GRADE_NIGHT: Readonly<Record<string, readonly [number, number, number]>> = {
  LM_grass: [0.55, 0.74, 1.05],
  LM_lawn: [0.55, 0.74, 1.05],
};

/** The village's own foliage and trunks: their light is in COLOR_0 (no light map). */
export const FOLIAGE_MATERIALS: readonly string[] = ["M_leaf_green", "M_leaf_cherry", "M_leaf_flora", "M_bark"];

/**
 * The village's own foliage fades out close to the camera (m of view depth): gone nearer than the first, a
 * screen-door dither up to the second. On the tree-lined lanes, the creek path and the plots' lane the third-person
 * camera sits inside a street tree's crown (its spring arm stops at walls, not at leaves), and leaves a hand's width
 * from the lens covered most of the screen: the avatar, the ground and the destination ring behind them
 * (2026-11-10, the click ring's review). The shadows stay (the shadow pass draws its own depth material).
 */
export const FOLIAGE_NEAR_FADE: readonly [number, number] = [1.2, 2.4];
/** The fade's band, shared by every foliage material. */
export const nearFadeUniform = { value: new Vector2(FOLIAGE_NEAR_FADE[0], FOLIAGE_NEAR_FADE[1]) };

/**
 * The time of day's shared uniforms (Task 7A): ONE object each for every patched material, so one write reaches them
 * all (`applyDayNight` writes them from the clock's state, every frame). Their starting values are the afternoon the
 * model was baked in (the day look: lift 0.2, no tint, the day light map alone).
 */
export const liftUniform = { value: LIGHT_LIFT };
/** The colour the lift carries (white by day, moonlit blue at night). */
export const liftTintUniform = { value: new Vector3(1, 1, 1) };
/** × the day light map's light (the golden hour's warm cast). */
export const dayTintUniform = { value: new Vector3(1, 1, 1) };
/** × the foliage's vertex light (warm at dusk, dark blue at night). */
export const foliageTintUniform = { value: new Vector3(1, 1, 1) };
/** The same for the cherry blossoms (`M_leaf_cherry`), darker at night (Task 7A review m-g). */
export const cherryTintUniform = { value: new Vector3(1, 1, 1) };
/** The cherry blossoms' material: its foliage tint is `cherryTintUniform`. */
export const CHERRY_MATERIAL = "M_leaf_cherry";
/** How much it is night (0 day .. 1 night): the runtime blossoms lose their pink under the moon (veg/vegMaterial.ts). */
export const vegNightUniform = { value: 0 };
/**
 * The cool cast of moonlight on the night light map's dim texels (× linear): what the moon alone lights is bluish and
 * a little darker, while the lamps' and windows' pools (bright texels) keep their warm colour.
 */
export const MOON_TINT: readonly [number, number, number] = [0.55, 0.75, 1.2];
export const moonTintUniform = { value: new Vector3(...MOON_TINT) };
/** The night light map's weight: 0 = the day map alone, 1 = the night map alone. */
export const nightBlendUniform = { value: 0 };
/** The night light map (the same UV set as the day one), or null until it is loaded (`setNightLightmap`). */
export const nightMapUniform: { value: Texture | null } = { value: null };

/** Lay the night light map on every patched material (configured like the day one), or take it away (null). */
export function setNightLightmap(texture: Texture | null): void {
  if (texture) configureLightmap(texture);
  nightMapUniform.value = texture;
}

/** The light tier's largest colour-texture side. Keep 2048 so close first-person paving stays crisp on phones. */
export const LIGHT_TIER_MAX_TEXTURE = 2048;

/**
 * Materials whose colour map the phone caps below the tier's 2048 (perf/phone-library, 2026-11-21): a 2048 RGBA map is 21 MB on the GPU
 * and these two never show texels: the bus stop's pad top is a few square metres of flat grey, the backdrop the far horizon.
 */
export const LIGHT_TIER_MATERIAL_CAPS: Readonly<Record<string, number>> = { M_stop_pad: 512, M_backdrop: 1024 };

/** The slice of a canvas `capTextureSize` draws into. */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: "2d"): { drawImage(image: never, x: number, y: number, w: number, h: number): void } | null;
}

const browserCanvas = (): CanvasLike | null =>
  typeof document === "undefined" ? null : (document.createElement("canvas") as unknown as CanvasLike);

/**
 * Shrink a texture's image so its longest side is at most `max` (a canvas copy; the decoded original is closed). Done
 * once per texture, before its first upload. Returns true when it shrank it. Never throws: a texture it cannot draw
 * stays as it is.
 */
export function capTextureSize(
  texture: Texture,
  max: number,
  makeCanvas: () => CanvasLike | null = browserCanvas,
  isUploaded: (t: Texture) => boolean = () => false,
): boolean {
  // Already on the GPU (the graphics setting changed mid-visit): its storage is immutable, a smaller image would show
  // as a quarter of the texture. Only a texture with no GPU copy yet is capped (re-review N2).
  if (isUploaded(texture)) return false;
  const img = texture.image as { width?: number; height?: number; close?: () => void } | null | undefined;
  if (!img || !img.width || !img.height || (img.width <= max && img.height <= max)) return false;
  if (texture.userData.villageCapped) return false;
  const scale = max / Math.max(img.width, img.height);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  let canvas: CanvasLike | null;
  try {
    canvas = makeCanvas();
    if (!canvas) return false;
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext("2d");
    if (!g) return false;
    g.drawImage(img as never, 0, 0, w, h);
  } catch {
    return false;
  }
  try {
    img.close?.(); // an ImageBitmap: free the decoded original now
  } catch {
    // ignore
  }
  texture.image = canvas;
  texture.needsUpdate = true;
  texture.userData.villageCapped = true;
  return true;
}

const COLOUR_MAPS = ["map", "alphaMap", "emissiveMap", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "bumpMap"] as const;

/** Raise the model's oblique-surface filtering so plaza paving stays readable when the camera looks down closely. */
export function configureModelTextureFiltering(root: Object3D, maxAnisotropy = 1): number {
  const anisotropy = Math.max(1, Math.min(16, Math.floor(Number.isFinite(maxAnisotropy) ? maxAnisotropy : 1)));
  const seen = new Set<Texture>();
  let changed = 0;
  root.traverse((o) => {
    if (!isMesh(o)) return;
    for (const m of materialsOf(o)) {
      for (const key of COLOUR_MAPS) {
        const texture = (m as unknown as Record<string, Texture | null | undefined>)[key];
        if (!texture || seen.has(texture)) continue;
        seen.add(texture);
        // the lawn's own maps (lawn.ts) keep their tier's filtering: raising it on the shared upload would upload them again
        if (isLawnMap(texture) || texture.anisotropy >= anisotropy) continue;
        texture.anisotropy = anisotropy;
        texture.needsUpdate = true;
        changed++;
      }
    }
  });
  return changed;
}

/** Cap every texture of the model's materials (not the light maps) at `max` px. Returns how many it shrank. */
export function capModelTextures(
  root: Object3D,
  max: number,
  makeCanvas?: () => CanvasLike | null,
  isUploaded?: (t: Texture) => boolean,
): number {
  const seen = new Set<Texture>();
  let n = 0;
  root.traverse((o) => {
    if (!isMesh(o)) return;
    for (const m of materialsOf(o)) {
      for (const key of COLOUR_MAPS) {
        const t = (m as unknown as Record<string, Texture | null | undefined>)[key];
        if (!t || seen.has(t)) continue;
        seen.add(t);
        // the lawn's own maps are sized by their tier already (lawn.ts)
        if (isLawnMap(t)) continue;
        if (capTextureSize(t, max, makeCanvas, isUploaded)) n++;
      }
    }
  });
  return n;
}

/** Free a texture on the GPU and close its decoded bitmap (Safari keeps a decoded copy otherwise). */
export function freeTexture(t: Texture): void {
  t.dispose();
  const img = t.image as { close?: () => void } | null | undefined;
  try {
    img?.close?.();
  } catch {
    // ignore
  }
}
const lifted = new WeakSet<Material>();

const LIFT_PARS = /* glsl */ `uniform float uVillageLift;
uniform vec3 uVillageLiftTint;
uniform vec3 uVillageDayTint;
uniform vec3 uVillageFoliageTint;
#ifdef USE_LIGHTMAP
uniform float uVillageNight;
uniform sampler2D uVillageNightMap;
uniform vec3 uVillageMoonTint;
#endif
void main() {`;
/**
 * The foliage's near fade (FOLIAGE_NEAR_FADE): `1 / gl_FragCoord.w` is the fragment's view depth; between the band's
 * ends it is kept against an interleaved-gradient-noise threshold, so the leaves thin out instead of popping.
 */
const NEAR_FADE_PARS = /* glsl */ `uniform vec2 uVillageNearFade;
void main() {
	{
		float villageDepth = 1.0 / gl_FragCoord.w;
		if ( villageDepth < uVillageNearFade.y ) {
			float villageKeep = ( villageDepth - uVillageNearFade.x ) / ( uVillageNearFade.y - uVillageNearFade.x );
			float villageNoise = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
			if ( villageKeep < villageNoise ) discard;
		}
	}`;
/** How strongly the close-up ground grain modulates the albedo (groundDetail.ts). */
export const groundGrainAmount = { value: 0.3 };

/** The albedo before COLOR_0 (which is the light on the foliage, a tint on the light-mapped materials). */
const LIFT_ALBEDO = /* glsl */ `vec3 villageAlbedo = diffuseColor.rgb;
#include <color_fragment>`;
/** The moonlit cast of the night map's light (dim texels bluish, the lamps' pools as they are): `liftMaterial`'s. */
const moonlitCast = (light: string) =>
  `mix( uVillageMoonTint, vec3( 1.0 ), smoothstep( 0.04, 0.22, dot( ${light}, vec3( 0.2126, 0.7152, 0.0722 ) ) ) )`;
/**
 * The light map's texel: the day map (× the dusk tint) and the night map, blended by the clock's weight. Each map is
 * read only while it counts (the weight is a uniform: the branch is coherent), so a daytime frame costs one fetch.
 */
const LIGHTMAP_TEXEL_FROM = "vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );";
// `grass`: the west hill's baked lawn has dark rectangles (overlapping unwrap islands, seen as translucent green quads floating on
// the slope): there the lawn never bakes darker than a shaded lawn.
// The fishing lake's lawn bakes darker toward its south and east edges (0.97 near the village down to 0.5-0.7: a ruler-straight step at z 45 and a
// dark strip round the gazebo against the village lawn's flat 0.9): its baked light never falls below the village lawn's, fading out into the
// forest floor east of x 168.
const LAKE_LAWN_LIGHT = /* glsl */ `{
		float lakeLawnW = 1.0 - smoothstep( 184.0, 198.0, vSsWorld.x );
		villageRawLight = max( villageRawLight, vec3( 0.985 * lakeLawnW ) );
	}`;
const lightmapTexelTo = (grass: boolean, lake = false) => /* glsl */ `vec4 lightMapTexel = vec4( 0.0, 0.0, 0.0, 1.0 );
	if ( uVillageNight < 0.999 ) {
		vec3 villageRawLight = texture2D( lightMap, vLightMapUv ).rgb;
		${grass && !lake ? "if ( vSsWorld.x < -80.0 ) villageRawLight = max( villageRawLight, vec3( 0.62 ) );" : ""}
		${lake ? LAKE_LAWN_LIGHT : ""}
		lightMapTexel.rgb = ssDay( villageRawLight, vLightMapUv ) * uVillageDayTint * ( 1.0 - uVillageNight );
	}
	if ( uVillageNight > 0.001 ) {
		vec3 villageNightLight = texture2D( uVillageNightMap, vLightMapUv ).rgb;
		${grass ? "float lawnNight = lawnNightRelief( uVillageNightMap, vLightMapUv, villageNightLight, ssDayN, lawnN, uSsSunDir );" : ""}
		villageNightLight *= ${moonlitCast("villageNightLight")} * ssNightShade();
		${grass ? "villageNightLight *= lawnNight;" : ""}
#ifdef SS_FOREIGN_BAKE
		villageNightLight *= uSsKeep;
#endif
		lightMapTexel.rgb += villageNightLight * uVillageNight;
	}`;
const LIFT_LIGHT = /* glsl */ `#ifdef USE_LIGHTMAP
  reflectedLight.indirectDiffuse += uVillageLift * uVillageLiftTint;
#else
  diffuseColor.rgb = ( diffuseColor.rgb + villageAlbedo * uVillageLift ) * uVillageFoliageTint;
  diffuseColor.rgb *= 1.0 - uSsShade.y * ( 1.0 - ssDayLit ) * step( 1e-4, ssDayNl );
#ifdef SS_FOREIGN_BAKE
  diffuseColor.rgb *= uSsKeep;
#endif
#endif
#include <aomap_fragment>`;

/**
 * The live sun and shadows' part of a patched village shader (sunShadows.ts): the uniforms, and the world position (and
 * the mesh's normal when `geoNormal`: `SS_GEO_NORMAL`) out of the vertex shader. The fragment's code goes in with each
 * material's own recipe.
 */
function patchSunShadows(shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string }, geoNormal = false): void {
  bindSunShadowUniforms(shader.uniforms);
  shader.vertexShader = (geoNormal ? "#define SS_GEO_NORMAL\n" : "") + shader.vertexShader.replace("void main() {", SS_VERTEX_PARS).replace("#include <project_vertex>", SS_VERTEX_WORLD);
}

/**
 * Give a material the time of day's light (idempotent). Light-mapped: `day map × golden tint` blended with the night
 * map, plus the lift; vertex-lit (no light map): `(COLOR_0 + lift) × foliage tint`. Both times multiplied by the albedo, as the
 * light is. The shared uniforms above drive it.
 */
export function liftMaterial(
  material: Material,
  own?: { nightMap?: { value: Texture | null }; nightBlend?: { value: number }; key: string; foreignBake?: boolean; geoNormal?: boolean },
): void {
  if (lifted.has(material)) return;
  lifted.add(material);
  // The village's own leaves and trunks also fade out near the camera; the click pick skips them there (clickPick.ts).
  const foliage = FOLIAGE_MATERIALS.includes(material.name) && material.name !== "M_bark";
  if (foliage) material.userData[NEAR_FADE_KEY] = (FOLIAGE_NEAR_FADE[0] + FOLIAGE_NEAR_FADE[1]) / 2;
  // The ground materials get the close-up sharpening (groundDetail.ts): a smoothed tap on the plaza atlas, a fine grain on all.
  const ground = GROUND_GRAIN_MATERIALS.includes(material.name) && (!own || material.name === "LM_grass");
  // the lawns: one lawn for the village, the lake, the outer ground and 케이슨랜드 (lawn.ts)
  const vary = ground && GRASS_MATERIALS.includes(material.name);
  const catmull = material.name === GROUND_SMOOTH_MATERIAL;
  // the plaza's setts and the pavements: relief out of the stones' own picture, lit by the live sun (settsRelief.ts)
  const setts = !own && SETTS_MATERIALS.includes(material.name);
  // the lawns (village and lake): the real lawn scan by world position, with relief (lawn.ts); the material's map becomes the lawn's
  if (vary) bindLawnMaterial(material, LAWN.fallbackTileM);
  material.onBeforeCompile = (shader) => {
    if (ground) {
      shader.uniforms.uVillageGrain = { value: groundGrainTexture() };
      shader.uniforms.uVillageGrainAmount = groundGrainAmount;
    }
    if (vary) bindLawnUniforms(shader.uniforms);
    shader.uniforms.uVillageLift = liftUniform;
    shader.uniforms.uVillageLiftTint = liftTintUniform;
    shader.uniforms.uVillageDayTint = dayTintUniform;
    shader.uniforms.uVillageFoliageTint = material.name === CHERRY_MATERIAL ? cherryTintUniform : foliageTintUniform;
    // another model's own night light map (the fishing lake, lake/lakeModelPrep.ts) and its own blend weight
    shader.uniforms.uVillageNight = own?.nightBlend ?? nightBlendUniform;
    shader.uniforms.uVillageNightMap = own?.nightMap ?? nightMapUniform;
    shader.uniforms.uVillageMoonTint = moonTintUniform;
    if (foliage) shader.uniforms.uVillageNearFade = nearFadeUniform;
    // the lawns light (and pick their slope projections) by the terrain's smooth normal, not a facet's: no triangle shows on the hills.
    // Another model's ground only when it says its meshes carry normals (the lake's are made at load: lakeModelPrep smoothGroundNormals;
    // a missing attribute reads whatever the context last left there).
    const geoNormal = vary && (!own || !!own.geoNormal);
    patchSunShadows(shader, geoNormal);
    // another model's own bake (release 2: the lake, the waterfall): its baked sun stays, the live shadows only shade it
    shader.fragmentShader = (own?.foreignBake ? "#define SS_FOREIGN_BAKE\n" : "") + (geoNormal ? "#define SS_GEO_NORMAL\n" : "") + (vary ? lawnDefines() : "") + shader.fragmentShader
      .replace("void main() {", foliage ? LIFT_PARS.replace("void main() {", NEAR_FADE_PARS) : LIFT_PARS)
      .replace(LIGHTMAP_TEXEL_FROM, lightmapTexelTo(vary, vary && !!own))
      .replace("void main() {", ground ? (vary ? GROUND_LAWN_PARS : GROUND_PARS) : "void main() {")
      .replace("#include <map_fragment>", ground ? (vary ? lawnMapFragment(!own, !!own) : groundMapFragment(catmull)) : setts ? SETTS_RELIEF : "#include <map_fragment>")
      .replace("#include <color_fragment>", LIFT_ALBEDO)
      .replace("#include <aomap_fragment>", LIFT_LIGHT)
      .replace("void main() {", `${SS_FRAGMENT_PARS}${SS_DAY_FUNCTION}void main() {\n${SS_MAIN_TOP}`);
  };
  material.customProgramCacheKey = () =>
    (foliage ? "village-light-foliage" : setts ? "village-light-setts" : ground ? (catmull ? "village-light-ground-smooth" : vary ? "village-light-ground-grass" : "village-light-ground") : "village-light") + (vary ? lawnKey() : "") + (own ? `-${own.key}` : "");
  material.needsUpdate = true;
}

/**
 * The night lights: `M_window` and `M_lamp` (copies) glow warm and past white once the clock turns them on
 * (`DayNightState.lights`, from night 0.3). The texture stays as the detail (mullions, curtains, the lamp's metal),
 * pulled toward the glow colour; the rich tier's bloom (threshold 1.6) lets the lit ones shine.
 */
export const LIT = {
  /**
   * Review 2026-11-15: (1.0, 0.76, 0.46) — linear, so sRGB (255, 227, 181) — at boost 2.1 clipped every channel of a pale
   * pane, and lit windows read as cold cream plates. A 2700 K incandescent is sRGB (255, 169, 87), linear about
   * (1.0, 0.40, 0.10): warm amber panes, the curtains' folds still showing, the brightest past the rich tier's bloom.
   */
  window: { color: [1.0, 0.45, 0.14], boost: 1.7 },
  lamp: { color: [1.0, 0.5, 0.18], boost: 2.6 },
  /**
   * A shop's painted interior (`M_shop`: the café's room, the kiosk's flower shelves). The windows' recipe replaces each
   * texel with the glow colour by its luma, which flattened these pictures into a cream plate at night (review
   * 2026-11-15); a shop's light multiplies the picture instead (`LIT_SHOP`), so its shelves, menu board, pendants and
   * flowers stay legible and only its brightest spots (the lamps' pools) reach the bloom.
   */
  shop: { color: [1.0, 0.88, 0.7], boost: 2.3 },
} as const;
/** How lit the windows and lamps are (0..1), shared by their copies. */
export const litUniform = { value: 0 };
const LIT_PARS = /* glsl */ `uniform float uVillageLit;
uniform vec3 uVillageLitColor;
uniform float uVillageLitBoost;
void main() {`;
const LIT_GLOW = /* glsl */ `#include <map_fragment>
float villageGlowLuma = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
diffuseColor.rgb = mix( diffuseColor.rgb, uVillageLitColor * ( 0.4 + 0.9 * villageGlowLuma ) * uVillageLitBoost, uVillageLit );`;

/** A shop's interior at night: the picture × the warm light (keeps its detail; see LIT.shop). */
const LIT_SHOP = /* glsl */ `#include <map_fragment>
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * uVillageLitColor * uVillageLitBoost, uVillageLit );`;

const GLASS_PARS = /* glsl */ `uniform float uVillageLit;
void main() {`;
/** At night the unlit glass sheet would keep glowing with the day's sky sheen: it goes dark with the windows' lit weight. */
const GLASS_NIGHT = /* glsl */ `#include <map_fragment>
diffuseColor.rgb *= mix( 1.0, 0.1, uVillageLit );
diffuseColor.a *= mix( 1.0, 0.55, uVillageLit );`;

/** How much a village pane hides what is behind it where no room is drawn: little (the kiosk's flowers and the lanterns' flames show). */
export const VILLAGE_GLASS_DARK = 0.3;

/** Dim the shared `M_glass` (windows, doors, shop glass) with the night, in place and idempotently (house review 2026-11-13). */
export function nightGlass(m: Material): void {
  const b = m as MeshBasicMaterial;
  b.onBeforeCompile = (shader) => {
    shader.uniforms.uVillageLit = litUniform;
    shader.fragmentShader = shader.fragmentShader.replace("void main() {", GLASS_PARS).replace("#include <map_fragment>", GLASS_NIGHT);
  };
  b.customProgramCacheKey = () => "village-glass-night";
  b.needsUpdate = true;
}

/** A copy of a window or lamp material that glows with `litUniform`. */
export function litMaterial(source: Material, kind: keyof typeof LIT): MeshBasicMaterial {
  const m = (source as MeshBasicMaterial).clone();
  const uniforms = {
    uVillageLit: litUniform,
    uVillageLitColor: { value: new Vector3(...LIT[kind].color) },
    uVillageLitBoost: { value: LIT[kind].boost },
  };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", LIT_PARS)
      .replace("#include <map_fragment>", kind === "shop" ? LIT_SHOP : LIT_GLOW);
  };
  m.customProgramCacheKey = () => (kind === "shop" ? "village-lit-shop" : "village-lit");
  return m;
}

/** The fountain's lights in the water at night: how hard they glow (the water shader's `uFountain.w`). */
export const FOUNTAIN_GLOW_STRENGTH = 1.5;

/**
 * The fountain's crescent (`M_moon` on the node `fountain_moon`, scripts/patch-village-moon.mjs). Light-mapped, it got
 * ~3.5 texels per metre of the shared 2048² map, in 11 UV islands, which showed as stepped bands along its edges. Now it
 * is a dense, round-rimmed mesh with smooth normals (unlit like every village material), and its light is the bake's own
 * light on it as a smooth function instead of texels — a probe:
 *  - `day`, `night`: the light map's value (L / 2, linear, as the map stores it) on the old crescent, as nine
 *    spherical-harmonic terms of the surface normal (game axes; basis 1, y, z, x, xy, yz, 3z² − 1, xz, x² − y²). Fitted to
 *    all 584 texels of the old crescent in the 2c416d8 bake (robust least squares, a ridge on the l = 2 band; rms 0.065
 *    by day, which is mostly the seams this removes, 0.014 at night): art/village/tools/fit_moon_probe.py. They hold
 *    while the bake's light does (bake_village.py: the day sun and sky, `NIGHT`);
 *  - `uplight`: the night bake's fountain lights, which light the crescent's lower half by its height (no function of
 *    the normal alone holds them): eight 50 W point lights at r 1.9 m, 1.0 m up (build_village.py), in the map's units
 *    `gain` · cos θ / d² (Cycles' diffuse light from P W is P / 4π² · cos θ / d², the map stores half: 50 / 8π²; a free
 *    fit of the night texels gave 0.65 / 0.65 / 0.63 × the colour), shaded by the upper bowl (r 1.62 m at 1.6 m) where it
 *    stands between a light and the crescent (the same fit without the bowl misses the texels by 3×);
 *  - then every light-mapped surface's recipe (`liftMaterial`): day × the dusk tint and night × its moonlit cast,
 *    blended by the night map's weight, clipped at 1 as the map is, × lightMapIntensity / π (1.6), + the lift × its
 *    tint, × the albedo. So the crescent keeps its old colours by day and night and turns with everything around it;
 *  - `glaze`: a polished glaze on top: the same light seen in the mirrored direction × a glaze's environment BRDF (F0
 *    0.04, `roughness`; Karis' fit, as three's physical material uses), about 4 % facing the eye and a third at the rim.
 */
export const MOON_PROBE = {
  // vrb2: the day probe without the sun's direct light (the sun-split bake: the game adds the real sun live). The shipped
  // probe minus the sun's own SH9 projection, measured by art/village/tools/fit_moon_probe_split.py (the crescent baked alone
  // in the day scene: full light and the sun lamp's direct light on the same texels, fitted the same way)
  day: [
    [0.3951, 0.4916, 0.6115],
    [0.1454, 0.2389, 0.3376],
    [-0.1027, -0.1094, -0.0763],
    [-0.0997, -0.0317, 0.0067],
    [-0.2119, -0.1531, -0.1437],
    [-0.0173, -0.0295, 0.0168],
    [0.0522, 0.0466, 0.0487],
    [0.1548, 0.0898, 0.0477],
    [0.0091, 0.0412, 0.0715],
  ],
  night: [
    [0.025, 0.0289, 0.0427],
    [0.0077, 0.011, 0.0225],
    [0.0096, 0.0112, 0.0165],
    [0.0062, 0.007, 0.012],
    [0.0129, 0.0145, 0.0163],
    [0.0097, 0.0122, 0.0153],
    [0.0019, 0.0018, 0.0025],
    [0.0011, -0.0002, -0.0008],
    [-0.0029, -0.0043, -0.0059],
  ],
  uplight: { gain: 0.6333, color: [0.7, 0.86, 1.0], count: 8, radius: 1.9, height: 1.0, phase: 0.2, bowlRadius: 1.62, bowlY: 1.6, soft: 0.12 },
  glaze: { strength: 1, roughness: 0.32 },
} as const;

/** × the crescent's light by day (1 at night): the bright white crescent glared against the daytime sky. */
export const MOON_DAY_DIM = 0.5;

type Rgb = readonly [number, number, number];
/** A probe's value for the unit normal `n` (game axes), unclipped: the GLSL's `moonSH`. */
export function moonProbe(c: readonly Rgb[], n: readonly [number, number, number]): [number, number, number] {
  const [x, y, z] = n;
  const basis = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
  return [0, 1, 2].map((k) => basis.reduce((s, b, i) => s + b * c[i]![k]!, 0)) as [number, number, number];
}

const moonPatched = new WeakSet<Material>();
const f4 = (n: number) => n.toFixed(4);
const vec3Of = (c: readonly number[]) => `vec3( ${c.map(f4).join(", ")} )`;
const shArray = (name: string, c: readonly Rgb[]) => `const vec3 ${name}[ 9 ] = vec3[ 9 ](\n\t${c.map(vec3Of).join(",\n\t")}\n);`;

const MOON_VERTEX_PARS = /* glsl */ `varying vec3 vMoonWorld;
varying vec3 vMoonNormal;
void main() {`;
const MOON_VERTEX = /* glsl */ `#include <project_vertex>
	vMoonWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
	vMoonNormal = normalize( mat3( modelMatrix ) * normal );`;
function moonFragmentPars(): string {
  const u = MOON_PROBE.uplight;
  return /* glsl */ `uniform float uVillageLift;
uniform vec3 uVillageLiftTint;
uniform vec3 uVillageDayTint;
uniform vec3 uVillageMoonTint;
uniform float uVillageNight;
uniform vec2 uMoonFountain;
varying vec3 vMoonWorld;
varying vec3 vMoonNormal;
${shArray("MOON_DAY", MOON_PROBE.day)}
${shArray("MOON_NIGHT", MOON_PROBE.night)}
#define MOON_UPLIGHTS ${u.count}
#define MOON_UPLIGHT_RADIUS ${f4(u.radius)}
#define MOON_UPLIGHT_Y ${f4(u.height)}
#define MOON_UPLIGHT_PHASE ${f4(u.phase)}
#define MOON_UPLIGHT_COLOR ${vec3Of(u.color.map((c) => c * u.gain))}
#define MOON_BOWL_R ${f4(u.bowlRadius)}
#define MOON_BOWL_Y ${f4(u.bowlY)}
#define MOON_BOWL_SOFT ${f4(u.soft)}
#define MOON_LIGHTMAP_SCALE ${f4(LIGHTMAP_INTENSITY / Math.PI)}
#define MOON_DAY_DIM ${f4(MOON_DAY_DIM)}
#define MOON_GLAZE ${f4(MOON_PROBE.glaze.strength)}
#define MOON_GLAZE_ROUGHNESS ${f4(MOON_PROBE.glaze.roughness)}
vec3 moonSH( const in vec3 c[ 9 ], const in vec3 n ) {
	return c[ 0 ] + c[ 1 ] * n.y + c[ 2 ] * n.z + c[ 3 ] * n.x + c[ 4 ] * ( n.x * n.y ) + c[ 5 ] * ( n.y * n.z )
		+ c[ 6 ] * ( 3.0 * n.z * n.z - 1.0 ) + c[ 7 ] * ( n.x * n.z ) + c[ 8 ] * ( n.x * n.x - n.y * n.y );
}
// the fountain's lights on a point of the crescent (cos / d², the upper bowl's shadow), the map's units / the colour
float moonUplight( const in vec3 p, const in vec3 n ) {
	float lit = 0.0;
	for ( int k = 0; k < MOON_UPLIGHTS; k ++ ) {
		float a = 6.2831853 * float( k ) / float( MOON_UPLIGHTS ) + MOON_UPLIGHT_PHASE;
		vec3 lp = vec3( uMoonFountain.x + MOON_UPLIGHT_RADIUS * cos( a ), MOON_UPLIGHT_Y, uMoonFountain.y + MOON_UPLIGHT_RADIUS * sin( a ) );
		vec3 toLight = lp - p;
		float d2 = dot( toLight, toLight );
		float t = ( MOON_BOWL_Y - lp.y ) / max( p.y - lp.y, 1e-3 );
		float open = smoothstep( MOON_BOWL_R - MOON_BOWL_SOFT, MOON_BOWL_R + MOON_BOWL_SOFT, length( mix( lp.xz, p.xz, t ) - uMoonFountain ) );
		lit += max( dot( n, toLight * inversesqrt( d2 ) ), 0.0 ) / d2 * open;
	}
	return lit;
}
// the light a light-mapped surface facing n would get here (liftMaterial's recipe on the probe's texel; the live sun in
// place of the baked one, shadowed by lit)
vec3 moonLight( const in vec3 n, const in float uplight, const in float lit ) {
	vec3 texel = vec3( 0.0 );
	if ( uVillageNight < 0.999 ) texel = ssProbeDay( clamp( moonSH( MOON_DAY, n ), 0.0, 1.0 ), n, lit ) * uVillageDayTint * ( 1.0 - uVillageNight );
	if ( uVillageNight > 0.001 ) {
		vec3 villageNightLight = clamp( moonSH( MOON_NIGHT, n ) + uplight * MOON_UPLIGHT_COLOR, 0.0, 1.0 );
		villageNightLight *= ${moonlitCast("villageNightLight")} * ssNightShade();
		texel += villageNightLight * uVillageNight;
	}
	// by day the white crescent glared against the sky: dimmed (B2); the night keeps the bake value
	return ( texel * MOON_LIGHTMAP_SCALE + uVillageLift * uVillageLiftTint ) * mix( MOON_DAY_DIM, 1.0, uVillageNight );
}
void main() {`;
}
/** Where three's basic shader adds a light-map-less material's light (1.0: unlit). */
export const MOON_LIGHT_FROM = "reflectedLight.indirectDiffuse += vec3( 1.0 );";
const MOON_LIGHT_TO = /* glsl */ `{
			vec3 moonN = normalize( vMoonNormal );
			reflectedLight.indirectDiffuse += moonLight( moonN, uVillageNight > 0.001 ? moonUplight( vMoonWorld, moonN ) : 0.0, ssDayLit );
		}`;
/** Where its outgoing light is summed up: the glaze goes on top (not × the albedo). */
export const MOON_GLAZE_FROM = "vec3 outgoingLight = reflectedLight.indirectDiffuse;";
const MOON_GLAZE_TO = /* glsl */ `vec3 outgoingLight = reflectedLight.indirectDiffuse;
	{
		vec3 moonN = normalize( vMoonNormal );
		vec3 moonV = normalize( cameraPosition - vMoonWorld );
		float moonNV = saturate( dot( moonN, moonV ) );
		const vec4 moonC0 = vec4( - 1.0, - 0.0275, - 0.572, 0.022 );
		const vec4 moonC1 = vec4( 1.0, 0.0425, 1.04, - 0.04 );
		vec4 moonR = MOON_GLAZE_ROUGHNESS * moonC0 + moonC1;
		float moonA = min( moonR.x * moonR.x, exp2( - 9.28 * moonNV ) ) * moonR.x + moonR.y;
		vec2 moonAB = vec2( - 1.04, 1.04 ) * moonA + moonR.zw;
		outgoingLight += moonLight( reflect( - moonV, moonN ), 0.0, ssDayLit ) * ( 0.04 * moonAB.x + moonAB.y ) * MOON_GLAZE;
	}`;

/**
 * Light the crescent's material (three's unlit MeshBasicMaterial from the GLB) with the probe and give it its glaze
 * (idempotent; the village's shared time-of-day uniforms drive it, as they drive the light-mapped materials).
 */
export function moonMaterial(material: Material): void {
  if (moonPatched.has(material)) return;
  moonPatched.add(material);
  const f = VILLAGE_LAYOUT.plaza.fountain.centre;
  const uniforms = {
    uVillageLift: liftUniform,
    uVillageLiftTint: liftTintUniform,
    uVillageDayTint: dayTintUniform,
    uVillageMoonTint: moonTintUniform,
    uVillageNight: nightBlendUniform,
    uMoonFountain: { value: new Vector2(f.x, f.z) },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("void main() {", MOON_VERTEX_PARS).replace("#include <project_vertex>", MOON_VERTEX);
    patchSunShadows(shader, true);
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", `${SS_FRAGMENT_PARS}${SS_DAY_FUNCTION}${moonFragmentPars()}\n${SS_MAIN_TOP}`)
      .replace(MOON_LIGHT_FROM, MOON_LIGHT_TO)
      .replace(MOON_GLAZE_FROM, MOON_GLAZE_TO);
  };
  material.customProgramCacheKey = () => "village-moon";
  material.needsUpdate = true;
}

export interface VillageNodes {
  root: Object3D;
  /** The water surfaces' material (one, shared by every `M_water` primitive), or null. */
  water: ShaderMaterial | null;
  /** The dome's material (a copy), whose exposure the rich tier keeps in step with the renderer. */
  sky: MeshBasicMaterial | null;
  /** The sky dome's mapping, for the water's reflection. */
  skyMapping: SkyMapping;
  /** The far hills and the forest on them: x the time of day's haze tint (the hills' material is shared). */
  hazed: MeshBasicMaterial[];
  /** The graded ground materials (shared): the day's grade moves to the night's with the night weight. */
  graded: Array<{ material: MeshBasicMaterial; day: readonly [number, number, number]; night: readonly [number, number, number] }>;
  /** The stars (a layer of points just inside the dome), fading in with the night; null when none. */
  stars: Points | null;
  /**
   * The plaza fountain's runtime water (fountainWater.ts) and its pool's material (the model's fountain water cut down
   * to its pools), or null (`fountain: "old"`, or no fountain in the model).
   */
  fountain: { water: FountainWater; pool: ShaderMaterial } | null;
  /**
   * The village's panes (`M_glass`: the memorial's shop front, the kiosk, the lanterns): clear glass (portal/clearGlass.ts, owner
   * 2026-11-21 — the model's milky sheet with its painted streak is gone), clear over a room drawn behind it, a faint dark sheen elsewhere.
   */
  glass: ClearGlass | null;
  /** Materials, textures and geometries this call made (and nothing else): dispose them with the scene. */
  own: Array<Material | Texture | BufferGeometry>;
}

/** What `prepareVillage` may do differently. */
export interface VillageOptions {
  /**
   * The plaza fountain's water: "new" (default) cuts the model's jets and sheets away and draws real water at run
   * time; "old" leaves the model's water as it is (the DEV `?water=old` comparison).
   */
  fountain?: "new" | "old";
}

/** The light tier draws cheaper water and the dome untone-mapped; the rich tier, two ripple layers and a pre-distorted dome. */
export type VillageTier = "high" | "low";

const tmp = new Vector3();

/**
 * Fit how the dome's texture lies on directions (see `SkyMapping`) from the dome's vertices: the azimuth's sign and
 * offset by a circular mean (the u wrap seam does not matter), the elevation's scale and offset by least squares.
 */
export function fitSkyMapping(geometry: BufferGeometry, matrixWorld?: Matrix4): SkyMapping {
  const pos = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  if (!pos || !uv || pos.count < 3) return FLAT_SKY_MAPPING;
  const world = (i: number) => (matrixWorld ? tmp.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld) : tmp.fromBufferAttribute(pos, i));
  const bb = new Box3();
  for (let i = 0; i < pos.count; i++) bb.expandByPoint(world(i));
  // A sphere's cap (the dome reaches a little below the horizon): its centre is a radius below the top.
  const radius = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2;
  const centre = new Vector3((bb.min.x + bb.max.x) / 2, bb.max.y - radius, (bb.min.z + bb.max.z) / 2);
  const step = Math.max(1, Math.floor(pos.count / 4000));
  let best: { sign: number; offset: number; spread: number } | null = null;
  for (const sign of [1, -1]) {
    let cs = 0;
    let sn = 0;
    let n = 0;
    for (let i = 0; i < pos.count; i += step) {
      world(i).sub(centre);
      const horiz = Math.hypot(tmp.x, tmp.z);
      if (horiz < 1e-3 * tmp.length()) continue; // the zenith has no azimuth
      const az = Math.atan2(tmp.x, tmp.z);
      const offset = uv.getX(i) - (sign * az) / (2 * Math.PI);
      cs += Math.cos(offset * 2 * Math.PI);
      sn += Math.sin(offset * 2 * Math.PI);
      n++;
    }
    if (n === 0) continue;
    const r = Math.hypot(cs, sn) / n; // 1 = every vertex agrees
    const offset = ((Math.atan2(sn, cs) / (2 * Math.PI)) % 1 + 1) % 1;
    if (!best || 1 - r < best.spread) best = { sign, offset, spread: 1 - r };
  }
  // v against elevation (radians).
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let n = 0;
  for (let i = 0; i < pos.count; i += step) {
    world(i).sub(centre);
    const len = tmp.length();
    if (len === 0) continue;
    const el = Math.asin(Math.min(1, Math.max(-1, tmp.y / len)));
    const v = uv.getY(i);
    sx += el;
    sy += v;
    sxx += el * el;
    sxy += el * v;
    n++;
  }
  const den = n * sxx - sx * sx;
  if (!best || n < 2 || Math.abs(den) < 1e-9) return FLAT_SKY_MAPPING;
  const vScale = (n * sxy - sx * sy) / den;
  const vOffset = (sy - vScale * sx) / n;
  return { uSign: best.sign, uOffset: best.offset, vScale, vOffset };
}

/** The meshes below `root` that use the material named `name`. */
function meshesWith(root: Object3D, name: string): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if (isMesh(o) && materialsOf(o).some((m) => m.name === name)) out.push(o);
  });
  return out;
}

/** Replace every use of the material named `name` below `root` by `replacement`. */
function swapMaterial(root: Object3D, name: string, replacement: Material): void {
  root.traverse((o) => {
    if (!isMesh(o)) return;
    if (Array.isArray(o.material)) o.material = o.material.map((m) => (m.name === name ? replacement : m));
    else if (o.material.name === name) o.material = replacement;
  });
}

/** The dome's material for a tier: untone-mapped, no fog, and on the rich tier pre-distorted (see villageWater.ts). */
function skyMaterial(source: MeshBasicMaterial, tier: VillageTier, curve: ToneCurve): MeshBasicMaterial {
  const m = source.clone();
  m.fog = false;
  m.toneMapped = false;
  // The dome is the backdrop of everything: drawn first and never in the depth buffer, so the sun glow behind the hills
  // (DayNight.tsx) is not cut along the dome's polygon facets.
  m.depthWrite = false;
  if (tier === "high") {
    const uniforms = {
      uAcesInInv: { value: new Matrix3().copy(ACES_IN_INV) },
      uAcesOutInv: { value: new Matrix3().copy(ACES_OUT_INV) },
      uExposure: { value: 1 },
    };
    m.userData.inverseTone = uniforms;
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", `${curve === "neutral" ? "#define VILLAGE_INVERSE_NEUTRAL\n" : ""}${INVERSE_TONE_GLSL}\nvoid main() {`)
        .replace("#include <tonemapping_fragment>", "gl_FragColor.rgb = villageInverseTone( gl_FragColor.rgb );\n#include <tonemapping_fragment>");
    };
    m.customProgramCacheKey = () => `village-sky-inverse-${curve}`;
  }
  return m;
}

/**
 * Dress a clone of the village model for the game (see the file header). Safe to call again on the same source
 * scene (the shared materials are changed idempotently); every call makes its own copies of what it changes more.
 */
export function prepareVillage(
  source: Object3D,
  lightmap: Texture,
  tier: VillageTier,
  curve: ToneCurve = "neutral",
  nightLightmap?: Texture | null,
  isUploaded?: (t: Texture) => boolean,
  maxAnisotropy = 1,
  options: VillageOptions = {},
): VillageNodes {
  const root = source.clone(true);
  // the lawns compile the light tier's lawn on the phone's quality (lawn.ts LAWN_LIGHT: its relief and far grain cost a phone's GPU)
  setLawnLight(tier === "low");
  configureLightmap(lightmap);
  lightmap.anisotropy = Math.max(lightmap.anisotropy, Math.min(16, Math.max(1, Math.floor(maxAnisotropy))));
  lightmap.needsUpdate = true;
  configureModelTextureFiltering(root, maxAnisotropy);
  // The night light map is loaded on its own when night is near (VillageModel's NightLightmap, final fix I2b):
  // left out, the current one stays; null clears it.
  if (nightLightmap !== undefined) setNightLightmap(nightLightmap);
  // The light (phone) tier caps oversized colour textures at 2048 px while retaining close floor detail.
  if (tier === "low") {
    capModelTextures(source, LIGHT_TIER_MAX_TEXTURE, undefined, isUploaded);
    source.traverse((o) => {
      if (!isMesh(o)) return;
      for (const m of materialsOf(o)) {
        const cap = LIGHT_TIER_MATERIAL_CAPS[m.name];
        const map = (m as unknown as { map?: Texture | null }).map;
        if (cap && map) capTextureSize(map, cap, undefined, isUploaded);
      }
    });
  }
  const own: VillageNodes["own"] = [];
  const hazed: MeshBasicMaterial[] = [];
  const graded: VillageNodes["graded"] = [];
  const found = new Map<string, Material>();

  root.traverse((o) => {
    if (o.name.startsWith(COLLIDER_PREFIX)) {
      o.visible = false;
      return;
    }
    if (!isMesh(o)) return;
    // the plaza's inner court of setts, relaid straight (the build's rings smear there: settsRelief.ts)
    if (materialsOf(o).some((m) => m.name === "LM_setts")) {
      o.updateWorldMatrix(true, false);
      const fixed = fixSettsUv(o.geometry, o.matrixWorld);
      if (fixed.relaid > 0) {
        o.geometry = fixed.geometry;
        own.push(fixed.geometry);
      } else fixed.geometry.dispose();
    }
    // the lawns' ground (a mesh of LM_grass alone): smooth normals welded across the export's split corners and softened
    // (groundNormals.ts): the live sun, the blades' relief and the slope projections read a smooth hill, not the west hill's facets
    if (materialsOf(o).every((m) => m.name === "LM_grass")) {
      const smooth = withGroundNormals(o.geometry, LAWN_NORMAL_SMOOTHING);
      o.geometry = smooth;
      own.push(smooth);
    }
    for (const m of materialsOf(o)) {
      if (!found.has(m.name)) found.set(m.name, m);
      if (m.name.startsWith(LIGHTMAP_MATERIAL_PREFIX) || (FOLIAGE_MATERIALS.includes(m.name) && !o.name.startsWith(BACKDROP_FOREST_PREFIX))) {
        liftMaterial(m);
      }
      if (m.name.startsWith(LIGHTMAP_MATERIAL_PREFIX)) {
        lightmapMaterial(m, lightmap);
        const grade = GROUND_GRADE[m.name];
        if (grade) {
          (m as MeshBasicMaterial).color.setRGB(grade[0], grade[1], grade[2]);
          const night = GROUND_GRADE_NIGHT[m.name];
          if (night && !graded.some((g) => g.material === m)) graded.push({ material: m as MeshBasicMaterial, day: grade, night });
        }
        const offset = GROUND_LAYER_OFFSET[m.name];
        if (offset !== undefined && (!m.polygonOffset || m.polygonOffsetUnits !== offset)) {
          m.polygonOffset = true;
          m.polygonOffsetFactor = -1;
          m.polygonOffsetUnits = offset;
          m.needsUpdate = true;
        }
      } else if (m.name === MATERIAL.moon) {
        moonMaterial(m);
      } else if (m.name === MATERIAL.backdrop) {
        if ((m as MeshBasicMaterial).fog) {
          (m as MeshBasicMaterial).fog = false;
          m.needsUpdate = true;
        }
        if (!hazed.includes(m as MeshBasicMaterial)) hazed.push(m as MeshBasicMaterial);
      }
    }
  });
  root.updateMatrixWorld(true);

  // The sky dome: its own material per tier, and its texture's mapping for the water's reflection.
  let sky: MeshBasicMaterial | null = null;
  let skyMapping = FLAT_SKY_MAPPING;
  const skySource = found.get(MATERIAL.sky) as MeshBasicMaterial | undefined;
  if (skySource) {
    sky = skyMaterial(skySource, tier, curve);
    own.push(sky);
    swapMaterial(root, MATERIAL.sky, sky);
    const dome = meshesWith(root, MATERIAL.sky)[0];
    if (dome) {
      skyMapping = fitSkyMapping(dome.geometry, dome.matrixWorld);
      dome.renderOrder = -100;
    }
  }

  // The forest on the backdrop's hills: no fog, like the hills under it (one copy per leaf material it uses).
  const forestCopies = new Map<Material, Material>();
  root.traverse((o) => {
    if (!isMesh(o) || !o.name.startsWith(BACKDROP_FOREST_PREFIX)) return;
    const swap = (m: Material): Material => {
      let copy = forestCopies.get(m);
      if (!copy) {
        const c = (m as MeshBasicMaterial).clone();
        c.fog = false;
        own.push(c);
        hazed.push(c);
        forestCopies.set(m, c);
        copy = c;
      }
      return copy;
    };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
  });

  // The windows and lamps: copies that glow at night (M_glass, the lanterns' and windows' panes, stays as it is).
  for (const [name, kind] of [
    [MATERIAL.window, "window"],
    [MATERIAL.shop, "shop"],
    [MATERIAL.lamp, "lamp"],
  ] as const) {
    const source = found.get(name);
    if (!source) continue;
    const lit = litMaterial(source, kind);
    // the cards behind the memorial's shop front step aside while the hall itself is drawn there (portal/MemorialShowcase.tsx)
    if (kind === "window") patchCardHide(lit, memorialCardHide.uCardHide, memorialCardHide.uCardK);
    own.push(lit);
    swapMaterial(root, name, lit);
  }

  const glassSource = found.get(MATERIAL.glass);
  let glass: ClearGlass | null = null;
  if (glassSource) {
    glass = clearGlassMaterial(MATERIAL.glass, VILLAGE_GLASS_DARK);
    own.push(glass.material);
    swapMaterial(root, MATERIAL.glass, glass.material);
  }

  // The plots' outlines glow.
  const glowSource = found.get(MATERIAL.glowPlot) as MeshBasicMaterial | undefined;
  if (glowSource) {
    const glow = glowSource.clone();
    glow.color.multiplyScalar(GLOW_BOOST);
    glow.fog = false;
    own.push(glow);
    swapMaterial(root, MATERIAL.glowPlot, glow);
  }

  // The water.
  let water: ShaderMaterial | null = null;
  let fountain: VillageNodes["fountain"] = null;
  const waterSource = found.get(MATERIAL.water) as MeshBasicMaterial | undefined;
  if (waterSource) {
    // The plaza fountain's water (before its material is swapped): cut to its pools, the rest drawn at run time.
    const centre = VILLAGE_LAYOUT.plaza.fountain.centre;
    const fountainMesh = options.fountain === "old" ? null : findFountainWater(meshesWith(root, MATERIAL.water), centre);
    const poolGeometry = fountainMesh ? fountainPoolGeometry(fountainMesh.geometry, fountainMesh.matrixWorld) : null;
    const ripple = makeRippleTexture();
    own.push(ripple);
    water = createWaterMaterial({
      map: waterSource.map,
      sky: skySource?.map ?? null,
      skyMapping,
      ripple,
      detail: tier === "high",
      side: waterSource.side,
    });
    own.push(water);
    for (const mesh of meshesWith(root, MATERIAL.water)) {
      if (!mesh.geometry.getAttribute("normal")) mesh.geometry.computeVertexNormals();
    }
    swapMaterial(root, MATERIAL.water, water);
    if (fountainMesh && poolGeometry) {
      const noise = makeFountainNoise();
      const pool = createWaterMaterial({
        map: waterSource.map,
        sky: skySource?.map ?? null,
        skyMapping,
        ripple,
        detail: tier === "high",
        side: waterSource.side,
        fountainPool: { noise },
      });
      (pool.uniforms.uFountain!.value as Vector4).set(centre.x, centre.z, WATER.fountainGlow.radius, 0);
      fountainMesh.geometry = poolGeometry;
      fountainMesh.material = pool;
      const runtime = createFountainWater({ tier, centre, sky: skySource?.map ?? null, skyMapping, noise });
      root.add(runtime.group);
      own.push(poolGeometry, pool, noise, ...runtime.own);
      fountain = { water: runtime, pool };
    } else if (poolGeometry) poolGeometry.dispose();
  }

  // The fountain's lights: where the water glows at night.
  if (water) {
    const f = VILLAGE_LAYOUT.plaza.fountain.centre;
    (water.uniforms.uFountain!.value as Vector4).set(f.x, f.z, WATER.fountainGlow.radius, 0);
  }

  // The stars, just inside the dome.
  let stars: Points | null = null;
  if (skySource) {
    stars = makeStars();
    own.push(stars.geometry, stars.material as PointsMaterial);
    root.add(stars);
  }

  freezeStatic(root);
  return { root, water, sky, skyMapping, hazed, graded, stars, fountain, glass, own };
}

/**
 * The village never moves (perf/interaction-latency): its ~550 nodes keep the matrices computed here once. Without this,
 * three recomposes every node's matrix and multiplies it into its world matrix on every frame (8 % of a frame's
 * JavaScript on a slow CPU). Only the day and night's visibility and materials change after this, never a transform.
 * The root is drawn at the scene's origin (VillageModel's primitive), so its world matrices are its own.
 */
export function freezeStatic(root: Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    o.matrixAutoUpdate = false;
    o.matrixWorldAutoUpdate = false;
  });
}

/** The stars: this many, between 8 and 90 degrees above the horizon, `STAR_RADIUS` m from the dome's centre (inside the dome). */
export const STAR_COUNT = 520;
/** The real sky (sky/StarSky.tsx) is drawn: the random stars step aside (they stay as the stand-in until its file is in). */
export const randomStars = { hidden: false };
export const STAR_RADIUS = 1300;

/** A seeded generator (mulberry32): the same sky every time. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A star's size on screen (px at the canvas's dpr). */
export const STAR_SIZE = 2.2;

/** The night sky's stars (points of mixed brightness, never in the fog, never lit). Invisible until the night fades them in. */
export function makeStars(count = STAR_COUNT): Points {
  const rand = rng(20261103);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sin8 = Math.sin((8 * Math.PI) / 180);
  for (let i = 0; i < count; i++) {
    // Uniform over the sky above 8 degrees: sin(elevation) is uniform between sin 8 and 1.
    const sinEl = sin8 + rand() * (1 - sin8);
    const cosEl = Math.sqrt(1 - sinEl * sinEl);
    const az = rand() * Math.PI * 2;
    pos[i * 3] = STAR_RADIUS * cosEl * Math.sin(az);
    pos[i * 3 + 1] = STAR_RADIUS * sinEl - 60; // the dome's centre is 60 m below the ground
    pos[i * 3 + 2] = -STAR_RADIUS * cosEl * Math.cos(az);
    const b = 0.35 + 0.65 * rand() ** 2;
    col[i * 3] = b * (0.85 + 0.15 * rand());
    col[i * 3 + 1] = b * 0.95;
    col[i * 3 + 2] = b;
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new Float32BufferAttribute(col, 3));
  const m = new PointsMaterial({
    size: STAR_SIZE,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const stars = new Points(g, m);
  // The size is in screen pixels: drawn at a lower render scale and stretched over the screen (renderScale.ts), a star
  // shrinks by the same share so it comes out the same size.
  stars.onBeforeRender = () => {
    m.size = STAR_SIZE * renderScale();
  };
  stars.name = "village_stars";
  stars.frustumCulled = false;
  stars.visible = false;
  stars.renderOrder = -1; // behind the transparent surfaces (water, falls), in front of the dome by depth
  return stars;
}

/** Both the village and the separate park scene use these uniforms for live plants. */
export function applyVegetationDayNight(s: DayNightState): void {
  liftUniform.value = s.lift;
  foliageTintUniform.value.set(s.foliageTint[0], s.foliageTint[1], s.foliageTint[2]);
  cherryTintUniform.value.set(s.cherryTint[0], s.cherryTint[1], s.cherryTint[2]);
  vegNightUniform.value = s.night;
  litUniform.value = s.lights;
}

/**
 * Per frame: the time of day's numbers into the model (plain number writes, no shader change): the shared light
 * uniforms (the light maps' blend, the dusk tint, the lift), the lamps' and windows' glow, the tints of the dome,
 * hills and falls, the water's tint, glint and the fountain's lights, the stars.
 */
export function applyDayNight(nodes: VillageNodes, s: DayNightState): void {
  applyVegetationDayNight(s);
  liftTintUniform.value.set(s.liftTint[0], s.liftTint[1], s.liftTint[2]);
  dayTintUniform.value.set(s.dayTint[0], s.dayTint[1], s.dayTint[2]);
  // No night map yet (it loads when night is near, final fix I2b): the day map alone, never a black blend.
  nightBlendUniform.value = nightMapUniform.value ? s.night : 0;
  nodes.sky?.color.setRGB(s.domeTint[0], s.domeTint[1], s.domeTint[2]);
  for (const m of nodes.hazed) m.color.setRGB(s.hazeTint[0], s.hazeTint[1], s.hazeTint[2]);
  for (const g of nodes.graded) {
    const n = s.night;
    g.material.color.setRGB(g.day[0] + (g.night[0] - g.day[0]) * n, g.day[1] + (g.night[1] - g.day[1]) * n, g.day[2] + (g.night[2] - g.day[2]) * n);
  }
  if (nodes.water) waterDayNight(nodes.water, s);
  if (nodes.fountain) {
    waterDayNight(nodes.fountain.pool, s);
    fountainDayNight(nodes.fountain.water, s);
  }
  const stars = nodes.stars;
  if (stars) {
    stars.visible = s.stars > 0.01 && !randomStars.hidden;
    (stars.material as PointsMaterial).opacity = s.stars;
  }
}

/** The time of day on a water material: its tint, the fountain's lights, the key light's glint. */
function waterDayNight(w: ShaderMaterial, s: DayNightState): void {
  (w.uniforms.uTint!.value as Vector3).set(s.waterTint[0], s.waterTint[1], s.waterTint[2]);
  (w.uniforms.uFountain!.value as Vector4).w = s.lights * FOUNTAIN_GLOW_STRENGTH;
  // The glint is the live key light's: the sun, or the moon at night.
  (w.uniforms.uSunDir!.value as Vector3).set(s.keyDir[0], s.keyDir[1], s.keyDir[2]);
  const level = Math.min(1, s.keyIntensity / 2.4);
  (w.uniforms.uSunColor!.value as Vector3).set(s.keyColor[0] * level, s.keyColor[1] * level, s.keyColor[2] * level);
}

/** Per frame: the water's clock and the dome's exposure (plain number writes). */
export function tickVillage(nodes: VillageNodes, seconds: number, exposure: number): void {
  if (nodes.water) nodes.water.uniforms.uTime!.value = seconds;
  if (nodes.fountain) {
    nodes.fountain.pool.uniforms.uTime!.value = seconds;
    nodes.fountain.pool.uniforms.uFTime!.value = tickFountain(nodes.fountain.water, seconds);
  }
  const inverse = nodes.sky?.userData.inverseTone as { uExposure: { value: number } } | undefined;
  if (inverse) inverse.uExposure.value = exposure;
}

/** Release what `prepareVillage` made (the shared model materials, geometry and textures stay with the loader's cache). */
export function disposeVillage(nodes: VillageNodes): void {
  for (const r of nodes.own) r.dispose();
  // The clone's InstancedMeshes own their instance buffers (InstancedMesh.copy makes new ones): the renderer frees
  // them on the mesh's "dispose" (Task 7 review I1). The geometry stays: it is the loader's.
  nodes.root.traverse((o) => {
    if ((o as InstancedMesh).isInstancedMesh) (o as InstancedMesh).dispose();
  });
}

/**
 * Free the GPU side of the LOADED model itself (the loader's cached scene): its geometry, materials, their maps and
 * light maps, and its instance buffers, each once. Only when the village is left for good and the loader's cache entry
 * is cleared (villageRelease.ts), after every clone is gone.
 */
export function disposeVillageSource(scene: Object3D): void {
  const done = new Set<{ dispose(): void }>();
  const free = (r: { dispose(): void } | null | undefined): void => {
    if (!r || done.has(r)) return;
    done.add(r);
    if ((r as Texture).isTexture) freeTexture(r as Texture);
    else r.dispose();
  };
  scene.traverse((o) => {
    if (!isMesh(o)) return;
    free(o.geometry);
    for (const m of materialsOf(o)) {
      // a lawn gives its own texture back first (lawn.ts: its map is a clone of the shared lawn), so `T_grass` is freed with the model
      unbindLawnMaterial(m);
      for (const key of COLOUR_MAPS) free((m as unknown as Record<string, Texture | null | undefined>)[key]);
      free((m as MeshBasicMaterial).lightMap);
      free(m);
    }
    if ((o as InstancedMesh).isInstancedMesh) free(o as InstancedMesh);
  });
}

/** The number of draw calls the model's meshes cost at most (an InstancedMesh counts once, whatever its count). */
export function drawCallBudget(root: Object3D): { meshes: number; instanced: number; instances: number } {
  let meshes = 0;
  let instanced = 0;
  let instances = 0;
  root.traverse((o) => {
    if (!isMesh(o) || !o.visible || o.name.startsWith(COLLIDER_PREFIX)) return;
    meshes += materialsOf(o).length;
    if ((o as InstancedMesh).isInstancedMesh) {
      instanced++;
      instances += (o as InstancedMesh).count;
    }
  });
  return { meshes, instanced, instances };
}
