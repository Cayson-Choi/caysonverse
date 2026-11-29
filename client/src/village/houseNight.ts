import type { Material, Texture } from "three";
import { FLAME_GLSL, houseEmberY, houseFireLight, houseFireTime, houseHearthMax, houseHearthMin } from "./houseFire";
import { LEATHER_FRAG_PARS, LEATHER_VERT, LEATHER_VERT_PARS, houseRoundLitOf, houseSheenOf, roundLitFrag, sheenFrag } from "./houseLeather";

/**
 * A house at night (집 실내 G): the baked light of a house changes with the village's clock, like the memorial hall's (hallNight.ts).
 *
 *  - Every `LM_*` material blends the DAY light map (`house_N_lm.webp`) with the NIGHT light map (`house_N_lm_night.webp`, the same UV
 *    set) by the village's night weight;
 *  - the window panorama (`M_view`, houseModelPrep.ts) shows the top half of `house_N_view.webp` by day and the bottom half at night.
 *
 * The weight is one shared uniform object and the night map another, written once per frame / when its file is in, so every patched
 * material of the house follows without a per-material write. Until a night map is in the weight stays 0: a house is never dark for
 * want of a file. A house with no light bake (the blockout) never touches any of this.
 */

/** The weight of the night (0 day .. 1 night), shared by every patched material. */
export const houseNightUniform = { value: 0 };
/** The night light map (the day map's UV set), or null until it is loaded. */
export const houseNightMapUniform: { value: Texture | null } = { value: null };

const patched = new WeakSet<Material>();

/**
 * A floor whose bake came out too dim (QA 2026-11-28: house 4's upper floor, its ceiling lights barely in the night bake — a murky
 * green-brown room while every other floor is warm — and a grey half-light by day): its light map's texel is scaled per channel, by
 * day and by night (cross-faded with the night weight), measured against the neighbours' upper floors (house 3 / 5 floor 2: walls
 * ~ (134, 116, 92) by day, (103, 87, 62) at night). A texel is never pushed past white by it (a bright lamp spot stays as baked).
 */
export const HOUSE_FLOOR_LIGHT_GAIN: Readonly<Record<string, { day: readonly [number, number, number]; night: readonly [number, number, number] }>> = Object.freeze({
  "4_2": Object.freeze({ day: Object.freeze([1.9, 1.75, 1.5] as const), night: Object.freeze([5.8, 5.0, 4.0] as const) }),
});
/** The drawn floor's gain (day xyz, night xyz): 1 everywhere but a floor in HOUSE_FLOOR_LIGHT_GAIN. */
export const houseLightGainUniform = { value: [1, 1, 1, 1, 1, 1] as number[] };
let gainOwner = "";
/**
 * Set the drawn floor's light-map gain (HouseInterior). Returns the undo, which only acts while
 * this floor is still the one set (a floor left behind on the stairs unmounts after the next one has set its own).
 */
export function setHouseFloorLightGain(n: number, floor: number): () => void {
  const key = `${n}_${floor}`;
  const g = HOUSE_FLOOR_LIGHT_GAIN[key];
  gainOwner = key;
  houseLightGainUniform.value = g ? [...g.day, ...g.night] : [1, 1, 1, 1, 1, 1];
  return () => {
    if (gainOwner !== key) return;
    gainOwner = "";
    houseLightGainUniform.value = [1, 1, 1, 1, 1, 1];
  };
}

const PARS = /* glsl */ `uniform float uHouseNight;
uniform float uHouseGain[ 6 ];
uniform sampler2D uHouseNightMap;
uniform vec4 uHouseFire;
varying vec3 vHouseFireW;
void main() {`;
const TEXEL_FROM = "vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );";
// Both maps are always read (no branch around a texture fetch); the night map is a 1 x 1 black placeholder until its file is in and the
// weight is 0 then.
const TEXEL_TO = /* glsl */ `vec4 lightMapTexel = vec4( texture2D( lightMap, vLightMapUv ).rgb * ( 1.0 - uHouseNight ) + texture2D( uHouseNightMap, vLightMapUv ).rgb * uHouseNight, 1.0 );
	vec3 houseGain = mix( vec3( uHouseGain[ 0 ], uHouseGain[ 1 ], uHouseGain[ 2 ] ), vec3( uHouseGain[ 3 ], uHouseGain[ 4 ], uHouseGain[ 5 ] ), uHouseNight );
	lightMapTexel.rgb = min( lightMapTexel.rgb * houseGain, max( lightMapTexel.rgb, vec3( 1.0 ) ) );`;

/** Let a light-mapped material blend the night map in (idempotent). */
/**
 * Curtains (`LM_drape` / `E_H_drape`) read as thin cloth with the day behind them: by day the light map's texel is lifted a little
 * (daylight comes through the weave), at night not. A cheap stand-in for translucency in an unlit-under-light-map house.
 */
const DRAPE_TEXEL_TO = TEXEL_TO.replace("* uHouseNight, 1.0 );", "* uHouseNight, 1.0 ) * vec4( vec3( 1.0 + 0.3 * ( 1.0 - uHouseNight ) ), 1.0 );");

/**
 * The fireplace's flickering light on the room (houses-real pass 2026-11-21): a warm fake point light (houseFire.ts houseFireLight, w = 0
 * in a house without a fire) added to the light map's texel, so it is multiplied by the albedo like the baked light. The model has no
 * normals (unlit, light-mapped): distance only, a smooth ~2.6 m falloff.
 */
const FIRE_LIGHT = /* glsl */ `
	float houseFireD = length( vHouseFireW - uHouseFire.xyz );
	float houseFireK = uHouseFire.w * pow( max( 0.0, 1.0 - houseFireD / 2.6 ), 2.2 );
	lightMapTexel.rgb += vec3( 1.0, 0.5, 0.18 ) * houseFireK * 0.4;`;

const FIRE_WORLD = /* glsl */ `#include <project_vertex>
	vec4 houseFireP = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	houseFireP = instanceMatrix * houseFireP;
#endif
	vHouseFireW = ( modelMatrix * houseFireP ).xyz;`;

export function patchHouseLightmapMaterial(material: Material): void {
  if (patched.has(material)) return;
  patched.add(material);
  const drape = material.name === "LM_drape" || material.name === "E_H_drape";
  // polish 3: leather takes a view-dependent sheen on top of its baked light (houseLeather.ts; its geometry carries smooth normals)
  // polish 4: glazed ceramics too (a sharper, brighter lobe)
  const sheen = houseSheenOf(material.name);
  // polish 4: round small things (glaze, atlas props) read the light map blurred and shaped by their normal (houseLeather.ts ROUND_LIT)
  const round = houseRoundLitOf(material.name);
  const leather = sheen !== null || round !== null; // (needs the normal varying)
  const texelTo = round
    ? TEXEL_TO.replace("texture2D( lightMap, vLightMapUv )", `texture2D( lightMap, vLightMapUv, ${round.bias.toFixed(1)} )`).replace(
        "texture2D( uHouseNightMap, vLightMapUv )",
        `texture2D( uHouseNightMap, vLightMapUv, ${round.bias.toFixed(1)} )`,
      ) + roundLitFrag(round)
    : TEXEL_TO;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHouseNight = houseNightUniform;
    shader.uniforms.uHouseNightMap = houseNightMapUniform;
    shader.uniforms.uHouseGain = houseLightGainUniform;
    shader.uniforms.uHouseFire = houseFireLight;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vHouseFireW;" + (leather ? "\n" + LEATHER_VERT_PARS : ""))
      .replace("#include <project_vertex>", FIRE_WORLD + (leather ? LEATHER_VERT : ""));
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", (leather ? LEATHER_FRAG_PARS + "\n" : "") + PARS)
      .replace(TEXEL_FROM, (drape ? DRAPE_TEXEL_TO : texelTo) + FIRE_LIGHT);
    if (sheen) shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", sheenFrag(sheen.sheen));
  };
  material.customProgramCacheKey = () => (drape ? "house-lightmap-night-drape" : sheen ? `house-lightmap-night-${sheen.kind}` : round ? "house-lightmap-night-round" : "house-lightmap-night");
  material.needsUpdate = true;
}

/** Day brightness of the window panorama (1 at night). */
export const VIEW_DAY = 0.86;

const VIEW_PARS = /* glsl */ `uniform float uHouseNight;
void main() {`;
// The panorama image: day on its top half, night on its bottom half. The texture is not flipped (glTF), so v = 0 is the image's top row;
// the band's v runs 0 (its top) .. 1 (its bottom) after the map's transform (houseModelPrep.ts houseViewMapping): the day half is 0..0.5,
// the night half 0.5..1, cross-faded by the night weight (the v kept a texel off the halves' seam so the day never bleeds into the night).
// By day the view is dimmed a little (VIEW_DAY): an unlit sunny panorama beside the baked room read as a blown-out window.
const VIEW_MAP = /* glsl */ `#ifdef USE_MAP
	float houseViewV = clamp( vMapUv.y, 0.003, 0.997 ) * 0.5;
	vec4 sampledDiffuseColor = mix( texture2D( map, vec2( vMapUv.x, houseViewV ) ) * ${VIEW_DAY.toFixed(3)}, texture2D( map, vec2( vMapUv.x, houseViewV + 0.5 ) ), uHouseNight );
	diffuseColor *= vec4( sampledDiffuseColor.rgb, 1.0 );
#endif`;

/** Let the window-view material show the panorama by day and by night (idempotent). The material needs its `map` set by the caller. */
export function patchHouseViewMaterial(material: Material): void {
  if (patched.has(material)) return;
  patched.add(material);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHouseNight = houseNightUniform;
    shader.fragmentShader = shader.fragmentShader.replace("void main() {", VIEW_PARS).replace("#include <map_fragment>", VIEW_MAP);
  };
  material.customProgramCacheKey = () => "house-view-night";
  material.needsUpdate = true;
}

/** Day brightness of a lamp's bulb and shade (1 at night): by day a shade is lit paper, not a lantern. */
export const GLOW_DAY = 0.72;

const GLOW_PARS = /* glsl */ `uniform float uHouseNight;
uniform vec3 uHearthMin;
uniform vec3 uHearthMax;
uniform float uEmberY;
uniform float uHouseFireTime;
varying vec3 vHouseWorld;
void main() {`;
const GLOW_COLOR = /* glsl */ `#include <color_fragment>
	diffuseColor.rgb *= mix( ${GLOW_DAY.toFixed(3)}, 1.0, uHouseNight );${FLAME_GLSL}`;
/**
 * The round look of a shade / bulb piece (fix 2026-11-29: "8-sided, flat-coloured, cut paper"): the normal is the direction from the
 * piece's centre (houseLampGlow.ts `glowC`; a shade's is squashed toward the horizontal: a drum, not a ball). `houseGlowLit` is a soft
 * light from above the room, `houseGlowFace` 1 where the surface faces the eye and 0 at the silhouette. `vGlowR` 0 leaves a piece flat.
 */
const GLOW_ROUND_FRAG = /* glsl */ `
	vec3 houseGlowN = normalize( vGlowN );
	float houseGlowFace = abs( dot( houseGlowN, normalize( cameraPosition - vHouseWorld ) ) );
	float houseGlowLit = dot( houseGlowN, vec3( 0.33, 0.83, 0.45 ) );`;
/**
 * A lamp's bulb at night: a warm white that is over 1 (the PC post chain's bloom makes it glow; the phone just sees it bright).
 * By day it is the plain dimmed bulb. A round piece (a bell, a globe) is shaded round, day and night.
 */
const BULB_COLOR = /* glsl */ `#include <color_fragment>${GLOW_ROUND_FRAG}
	diffuseColor.rgb *= mix( ${GLOW_DAY.toFixed(3)}, 1.0, uHouseNight );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 1.5, 1.15, 0.7 ), uHouseNight );
	diffuseColor.rgb *= mix( 1.0, mix( ( 0.95 + 0.2 * houseGlowLit ) * ( 0.72 + 0.32 * houseGlowFace ), 0.8 + 0.22 * houseGlowFace, uHouseNight ), vGlowR );${FLAME_GLSL}`;
/**
 * A lamp shade at night (owner 2026-11-21: the house-5 floor lamp read as flat cream paint, not switched on): lit fabric — a warm
 * glow, brightest at the bottom rim where the bulb shines down through (vGlowT 0 at the rim .. 1 at the top, a vertex attribute
 * houseLampGlow.ts adds), a faint weave so it reads as cloth. Day and night it is shaded round (GLOW_ROUND_FRAG), a little lighter at
 * the rim by day.
 */
const SHADE_COLOR = /* glsl */ `#include <color_fragment>${GLOW_ROUND_FRAG}
	float shadeWeave = 1.0 + 0.035 * sin( ( vHouseWorld.x + vHouseWorld.z ) * 310.0 ) * sin( vHouseWorld.y * 290.0 );
	vec3 shadeDay = diffuseColor.rgb * ${GLOW_DAY.toFixed(3)} * mix( 1.0, ( 0.97 + 0.3 * houseGlowLit ) * ( 0.66 + 0.4 * houseGlowFace ) * mix( 1.06, 0.92, vGlowT ), vGlowR );
	vec3 shadeNight = diffuseColor.rgb * mix( vec3( 1.85, 1.45, 0.95 ), vec3( 0.98, 0.66, 0.34 ), smoothstep( 0.0, 0.85, vGlowT ) ) * shadeWeave * mix( 1.0, 0.82 + 0.2 * houseGlowFace, vGlowR );
	diffuseColor.rgb = mix( shadeDay, shadeNight, uHouseNight );${FLAME_GLSL}`;

/** Let a bulb / lamp-shade material glow at night and calm down by day (idempotent). */
export function patchHouseGlowMaterial(material: Material): void {
  if (patched.has(material)) return;
  patched.add(material);
  const legacy = import.meta.env.DEV && (globalThis as { __cvLampOld?: boolean }).__cvLampOld; // dev: the old flat lamp look (before shots)
  const shade = !legacy && material.name.endsWith("shade");
  const bulb = !legacy && !shade && material.name.endsWith("lamp");
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHouseNight = houseNightUniform;
    shader.uniforms.uHearthMin = houseHearthMin;
    shader.uniforms.uHearthMax = houseHearthMax;
    shader.uniforms.uEmberY = houseEmberY;
    shader.uniforms.uHouseFireTime = houseFireTime;
    // Locate the model's ember bed and old flame cards inside the exported hearth.
    const NL = "\n";
    const round = shade || bulb; // the round look (houseLampGlow.ts glowC)
    const vPars =
      "varying vec3 vHouseWorld;" +
      (shade ? NL + "attribute float glowT;" + NL + "varying float vGlowTv;" : "") +
      (round ? NL + "attribute vec4 glowC;" + NL + "varying vec3 vGlowN;" + NL + "varying float vGlowR;" : "");
    const vSet =
      "vHouseWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;" +
      (shade ? NL + "vGlowTv = glowT;" : "") +
      (round
        ? NL +
          `vec3 houseGlowD = transformed - glowC.xyz;${shade ? " houseGlowD.y *= 0.35;" : ""}` +
          NL +
          "vGlowN = mat3( modelMatrix ) * ( houseGlowD + vec3( 0.0, 1e-4, 0.0 ) );" +
          NL +
          "vGlowR = clamp( glowC.w - 1.0, 0.0, 1.0 );"
        : "");
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>" + NL + vPars)
      .replace("#include <project_vertex>", "#include <project_vertex>" + NL + vSet);
    const roundPars = round ? NL + "varying vec3 vGlowN;" + NL + "varying float vGlowR;" : "";
    const fPars = GLOW_PARS.replace(
      "varying vec3 vHouseWorld;",
      "varying vec3 vHouseWorld;" + (shade ? NL + "varying float vGlowTv;" + NL + "#define vGlowT vGlowTv" : "") + roundPars,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", fPars)
      .replace("#include <color_fragment>", shade ? SHADE_COLOR : bulb ? BULB_COLOR : GLOW_COLOR);
  };
  material.customProgramCacheKey = () => (shade ? "house-glow-shade" : bulb ? "house-glow-bulb" : "house-glow-night-fire");
  material.needsUpdate = true;
}

/** Back to day with no night map (a house was left). */
export function resetHouseNight(): void {
  houseNightUniform.value = 0;
  houseNightMapUniform.value = null;
}
