/**
 * Rebuilt timber at night (SurfaceSpec.nightWood; lead review 12-04: the 정자's 마루 a violet slab, the terrace reddish-purple with lilac
 * blotches, beside the baked village's dark-brown wood). The live sky light (NIGHT_LOOK.hemiSky #5C72B8) and moon (#A6BBFF) are blue-violet;
 * the baked village's night light map is warm-neutral on its wood (its old albedo had no blue, so it stayed dark brown). On these
 * materials, with the night's weight:
 *  - the moon's and the sky's light becomes its luminance x `tint`: a hair cool (0.88 : 1 : 1.15) at 0.75 of its strength, so the
 *    floor sits at the old baked wood's night brightness (sampled beside the stone walls and paths: 정자 마루 (25, 13, 1) against the
 *    baked (23, 7, 0); it was (7, 5, 32));
 *  - the albedo fades toward its grey by `desat` of the houses' night fade (HOUSE_LOOK.nightDesaturate), keeping the wood's brown;
 *  - the moon's sheen (direct and environment specular) x `sheen` (the lilac patches on a 0.72-0.85 roughness board).
 * The lamps' warm light (houses' lamp term) and the café's spill (nightGlow) are added after, untouched. By day the weight is 0: the
 * same picture.
 */
import { Vector3, type MeshStandardMaterial } from "three";
import { HOUSE_LOOK } from "../houses/housesPrep";

export const NIGHT_WOOD = Object.freeze({ tint: [0.66, 0.75, 0.86] as const, desat: 0.9, sheen: 0.2 });

const nightWoodTint = { value: new Vector3(...NIGHT_WOOD.tint) };
const nightWoodDesat: { value: number } = { value: NIGHT_WOOD.desat };
const nightWoodSheen: { value: number } = { value: NIGHT_WOOD.sheen };

/** The night's weight: the houses' fade (night x nightDesaturate) back to 0..1. */
const NIGHT_WOOD_PARS = /* glsl */ `uniform vec3 uWoodNightTint;
uniform float uWoodNightDesat;
uniform float uWoodNightSheen;
float woodNightW() { return clamp( uHouseNight * ${(1 / HOUSE_LOOK.nightDesaturate).toFixed(5)}, 0.0, 1.0 ); }
vec3 woodNightLight( vec3 c ) { return mix( c, dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) * uWoodNightTint, woodNightW() ); }
void main() {`;

/** The houses' night fade on the albedo (housesPrep HOUSE_NIGHT_COLOUR), as it reads in the patched shader. */
export const HOUSE_NIGHT_FADE = "diffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), uHouseNight );";
const DIRECT_LIGHT = "getDirectionalLightInfo( directionalLight, directLight );";

const LIGHTS_END = /* glsl */ `{
	float wnSheen = mix( 1.0, uWoodNightSheen, woodNightW() );
	reflectedLight.directSpecular *= wnSheen;
	irradiance = woodNightLight( irradiance );
	iblIrradiance = woodNightLight( iblIrradiance );
	radiance = woodNightLight( radiance ) * wnSheen;
}
#include <lights_fragment_end>`;

/** Patch a lit timber material (after `patchHouseLight`: wraps its compile hook). */
export function patchNightWood(m: MeshStandardMaterial): void {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, r) => {
    prev.call(m, shader, r);
    shader.uniforms.uWoodNightTint = nightWoodTint;
    shader.uniforms.uWoodNightDesat = nightWoodDesat;
    shader.uniforms.uWoodNightSheen = nightWoodSheen;
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", NIGHT_WOOD_PARS)
      .replace(HOUSE_NIGHT_FADE, HOUSE_NIGHT_FADE.replace("uHouseNight );", "uHouseNight * uWoodNightDesat );"))
      .replaceAll(DIRECT_LIGHT, `${DIRECT_LIGHT}\n\t\tdirectLight.color = woodNightLight( directLight.color );`)
      .replace("#include <lights_fragment_end>", LIGHTS_END);
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|night-wood`;
  m.needsUpdate = true;
}

/** DEV: try the night look live (`window.__cvNightWood`). */
export function setNightWood(o: { tint?: readonly [number, number, number]; desat?: number; sheen?: number }): void {
  if (o.tint) nightWoodTint.value.set(o.tint[0], o.tint[1], o.tint[2]);
  if (o.desat !== undefined) nightWoodDesat.value = o.desat;
  if (o.sheen !== undefined) nightWoodSheen.value = o.sheen;
}
