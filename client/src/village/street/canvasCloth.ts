// Woven outdoor canvas (acrylic awning cloth) for the street's parasols and awnings (texture roadmap phase 2, row 8):
//  - the weave: fabric_upholstery's scan (a fine plain weave, about 1 mm threads) on the cloth's own metre UVs (`uv1`): relief,
//    roughness and a light heather of its albedo around its own mean (its smallest mip);
//  - the colour: the vertex colour (the stripes or gores; the hardware's paint), no texture check;
//  - the seams: flat-felled along each join (a raised 11 mm strip, a stitch row 4 mm each side of the join, 3.5 mm stitches), the
//    valance's 15 mm double hem stitched 11 mm up and the canopy's front edge stitched 6 mm in: drawn from `aFab`'s distances, their
//    relief from the height's own derivatives, fading to an even line where a stitch is under a pixel;
//  - the sun through the canvas: from below, the cloth glows with the light on its top (and its own colour), the seams and hem (two
//    layers) darker;
//  - at night the moon's blue light neutral (streetSurfaces.ts STREET_NIGHT), the lamps' warmth as it is, and (`glow`) the warm spill
//    of the lit windows and lamps around it on each side (the baked village's night map had it on the old canopies; ExteriorDress's
//    nightGlow gives the terrace's deck and the cafe's siding theirs: a live canopy over them read cold grey).
//
// `aFab` per vertex: x, y the distance along the cloth (m) to the panel's left and right seam (or side hem); z the distance up the
// cloth from its front edge (the fold over the valance; negative down the valance); w the valance's depth there (the hem's bottom
// edge is where z = -w). w < 0 marks the hardware (ribs, frame, poles): its paint is the vertex colour, a satin powder coat.

import { Color, DoubleSide, MeshStandardMaterial, ShaderChunk, Vector3, type Texture } from "three";
import { patchHouseLight } from "../houses/housesPrep";
import { pbrSetInfo } from "../pbr/pbrLibrary";
import { litUniform } from "../villageModelPrep";
import { STREET_BUMP_GLSL, STREET_FABRIC, STREET_NIGHT_PARS, bindStreetSet, streetNightShader } from "./streetSurfaces";

export { CLOTH_HARDWARE } from "./clothRecords";

/** The cloth's look (m, and shares). */
export const CANVAS_CLOTH = Object.freeze({
  /** Half the flat-felled seam's strip, each panel's side of the join. */
  seamHalf: 0.0055,
  /** The stitch rows: from the seam's centre line, up from the hem's bottom edge, in from the canopy's edge. */
  seamStitch: 0.004,
  hemFold: 0.015,
  hemStitch: 0.011,
  edgeStitch: 0.006,
  /** One stitch with its gap. */
  stitchPitch: 0.0035,
  /** How much of the albedo scan's own variation shows (a heather, not a pattern). */
  heather: 0.3,
  /** The weave's relief (1 = the scan's). */
  weave: 0.9,
  /**
   * Of the key light on the canvas's top, how much comes through to its underside (times its own colour). Acrylic awning canvas lets
   * through about 20-40 % of what its top reflects (code review 12-05 #5: at 1.2 the undersides read as bright as the sunlit tops;
   * judged on screen under the parasols at noon and at a 16:30 grazing sun, 0.3-0.45 read as cloth in the sun).
   */
  through: 0.4,
  /** The hardware's satin powder coat. */
  hardwareRoughness: 0.42,
});

const C = CANVAS_CLOTH;
const f = (v: number) => v.toFixed(5);

const VERTEX_PARS = /* glsl */ `attribute vec4 aFab;
varying vec4 vFab;
void main() {`;

const FRAGMENT_PARS = /* glsl */ `varying vec4 vFab;
uniform float uPcThrough;
uniform vec3 uPcGlowOver;
uniform vec3 uPcGlowUnder;
uniform float uPcLit;
${STREET_BUMP_GLSL}
${STREET_NIGHT_PARS}
float pcCloth;
float pcBand;
float pcHem;
float pcStitch;
// a stitch row at distance \`at\` across it (\`d\`), dashed along \`s\`; an even faint line once a stitch is under a pixel
float pcRow( float d, float at, float s ) {
	float px = fwidth( d ) + 1e-5;
	float row = 1.0 - smoothstep( 0.0006, 0.0006 + px, abs( d - at ) );
	float ph = fract( s / ${f(C.stitchPitch)} );
	float dash = smoothstep( 0.1, 0.25, ph ) * ( 1.0 - smoothstep( 0.7, 0.85, ph ) );
	float seen = 1.0 - smoothstep( 0.35, 0.8, fwidth( s ) / ${f(C.stitchPitch)} );
	return row * mix( 0.55, dash, seen );
}
void main() {`;

/** The cloth's seams, hem and heather (in place of three's map step). */
const CLOTH_MAP = /* glsl */ `pcCloth = step( 0.0, vFab.w );
{
	float sd = min( vFab.x, vFab.y );
	float px = fwidth( sd ) + 1e-5;
	pcBand = ( 1.0 - smoothstep( ${f(C.seamHalf)} - px * 0.5, ${f(C.seamHalf)} + px * 0.5, sd ) ) * pcCloth;
	float e = vFab.w + vFab.z;
	float pe = fwidth( vFab.z ) + 1e-5;
	pcHem = ( 1.0 - smoothstep( ${f(C.hemFold)} - pe * 0.5, ${f(C.hemFold)} + pe * 0.5, e ) ) * pcCloth;
	float st = pcRow( sd, ${f(C.seamStitch)}, vFab.z );
	st = max( st, pcRow( e, ${f(C.hemStitch)}, vFab.x ) );
	st = max( st, pcRow( vFab.z, ${f(C.edgeStitch)}, vFab.x ) );
	pcStitch = st * pcCloth;
}
#ifdef USE_MAP
{
	vec3 tex = texture2D( map, vMapUv ).rgb;
	vec3 mean = textureLod( map, vMapUv, 12.0 ).rgb;
	diffuseColor.rgb *= mix( vec3( 1.0 ), tex / max( mean, vec3( 1e-3 ) ), ${f(C.heather)} * pcCloth );
}
#endif
diffuseColor.rgb *= 1.0 + 0.07 * pcStitch - 0.025 * pcBand;`;

const CLOTH_ROUGHNESS = /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = mix( ${f(C.hardwareRoughness)}, roughnessFactor * ( 1.0 - 0.2 * pcStitch ), pcCloth );`;

const CLOTH_NORMAL = /* glsl */ `#include <normal_fragment_maps>
normal = streetBump( normal, ( 0.0005 * pcBand + 0.0003 * pcStitch + 0.0004 * pcHem ) * pcCloth, faceDirection );`;

/** The light through the canvas: the key light on the cloth's top side, seen from below (with the top side's live shadow). */
const THROUGH_BEGIN = /* glsl */ `vec3 pcThrough = vec3( 0.0 );
float pcTopLit = 1.0;
vec3 pcFront = normalize( vNormal );
if ( uSsOn.w > 0.0 && ! gl_FrontFacing && pcCloth > 0.5 ) {
	vec3 tn = normalize( vSsNormal );
	pcTopLit = ssLive( tn, max( dot( tn, uSsSunDir ), 0.0 ) );
}
float houseSunLit = 1.0;`;

/** The albedo before the night's fade (the glow lights the cloth's own colour, as the lamps do). */
const CLOTH_ALBEDO = /* glsl */ `#include <color_fragment>
vec3 pcAlbedo = diffuseColor.rgb;`;

/** The lit windows' and lamps' spill (ClothGlow), on the side facing them, once the village is lit. */
const CLOTH_GLOW = /* glsl */ `#include <emissivemap_fragment>
totalEmissiveRadiance += pcAlbedo * ( gl_FrontFacing ? uPcGlowOver : uPcGlowUnder ) * 2.0 * uPcLit;`;

/**
 * The scan's occlusion on the cloth only (code review 12-05 #4): the hardware's corners all carry uv1 (0, 0) (clothRecords.ts), so its
 * ambient light was scaled by one texel's arbitrary weave value.
 */
const AO_READ = "texture2D( aoMap, vAoMapUv ).r";
const CLOTH_AO = ShaderChunk.aomap_fragment.replace(AO_READ, `mix( 1.0, ${AO_READ}, pcCloth )`);

const THROUGH_END = /* glsl */ `reflectedLight.directDiffuse += ( gl_FrontFacing ? 0.0 : 1.0 ) * pcCloth * pcThrough * pcTopLit * diffuseColor.rgb * uPcThrough * ( 1.0 - 0.5 * pcBand ) * ( 1.0 - 0.45 * pcHem ) * RECIPROCAL_PI;
#include <lights_fragment_end>`;

/** The light through the canvas (CANVAS_CLOTH.through; a uniform so DEV can try it live: `window.__cvCloth`). */
const throughUniform: { value: number } = { value: C.through };

/**
 * A cloth's night spill (linear radiance per unit albedo, times the village's lamps, like ExteriorDress's nightGlow): `over` on its top
 * and the valance's street face (gl_FrontFacing), `under` on its underside (over a lit terrace or shop window).
 */
export interface ClothGlow {
  over: readonly [number, number, number];
  under: readonly [number, number, number];
}

/** Each cloth's glow uniforms by material key (shared by its copies; DEV tries them live). */
const glowUniforms = new Map<string, { over: { value: Vector3 }; under: { value: Vector3 } }>();

declare global {
  interface Window {
    /** DEV only: try the canvas cloth's light-through and a cloth's night glow live. */
    __cvCloth?: (o: { through?: number; key?: string; over?: [number, number, number]; under?: [number, number, number] }) => void;
  }
}

/**
 * A canvas cloth material: `map` the albedo's stand-in on channel 1 (cafe/parasolCloth's, or none: the street's own), `tint` and
 * `roughness` the surface's (roughness the cloth's mean: the scan's own variation around it). `key` names its program.
 */
export function canvasClothMaterial(o: {
  key: string;
  map?: Texture;
  tint?: readonly [number, number, number];
  roughness: number;
  glow?: ClothGlow;
}): MeshStandardMaterial {
  const map = o.map;
  const spec = { tint: o.tint ?? ([1, 1, 1] as const), roughness: o.roughness };
  const meanRough = pbrSetInfo(STREET_FABRIC).meanOrm?.[1] ?? 0.73;
  const m = new MeshStandardMaterial({
    ...(map ? { map } : {}),
    vertexColors: true,
    color: new Color().setRGB(spec.tint[0], spec.tint[1], spec.tint[2]),
    roughness: spec.roughness / meanRough,
    metalness: 0,
    side: DoubleSide,
  });
  m.name = `M_cloth_${o.key}`;
  const g = o.glow ?? { over: [0, 0, 0], under: [0, 0, 0] };
  let glow = glowUniforms.get(o.key);
  if (!glow) {
    glow = { over: { value: new Vector3() }, under: { value: new Vector3() } };
    glowUniforms.set(o.key, glow);
  }
  glow.over.value.set(g.over[0], g.over[1], g.over[2]);
  glow.under.value.set(g.under[0], g.under[1], g.under[2]);
  const uniforms = glow;
  if (import.meta.env.DEV && typeof window !== "undefined")
    window.__cvCloth = (t) => {
      if (t.through !== undefined) throughUniform.value = t.through;
      const u = t.key ? glowUniforms.get(t.key) : undefined;
      if (u && t.over) u.over.value.set(...t.over);
      if (u && t.under) u.under.value.set(...t.under);
    };
  bindStreetSet(m, STREET_FABRIC, { channel: 1, map: true, normal: C.weave });
  patchHouseLight(m, o.key);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, r) => {
    prev.call(m, shader, r);
    shader.uniforms.uPcThrough = throughUniform;
    shader.uniforms.uPcGlowOver = uniforms.over;
    shader.uniforms.uPcGlowUnder = uniforms.under;
    shader.uniforms.uPcLit = litUniform;
    shader.vertexShader = shader.vertexShader.replace("void main() {", VERTEX_PARS).replace("#include <begin_vertex>", "#include <begin_vertex>\nvFab = aFab;");
    shader.fragmentShader = streetNightShader(
      shader.fragmentShader
        .replace("void main() {", FRAGMENT_PARS)
        .replace("#include <map_fragment>", CLOTH_MAP)
        .replace("#include <color_fragment>", CLOTH_ALBEDO)
        .replace("#include <emissivemap_fragment>", CLOTH_GLOW)
        .replace("#include <roughnessmap_fragment>", CLOTH_ROUGHNESS)
        .replace("#include <normal_fragment_maps>", CLOTH_NORMAL)
        .replace("#include <aomap_fragment>", CLOTH_AO)
        .replace("float houseSunLit = 1.0;", THROUGH_BEGIN),
    )
      .replace("directLight.color *= houseSunLit;", "pcThrough += directLight.color * max( dot( pcFront, directLight.direction ), 0.0 );\n\t\tdirectLight.color *= houseSunLit;")
      .replace("#include <lights_fragment_end>", THROUGH_END);
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|canvas-cloth`;
  m.needsUpdate = true;
  return m;
}
