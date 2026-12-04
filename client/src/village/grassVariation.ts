/**
 * The lawns' noise (lawn.ts: the variant bands and the tints; the lake's ridge): a hash and a smooth value noise in world space, cheap
 * (four hashes a call). The old `gvVary` (a second rotated tap of the leaf-litter tile and a macro tint) went with that tile (2026-12-04).
 */
export const GRASS_VARIATION_PARS = /* glsl */ `
float gvHash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
float gvNoise( vec2 p ) {
  vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( gvHash( i ), gvHash( i + vec2( 1, 0 ) ), f.x ), mix( gvHash( i + vec2( 0, 1 ) ), gvHash( i + vec2( 1, 1 ) ), f.x ), f.y );
}
`;
