import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBAFormat, RepeatWrapping, SRGBColorSpace, UnsignedByteType, Vector3, type Material, type Texture, type WebGLRenderer } from "three";
import { getPbrKtx2Loader, pbrTierFor, pbrUrl, PBR_ANISOTROPY, type PbrTier } from "./pbr/pbrLibrary";
import { qualityNow } from "../game/qualityNow";
import { GRASS_VARIATION_PARS } from "./grassVariation";
import { loadTracker } from "../game/loadTracker";

/**
 * One lawn everywhere: the village's lawns, the fishing lake's and 케이슨랜드's (texture roadmap track 1, 2026-12-04).
 *
 * The old lawn was a recoloured leaf-litter scan (village.glb / lake.glb `T_grass`, 3 m a tile, no relief; 케이슨랜드 the same scan at
 * 5 m a tile): a smeared lime plate, flat under every light, its blotches repeating in a grid. Now:
 *  - the library's real lawn scan (`grass`, ambientCG Grass004: blades photographed from above, albedo + OpenGL normal), at its real
 *    size (`LAWN.tileM`), sampled by world position (no UV island, no seam between the village, the lake and the outer ground);
 *  - no visible tiling: the tile is laid in variants (an offset and a quarter turn each) that change in irregular bands drawn by a smooth
 *    noise, the contrast-aware blend of two variants only inside the bands' narrow edges (most pixels pay one tap), plus tints of
 *    lighter and lusher stands (90 m, 23 m), patches (7 m), clumps (3 m) and tufts (1.2 m, 0.45 m: faded out where a pixel spans one,
 *    so nothing shimmers far off), each centred on 1;
 *  - real relief: the blades' normals (less the scan's own mean tilt) tilt the surface normal; the village's own lighting lights them
 *    (the live sun's n.l, the night lamps' direction read from the night light map's slope), 케이슨랜드 through its standard material;
 *  - steep ground (the west hill) also takes side projections blended by the terrain's smooth normal, so a slope is never stretched
 *    and no facet or seam shows;
 *  - the same fairytale green as before: the scan's olive is graded to the old lawn's mean (`LAWN.gain`; on screen within 1-2 sRGB levels),
 *    so every neighbour calibrated against it (the falls' seam, the creek and lake banks, the outer ground, the night grade) still meets it.
 *
 * Until the maps are in (a few hundred ms into the village's load, always before the plaza's reveal) the shader reads the model's own
 * `T_grass` at its own 3 m tile with no relief (the material's fallback), so nothing is ever blank.
 */
export const LAWN = {
  set: "grass",
  /** Metres one tile of the scan covers: the library's measured size for Grass004 (pbrManifest `tileMeters`). */
  tileM: 1.4,
  /** Linear RGB gain from the scan's albedo (Grass004 after the library's desaturation) to the old lawn's mean green. */
  gain: [0.76, 1.12, 0.62] as readonly [number, number, number],
  /** How strongly the blades tilt the normal (1 = the scan's own). */
  relief: 1.0,
  /** The mown swaths' sheen: the brightness swing between a swath seen with the blades and against them (each way). */
  sheen: 0.18,
  /** The far grain: the scan this many times larger, laid on where a pixel spans more than ~2.5 cm (hills and lawns seen from afar). */
  farScale: 8,
  /** How much of the far grain's change around the scan's mean shows (1 = all of it). */
  far: 0.85,
  /** The broad stands' strength on a slope (from ~30 degrees; 1 on the flat, eased from ~14): a stand seen across a hill reads as a band. */
  slopeVary: 0.25,
  /** The village lawn's own tile in the fallback (T_grass: 3 m a uv unit, measured). */
  fallbackTileM: 3,
} as const;

/** A flat normal (1x1): the fallback's normal map, so a lawn's program is the same before and after the maps (no recompile). */
export const LAWN_FLAT_NORMAL: Texture = (() => {
  const t = new DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, RGBAFormat, UnsignedByteType);
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.name = "lawn_flat_normal";
  t.needsUpdate = true;
  return t;
})();

/** The lawn shader's shared uniforms (every lawn material binds the same objects: one write switches them all). */
export const lawnUniforms = {
  uLawnNormal: { value: LAWN_FLAT_NORMAL as Texture },
  uLawnGain: { value: new Vector3(1, 1, 1) },
  uLawnTile: { value: LAWN.fallbackTileM as number },
  uLawnRelief: { value: 0 },
  uLawnSheen: { value: 0 },
  uLawnFar: { value: 0 },
};

/** Bind the shared uniforms onto a shader (onBeforeCompile). */
export function bindLawnUniforms(uniforms: Record<string, { value: unknown }>): void {
  Object.assign(uniforms, lawnUniforms);
}

/**
 * The lawn's GLSL (before main). Needs `map` (the lawn albedo, sRGB-decoded) and GRASS_VARIATION_PARS' `gvNoise`. Defines:
 * `LAWN_NORMAL` reads the normal map; `LAWN_SLOPES` adds the vertical projection on steep ground; `LAWN_LIGHT` is the light tier's
 * (phones: no far grain, the broad tints from fewer noise taps and read once a pixel; see lawnDefines).
 * After `lawnSample( worldPos, geometricNormal )`: `lawnAlb` (linear albedo, graded) and `lawnTilt` (the blades' tilt of the normal in
 * world space, unscaled: add `lawnTilt * uLawnRelief` to the geometric normal and normalise).
 */
export const LAWN_PARS = /* glsl */ `
#ifdef USE_MAP
uniform sampler2D uLawnNormal;
uniform vec3 uLawnGain;
uniform float uLawnTile;
uniform float uLawnRelief;
uniform float uLawnSheen;
uniform float uLawnFar;
vec3 lawnAlb;
vec3 lawnTilt;
vec3 lawnN;
// the scan's mean colour, and its brightness at this pixel against that mean (lawnSample)
vec3 lawnMean;
float lawnGrain;
// the scan's mean tilt (its smallest mip): taken off every tap, so a variant's quarter turn never tilts a whole band of lawn (at a low
// sun the bands showed as wavy light and dark patches)
vec2 lawnTilt0;
// the light map's uv per metre of ground along x (column 0) and z (column 1)
mat2 lawnLmJ;
float lawnH1( float n ) { return fract( sin( n ) * 43758.5453 ); }
// a variant of the tile: an offset (xy) and a quarter turn (zw: cos, sin)
vec4 lawnVariant( float i ) {
  float q = floor( lawnH1( i * 37.719 + 0.13 ) * 4.0 );
  vec2 cs = q < 1.5 ? ( q < 0.5 ? vec2( 1.0, 0.0 ) : vec2( 0.0, 1.0 ) ) : ( q < 2.5 ? vec2( - 1.0, 0.0 ) : vec2( 0.0, - 1.0 ) );
  return vec4( lawnH1( i * 12.9898 + 0.71 ), lawnH1( i * 78.233 + 0.37 ), cs );
}
// one tap of a variant: the albedo, and the normal's tilt in uv space (the picture's +y is up the image, -v) with its up component in z
void lawnTap( vec4 v, vec2 uv, vec2 gx, vec2 gy, out vec3 a, out vec3 n ) {
  mat2 r = mat2( v.z, v.w, - v.w, v.z );
  vec2 u = r * uv + v.xy;
  vec2 rx = r * gx;
  vec2 ry = r * gy;
  a = textureGrad( map, u, rx, ry ).rgb;
#ifdef LAWN_NORMAL
  vec3 t = textureGrad( uLawnNormal, u, rx, ry ).xyz * 2.0 - 1.0;
  n = vec3( vec2( t.x - lawnTilt0.x, lawnTilt0.y - t.y ) * r, t.z );
#else
  n = vec3( 0.0, 0.0, 1.0 );
#endif
}
// one projection (uv in tiles, its screen gradients): the variant bands; two taps only on a band's edge
void lawnPlane( vec2 uv, vec2 gx, vec2 gy, out vec3 a, out vec3 n ) {
  float k = gvNoise( uv * 0.31 + 1.7 ) * 5.0 + gvNoise( uv * 1.13 + 4.1 ) * 2.0;
  float ia = floor( k );
  float f = fract( k );
  if ( f < 0.27 || f > 0.73 ) {
    lawnTap( lawnVariant( f < 0.5 ? ia : ia + 1.0 ), uv, gx, gy, a, n );
  } else {
    vec3 a2;
    vec3 n2;
    lawnTap( lawnVariant( ia ), uv, gx, gy, a, n );
    lawnTap( lawnVariant( ia + 1.0 ), uv, gx, gy, a2, n2 );
    // the brighter blades win the edge (no ghosted double image)
    float w = smoothstep( 0.4, 0.6, f + clamp( 0.6 * dot( a2 - a, vec3( 1.0 ) ), - 0.12, 0.12 ) );
    a = mix( a, a2, w );
    n = mix( n, n2, w );
  }
}
// one projection's albedo only (the far grain: no normal taps)
void lawnPlaneA( vec2 uv, vec2 gx, vec2 gy, out vec3 a ) {
  float k = gvNoise( uv * 0.31 + 1.7 ) * 5.0 + gvNoise( uv * 1.13 + 4.1 ) * 2.0;
  float ia = floor( k );
  float f = fract( k );
  if ( f < 0.27 || f > 0.73 ) {
    vec4 v = lawnVariant( f < 0.5 ? ia : ia + 1.0 );
    mat2 r = mat2( v.z, v.w, - v.w, v.z );
    a = textureGrad( map, r * uv + v.xy, r * gx, r * gy ).rgb;
  } else {
    vec4 v0 = lawnVariant( ia );
    vec4 v1 = lawnVariant( ia + 1.0 );
    mat2 r0 = mat2( v0.z, v0.w, - v0.w, v0.z );
    mat2 r1 = mat2( v1.z, v1.w, - v1.w, v1.z );
    vec3 a0 = textureGrad( map, r0 * uv + v0.xy, r0 * gx, r0 * gy ).rgb;
    vec3 a1 = textureGrad( map, r1 * uv + v1.xy, r1 * gx, r1 * gy ).rgb;
    a = mix( a0, a1, smoothstep( 0.4, 0.6, f + clamp( 0.6 * dot( a1 - a0, vec3( 1.0 ) ), - 0.12, 0.12 ) ) );
  }
}
// The lawn's colour variation at a projection's coordinate q (metres along the ground; fp a pixel's footprint there, metres): broad stands
// (90 m and 23 m), lighter ones a touch warmer; lusher patches of ~7 m, deeper and bluer green; ~14 m drifts between a sunnier yellow-green
// and a cooler blue-green; clumps of ~3 m; tufts (~1.2 m and ~0.45 m, on a turned grid: the light and dark stands a real lawn shows from a
// few metres), each faded out where a pixel spans a good part of one, so nothing shimmers far off. Each centred on 1 (the mean stays the
// graded green). A slope reads it on its side projections (lawnSample), so no stand is stretched into a streak down a hill, with the broad
// stands (m, p, h) weakened by k there (LAWN.slopeVary): seen across a hill a stand reads as a band.
vec3 lawnVary( vec2 q, float fp, float k ) {
#ifdef LAWN_LIGHT
  // the light tier: the stands from one octave (its spread matched to the two's), no warm / cool drift
  float m = ( gvNoise( q * 0.011 ) - 0.5 ) * 0.75 * k;
  float h = 0.0;
#else
  float m = ( gvNoise( q * 0.011 ) * 0.6 + gvNoise( q * 0.043 + 9.0 ) * 0.4 - 0.5 ) * k;
  float h = ( gvNoise( q * 0.07 + 1.9 ) - 0.5 ) * k;
#endif
  float p = ( gvNoise( q * 0.14 + 5.1 ) - 0.5 ) * k;
  float c = gvNoise( q * 0.31 + 2.3 ) - 0.5;
  // the tufts only where a pixel is small enough to show them (both faded out by 0.35 m: the far lawn skips their taps)
  float t = 0.0;
  if ( fp < 0.35 ) {
    vec2 tq = mat2( 0.8, 0.6, - 0.6, 0.8 ) * q;
    t = ( gvNoise( tq * 0.83 + 7.3 ) - 0.5 ) * 0.4 * ( 1.0 - smoothstep( 0.12, 0.35, fp ) );
    if ( fp < 0.14 ) t += ( gvNoise( tq * 2.2 + 3.9 ) - 0.5 ) * 0.6 * ( 1.0 - smoothstep( 0.05, 0.14, fp ) );
  }
  return ( 1.0 + m * vec3( 0.75, 0.62, 0.7 ) ) * ( 1.0 + p * vec3( 0.8, 0.6, 0.3 ) ) * ( 1.0 + h * vec3( 0.36, 0.1, - 0.4 ) ) * ( 1.0 + 0.3 * c ) * ( 1.0 + t * vec3( 0.42, 0.34, 0.2 ) );
}
// One projection of the lawn (q: metres along it, gx / gy: its screen gradients, off: its tile offset): the scan's albedo and tilt, the
// far grain where the scan's own blades are gone into its small mips (a pixel spans more than ~2.5 cm: a hill or a lawn seen from tens of
// metres keeps a grass texture instead of a smooth plate) — the same scan LAWN.farScale times larger, as a change around its mean
// colour — and the variation (k: its broad stands' strength). g: the scan's brightness against its mean (the west hill's earth takes its
// grain from it).
void lawnSurface( vec2 q, vec2 gx, vec2 gy, float off, float k, out vec3 a, out vec3 n, out float g ) {
  float s = 1.0 / uLawnTile;
  lawnPlane( q * s + off, gx * s, gy * s, a, n );
  float fp = max( length( gx ), length( gy ) );
#ifndef LAWN_LIGHT
  float wf = smoothstep( 0.025, 0.06, fp ) * uLawnFar;
  if ( wf > 0.001 ) {
    const float fs = ${(1 / LAWN.farScale).toFixed(4)};
    vec3 af;
    lawnPlaneA( q * ( s * fs ) + off + 0.23, gx * ( s * fs ), gy * ( s * fs ), af );
    a *= mix( vec3( 1.0 ), af / max( lawnMean, vec3( 0.02 ) ), wf );
  }
#endif
  const vec3 luma = vec3( 0.2126, 0.7152, 0.0722 );
  g = dot( a, luma ) / max( dot( lawnMean, luma ), 0.02 );
#ifndef LAWN_LIGHT
  a *= lawnVary( q, fp, k );
#endif
}
void lawnSample( vec3 w, vec3 ng ) {
  vec3 dwx = dFdx( w );
  vec3 dwy = dFdy( w );
#ifdef LAWN_NORMAL
  lawnTilt0 = textureLod( uLawnNormal, vec2( 0.5 ), 16.0 ).xy * 2.0 - 1.0;
#endif
  // the scan's mean colour (its smallest mip): the far grain is laid on as a change around it
  lawnMean = textureLod( map, vec2( 0.5 ), 16.0 ).rgb;
  vec3 a;
  vec3 n;
  float g;
  float kt = 1.0;
#ifdef LAWN_SLOPES
  // steep ground (from ~30 degrees) also takes the side projections: across x-facing faces (z, -y) and z-facing ones (x, -y), blended
  // over a band so no line shows where the face turns. Weights from the mesh's smooth normal (groundNormals.ts): never a facet's edge.
  float top = smoothstep( 0.62, 0.86, abs( ng.y ) );
  // the broad stands weaken from ~14 degrees to the slope's strength at ~30 (where the side projections start): a stand seen across a
  // hill's foot reads as a band
  const float svk = ${LAWN.slopeVary.toFixed(2)};
  kt = mix( svk, 1.0, smoothstep( 0.86, 0.97, abs( ng.y ) ) );
#endif
  lawnSurface( w.xz, dwx.xz, dwy.xz, 0.0, kt, a, n, g );
  // u along +x, v along +z
  vec3 tilt = vec3( n.x, 0.0, n.y );
  float fp = max( length( dwx.xz ), length( dwy.xz ) );
#ifdef LAWN_SLOPES
  if ( top < 0.999 ) {
    float ax = abs( ng.x );
    float az = abs( ng.z );
    float wx = smoothstep( - 0.2, 0.2, ( ax - az ) / max( ax + az, 1e-4 ) );
    vec3 sa = vec3( 0.0 );
    vec3 st = vec3( 0.0 );
    float sg = 0.0;
    vec3 a2;
    vec3 n2;
    float g2;
    if ( wx > 0.001 ) {
      lawnSurface( vec2( w.z, - w.y ), vec2( dwx.z, - dwx.y ), vec2( dwy.z, - dwy.y ), 0.37, svk, a2, n2, g2 );
      // u along +z, v down the face (-y)
      sa += a2 * wx;
      st += vec3( 0.0, - n2.y, n2.x ) * wx;
      sg += g2 * wx;
    }
    if ( wx < 0.999 ) {
      lawnSurface( vec2( w.x, - w.y ), vec2( dwx.x, - dwx.y ), vec2( dwy.x, - dwy.y ), 0.61, svk, a2, n2, g2 );
      // u along +x, v down the face (-y)
      sa += a2 * ( 1.0 - wx );
      st += vec3( n2.x, - n2.y, 0.0 ) * ( 1.0 - wx );
      sg += g2 * ( 1.0 - wx );
    }
    a = mix( sa, a, top );
    tilt = mix( st, tilt, top );
    g = mix( sg, g, top );
  }
#endif
#ifdef LAWN_LIGHT
  // the light tier reads the variation once, on the ground's own plane (a slope's side projections share it: up to three a pixel cost a
  // phone's GPU most of the lawn's time on the west hill; the broad stands are weakened there anyway, the tufts are small)
  a *= lawnVary( w.xz, fp, kt );
#endif
  lawnGrain = g;
  lawnAlb = a * uLawnGain;
#ifndef LAWN_NO_SHEEN
  // mown swaths (1.6 m) in two directions meeting along soft, wandering borders: blades laid away from the eye look lighter, toward it
  // darker, so the stripes swap as the camera turns (a real lawn's sheen); none seen square across. Soft-edged, only on near-flat ground
  // (gone past ~18 degrees: no stripes up a hill), faded toward a top-down view and where a pixel spans a good part of a swath (no
  // shimmer far off). 케이슨랜드 has its own mower passes.
  {
    // the eye's direction along the ground (shorter toward a top-down view: the sheen goes with it), fainter again from high up (a lawn
    // seen from above must not read as a sports pitch), and mown in some stretches more than others (~70 m patches: never one uniform grid)
    vec3 ve = normalize( cameraPosition - w );
    vec2 vh = ve.xz;
    float sk = smoothstep( 0.95, 0.99, abs( ng.y ) ) * ( 1.0 - smoothstep( 0.3, 0.7, fp ) ) * ( 1.0 - 0.7 * smoothstep( 0.3, 0.8, ve.y ) );
    // (only where it shows: the far lawn, the slopes and the old texture skip its noise taps)
    if ( sk * uLawnSheen > 0.0 ) {
      sk *= 0.3 + 0.7 * smoothstep( 0.3, 0.7, gvNoise( w.xz * 0.014 + 4.4 ) );
      const vec2 d1 = vec2( 0.9659, 0.2588 );
      const vec2 d2 = vec2( 0.4226, 0.9063 );
      float k = smoothstep( 0.42, 0.58, gvNoise( w.xz * 0.017 + 6.2 ) );
#ifdef LAWN_LIGHT
      // (the light tier: one wander for both directions' borders)
      float wob = 1.2 * gvNoise( w.xz * 0.06 );
      float s1 = smoothstep( - 0.5, 0.5, sin( dot( w.xz, vec2( - d1.y, d1.x ) ) * 1.96 + wob ) ) * 2.0 - 1.0;
      float s2 = smoothstep( - 0.5, 0.5, sin( dot( w.xz, vec2( - d2.y, d2.x ) ) * 1.96 + 2.0 - wob ) ) * 2.0 - 1.0;
#else
      float s1 = smoothstep( - 0.5, 0.5, sin( dot( w.xz, vec2( - d1.y, d1.x ) ) * 1.96 + 1.2 * gvNoise( w.xz * 0.06 ) ) ) * 2.0 - 1.0;
      float s2 = smoothstep( - 0.5, 0.5, sin( dot( w.xz, vec2( - d2.y, d2.x ) ) * 1.96 + 1.2 * gvNoise( w.xz * 0.06 + 3.0 ) ) ) * 2.0 - 1.0;
#endif
      float sh = mix( s1 * dot( vh, d1 ), s2 * dot( vh, d2 ), k );
      lawnAlb *= 1.0 + uLawnSheen * sh * sk * vec3( 1.0, 0.92, 0.7 );
    }
  }
#endif
  lawnTilt = tilt;
}
// the light map's uv change per metre of ground (from the screen derivatives; exact on a flat triangle): for lawnNightRelief
void lawnLightmapFrame( vec2 lmUv, vec3 w ) {
  vec2 ux = dFdx( lmUv );
  vec2 uy = dFdy( lmUv );
  vec2 wx = dFdx( w.xz );
  vec2 wy = dFdy( w.xz );
  float det = wx.x * wy.y - wx.y * wy.x;
  lawnLmJ = abs( det ) > 1e-12 ? mat2( ( ux * wy.y - uy * wx.y ) / det, ( uy * wx.x - ux * wy.x ) / det ) : mat2( 0.0 );
}
// The night's relief on the blades (× the night light): the light's direction read off the night map's own slope (brighter toward a lamp;
// a lamp about 3.2 m up, its pool's falloff giving the distance), the blades' n.l against the flat ground's. Where the night map is flat
// (away from the lamps) the light is the moon's (moon: the live shadows' direction at night), so the whole lawn keeps its blades.
float lawnNightRelief( sampler2D m, vec2 uv, vec3 l0, vec3 ng, vec3 nl, vec3 moon ) {
  const vec3 luma = vec3( 0.2126, 0.7152, 0.0722 );
  const float h = 0.5;
  const float lampH = 3.2;
  float c = max( dot( l0, luma ), 0.004 );
  float gx = dot( texture2D( m, uv + lawnLmJ[ 0 ] * h ).rgb, luma ) - c;
  float gz = dot( texture2D( m, uv + lawnLmJ[ 1 ] * h ).rgb, luma ) - c;
  vec2 g = vec2( gx, gz ) / ( h * c );
  float rel = length( g );
  // a point light's pool: |grad I| / I = 3 r / (r^2 + H^2), solved for the distance r (the near root; the far side of the peak: r = H)
  float r = 2.0 * rel * lampH * lampH / ( 3.0 + sqrt( max( 9.0 - 4.0 * rel * rel * lampH * lampH, 0.0 ) ) );
  vec3 lamp = normalize( vec3( g.x, 0.0, g.y ) * ( r / max( rel, 1e-4 ) ) + vec3( 0.0, lampH, 0.0 ) );
  vec3 L = normalize( mix( normalize( vec3( moon.x, max( moon.y, 0.35 ), moon.z ) ), lamp, smoothstep( 0.03, 0.2, rel ) ) );
  float ratio = max( dot( nl, L ), 0.0 ) / max( dot( ng, L ), 0.2 );
  return clamp( ratio, 0.45, 1.6 );
}
#endif
`;

/** The full lawn (relief and the slopes' projection): the defines a lawn shader's fragment starts with on the rich tier. */
export const LAWN_DEFINES = "#define LAWN_NORMAL\n#define LAWN_SLOPES\n";
/**
 * The light tier's (phones, review 2026-12-04): no relief (no normal map, no tilt taps: a phone's small screen shows none of it), no far
 * grain, the broad tints from fewer noise taps and read once a pixel (not once a projection), the mown stripes' borders on one wander; the
 * slopes keep their side projections (no stretched grass down the west hill). Measured on the phone's view (lawnexp.mjs, the lawns alone
 * at 3x the buffer): the full lawn cost 2.5-4x the old lawn a frame, this one 1.2-2x.
 */
export const LAWN_LIGHT_DEFINES = "#define LAWN_LIGHT\n#define LAWN_SLOPES\n";

let light = false;
/**
 * Which lawn the village's lawns compile (read at compile time by their onBeforeCompile and program key): the light tier's on the phone's
 * quality. Set by prepareVillage and ensureLawn before the lawns are drawn; a change recompiles every bound lawn (a quality switch).
 */
export function setLawnLight(on: boolean): void {
  if (light === on) return;
  light = on;
  for (const m of bound.keys()) m.needsUpdate = true;
}
export const lawnIsLight = (): boolean => light;
/** The defines a village / lake lawn's fragment starts with (slopes: its shader picks the side projections). */
export const lawnDefines = (): string => (light ? LAWN_LIGHT_DEFINES : LAWN_DEFINES);
/** What a lawn's program key adds (its compiled variant). */
export const lawnKey = (): string => (light ? "-light" : "");

/** GRASS_VARIATION_PARS (the noise) and the lawn's own GLSL, for a shader's pars (before main). */
export const LAWN_ALL_PARS = `${GRASS_VARIATION_PARS}${LAWN_PARS}`;

// ───────────────────────── maps ─────────────────────────

export interface LawnMaps {
  albedo: Texture;
  /** The blades' normals: the 2K tier's only (null on the light tier: no relief, no 1.3 MB download, the shader reads the flat 1x1). */
  normal: Texture | null;
  /** The tier they were loaded for (freed when another tier's maps take over). */
  tier?: PbrTier;
}

/** Whether a tier's lawn has the blades' relief (the normal map): the PC's rich tier. A phone's small screen shows none of it. */
export const lawnHasRelief = (tier: PbrTier): boolean => tier === "2k";

const files = new Map<string, Promise<Texture>>();
/** The lawn's own maps (shared by every lawn: the model's texture filtering and size caps leave them as loaded). */
const lawnTextures = new WeakSet<Texture>();
export const isLawnMap = (t: Texture): boolean => lawnTextures.has(t);
function loadMap(gl: WebGLRenderer, tier: PbrTier, kind: "albedo" | "normal"): Promise<Texture> {
  const url = pbrUrl(LAWN.set, tier, kind);
  let p = files.get(url);
  if (!p) {
    p = getPbrKtx2Loader(gl)
      .loadAsync(url)
      .then((t) => {
        t.colorSpace = kind === "albedo" ? SRGBColorSpace : NoColorSpace;
        t.wrapS = t.wrapT = RepeatWrapping;
        t.magFilter = LinearFilter;
        t.minFilter = LinearMipmapLinearFilter;
        t.anisotropy = Math.min(PBR_ANISOTROPY[tier], gl.capabilities.getMaxAnisotropy());
        t.name = `lawn_${kind}`;
        t.userData.lawnUrl = url;
        t.needsUpdate = true;
        lawnTextures.add(t);
        return t;
      });
    p.catch(() => files.delete(url));
    files.set(url, p);
  }
  return p;
}

type Tracked<T> = Promise<T> & { status?: "pending" | "fulfilled"; value?: T };
const tiers = new Map<PbrTier, Tracked<LawnMaps | null>>();
/**
 * The lawn's maps for a tier (rich: the 2K albedo and the 1K normal; light: the 1K albedo alone). Null when they could not be loaded. The
 * promise carries React's `status` / `value` once settled, so `use()` on maps already in (the village loaded them) never suspends. A
 * failed load is kept too (settled to null: the lawns keep their own texture, 케이슨랜드 its plain green): a render asks again and again,
 * and a new load each time would suspend the park on every render (review 2026-12-04). It is tried again outside a render:
 * `retryFailedLawnMaps` (the village's ensureLawn, the park's mount).
 */
export function loadLawnMaps(gl: WebGLRenderer, tier: PbrTier): Promise<LawnMaps | null> {
  let p = tiers.get(tier);
  if (!p) {
    const made: Tracked<LawnMaps | null> = Promise.all([loadMap(gl, tier, "albedo"), lawnHasRelief(tier) ? loadMap(gl, tier, "normal") : null])
      .then(([albedo, normal]): LawnMaps => ({ albedo, normal, tier }))
      .catch((e: unknown) => {
        console.warn("[lawn] maps failed, the old lawn stays", e);
        return null;
      });
    made.status = "pending";
    void made.then((v) => {
      made.status = "fulfilled";
      made.value = v;
    });
    p = made;
    tiers.set(tier, p);
  }
  return p;
}

/** Forget a tier's failed load (settled to null) so the next ask fetches again: never during a render. */
export function retryFailedLawnMaps(tier: PbrTier): void {
  const p = tiers.get(tier);
  if (p && p.status === "fulfilled" && p.value === null) tiers.delete(tier);
}

/** The lawn shader's uniforms with the maps in, for a material of its own (케이슨랜드's lawn: it does not wait on the village's switch). */
export function lawnUniformsWith(maps: LawnMaps): typeof lawnUniforms {
  return {
    uLawnNormal: { value: maps.normal ?? LAWN_FLAT_NORMAL },
    uLawnGain: { value: new Vector3(...LAWN.gain) },
    uLawnTile: { value: LAWN.tileM },
    uLawnRelief: { value: maps.normal ? LAWN.relief : 0 },
    uLawnSheen: { value: LAWN.sheen },
    uLawnFar: { value: LAWN.far },
  };
}

// ───────────────────────── the lawn materials ─────────────────────────

interface Bound {
  /** The material's own map before the lawn (the fallback's albedo), and its uv's metres a unit (for the census's density). */
  fallback: Texture | null;
  uvMetres: number;
  /** Whether its shader reads the blades' normals (the outer ground's does not: it is unlit). */
  relief: boolean;
}
const bound = new Map<Material, Bound>();
let active: LawnMaps | null = null;

/**
 * `lawnNormalMap`: the normal map a lawn's shader reads (through `uLawnNormal`), kept on the material too so the shader gate uploads it ahead
 * (programGate texturesOf) and the census can see it (`userData.normalMap`). Not `normalMap`: three's basic material has no normal map
 * uniforms, and setting the slot would break its uniform refresh.
 */
type LawnSlots = Material & { map?: Texture | null; lawnNormalMap?: Texture | null };

/**
 * Every lawn wears the loaded maps themselves (review 2026-12-04: a clone per material bumped the shared picture's version, so each dress
 * uploaded the 2K albedo again, and the model's filtering then raised a clone's anisotropy: a second GPU copy). The shader samples by world
 * position, so the map's own repeat means nothing to it; the census's density (the scan's real size on the mesh's uv) rides in
 * `userData.mapRepeat`.
 */
function dress(m: LawnSlots, b: Bound): void {
  if (active) {
    m.map = active.albedo;
    m.lawnNormalMap = active.normal && b.relief ? active.normal : LAWN_FLAT_NORMAL;
    m.userData.mapRepeat = b.uvMetres / LAWN.tileM;
  } else {
    m.map = b.fallback;
    m.lawnNormalMap = LAWN_FLAT_NORMAL;
    delete m.userData.mapRepeat;
  }
  m.userData.normalMap = m.lawnNormalMap && m.lawnNormalMap !== LAWN_FLAT_NORMAL ? `${m.lawnNormalMap.name}:${(m.lawnNormalMap.image as { width?: number } | null)?.width ?? 0}` : null;
  m.needsUpdate = true;
}

/**
 * A lawn material from now on: its `map` becomes the lawn albedo once it is in (and goes back to `fallback` if the maps are let go).
 * `uvMetres`: the metres one unit of the mesh's uv covers (for the census's density only; the shader samples by world position).
 * `relief`: its shader reads the blades' normals (false: it keeps the flat normal, and the census sees none).
 */
export function bindLawnMaterial(m: Material, uvMetres: number, fallback: Texture | null = (m as LawnSlots).map ?? null, relief = true): void {
  if (bound.has(m)) return;
  const b = { fallback, uvMetres, relief };
  bound.set(m, b);
  dress(m as LawnSlots, b);
  // a material let go of (its model's source freed: villageRelease.ts; the outer ground unmounted) is forgotten (its maps are the lawn's,
  // shared; the fallback is the model's own texture: its owner frees it)
  const gone = () => {
    m.removeEventListener("dispose", gone);
    if (bound.get(m) === b) bound.delete(m);
  };
  m.addEventListener("dispose", gone);
}

/** A lawn material's own texture (the model's `T_grass`: what it shows until the maps are in), or its map if it is not a lawn. */
export function lawnFallbackOf(m: Material): Texture | null {
  return bound.get(m)?.fallback ?? (m as LawnSlots).map ?? null;
}

/** Give a lawn material its own map back and forget it. */
export function unbindLawnMaterial(m: Material): void {
  const b = bound.get(m);
  if (!b) return;
  bound.delete(m);
  const mm = m as LawnSlots;
  mm.map = b.fallback;
  mm.lawnNormalMap = null;
  delete mm.userData.normalMap;
  delete mm.userData.mapRepeat;
  mm.needsUpdate = true;
}

/** Switch every lawn to the maps (or, with null, back to the fallback). Another tier's maps taking over free the old tier's. */
function activate(maps: LawnMaps | null): void {
  const was = active;
  active = maps;
  lawnUniforms.uLawnNormal.value = maps?.normal ?? LAWN_FLAT_NORMAL;
  lawnUniforms.uLawnGain.value.set(...(maps ? LAWN.gain : ([1, 1, 1] as const)));
  lawnUniforms.uLawnTile.value = maps ? LAWN.tileM : LAWN.fallbackTileM;
  lawnUniforms.uLawnRelief.value = maps?.normal ? LAWN.relief : 0;
  lawnUniforms.uLawnSheen.value = maps ? LAWN.sheen : 0;
  lawnUniforms.uLawnFar.value = maps ? LAWN.far : 0;
  for (const [m, b] of bound) dress(m as LawnSlots, b);
  if (maps) retired.delete(maps);
  if (was && maps && was !== maps) release(was, maps);
  sweep();
}

/** 케이슨랜드's own lawn material draws a tier's maps itself (parkLawn.ts): how many hold each, so a switch never frees them under it. */
const holders = new Map<LawnMaps, number>();
/** Maps a switch retired while held: freed when the last holder lets go (unless they are the lawns' again by then). */
const retired = new Set<LawnMaps>();

/**
 * Hold a tier's maps while a material of its own draws them (ParkWorld's lawn, for the visit); the returned function lets go (once). A
 * quality switch meanwhile keeps them (review 2026-12-04: the village's late 2K switch freed the 1K albedo the park was drawing, and
 * the park suspended and fetched it again); the last holder's let-go frees them unless the lawns wear them by then or they are the
 * quality in force's (the village puts them on as it comes back).
 */
export function holdLawnMaps(maps: LawnMaps): () => void {
  holders.set(maps, (holders.get(maps) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const n = (holders.get(maps) ?? 1) - 1;
    if (n > 0) {
      holders.set(maps, n);
      return;
    }
    holders.delete(maps);
    retired.delete(maps);
    // freed unless the lawns wear them or they are the quality in force's (the village puts them on as it comes back: review 2026-12-05,
    // a switch to 2K in the park freed them on the way out and the village fetched them again); a quality change in the park leaves its
    // old maps to go here (review 2026-12-04: 7 MB left on the GPU)
    if (!stillWanted(maps)) free(maps, active);
  };
}

/** The lawns' tier in force: the player's quality as the village and 케이슨랜드 draw it (the one they ask for next). */
const tierInForce = (): PbrTier => pbrTierFor(qualityNow());

/** Maps the lawns wear, 케이슨랜드's lawn holds, or the tier in force's own (cached: the next ask takes them at once). */
function stillWanted(maps: LawnMaps): boolean {
  return maps === active || holders.has(maps) || (maps.tier === tierInForce() && tiers.get(maps.tier)?.value === maps);
}

/**
 * Let go of every cached tier's maps nobody wants any more (a quality change while the village was away: the maps it had loaded for
 * the old tier go as it puts the new tier's on).
 */
function sweep(): void {
  for (const p of [...tiers.values()]) if (p.value && !stillWanted(p.value)) free(p.value, active);
}

/**
 * The old tier's maps once the new tier's are on every lawn (a quality switch: 7 MB of the rich tier's left on the GPU otherwise): its
 * textures not shared with the new go from the GPU and the caches (a switch back loads them again). Maps a material of its own still holds
 * (holdLawnMaps: 케이슨랜드's lawn) wait for its let-go.
 */
function release(old: LawnMaps, now: LawnMaps): void {
  if (holders.has(old)) retired.add(old);
  else free(old, now);
}

function free(old: LawnMaps, now: LawnMaps | null): void {
  for (const t of [old.albedo, old.normal]) {
    if (!t || t === now?.albedo || t === now?.normal) continue;
    t.dispose();
    const url = t.userData.lawnUrl as string | undefined;
    if (url) files.delete(url);
  }
  if (old.tier && tiers.get(old.tier)?.value === old) tiers.delete(old.tier);
}

let wanted: PbrTier | null = null;

/**
 * The village is gone (VillageModel's unmount, or its tier changed): a tier still loading for it is no longer put on the lawns when it
 * arrives (review 2026-12-04: a 2K load finishing in the park switched every lawn and freed the 1K maps the park was drawing).
 */
export function forgetLawnWish(tier: PbrTier): void {
  if (wanted === tier) wanted = null;
}
/**
 * Load the lawn's maps for a tier and put them on every lawn (idempotent; a later tier wins). The village calls it as soon as its clone is
 * up: held in the entry's reveal (loadTracker) until the lawns show them, so the plaza never shows before them. Uploads the maps at once.
 */
export function ensureLawn(gl: WebGLRenderer, tier: PbrTier): Promise<LawnMaps | null> {
  wanted = tier;
  setLawnLight(!lawnHasRelief(tier));
  // (outside a render: a failed load is tried again here)
  retryFailedLawnMaps(tier);
  // the entry's reveal waits until the lawns show the maps (the fetch is tracked anyway; this covers the transcoding after it)
  const release = loadTracker.hold(`lawn@${tier}`);
  return loadLawnMaps(gl, tier)
    .then((maps) => {
      if (wanted !== tier) {
        // the village is gone (or on another tier) before they came: not put on. Kept if they are the quality in force's (the village
        // back from the hall or a house puts them on at once; 케이슨랜드 on that quality holds them), else let go (review 2026-12-04: kept
        // in the caches for good)
        if (maps && !stillWanted(maps)) free(maps, active);
        return maps;
      }
      if (maps && active !== maps) {
        try {
          gl.initTexture(maps.albedo);
          if (maps.normal) gl.initTexture(maps.normal);
        } catch {
          // three uploads it on the first draw instead
        }
        activate(maps);
      }
      return maps;
    })
    .finally(release);
}

/** Tests: switch every lawn as `ensureLawn` does once the maps are in (null: back to the fallback). */
export const _activateLawnForTests = activate;

/** DEV/tests: what is bound and active. */
export function lawnState(): { bound: number; active: boolean; tile: number } {
  return { bound: bound.size, active: !!active, tile: lawnUniforms.uLawnTile.value };
}
