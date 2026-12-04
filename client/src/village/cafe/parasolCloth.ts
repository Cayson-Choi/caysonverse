// The café terrace's parasols as real cloth (texture roadmap phase 2, row 8). The gores were a 128 px canvas with 1 px "weave"
// lines that read as a gingham check at a metre, no seams, and a violet canopy at night: now the street's woven canvas
// (street/canvasCloth.ts) on the gores terraceParasol.ts builds (their metre UVs, seams along every rib, the valance's hem).

import { DataTexture, RGBAFormat, RepeatWrapping, SRGBColorSpace, UnsignedByteType, type MeshStandardMaterial, type Texture } from "three";
import { pbrSetInfo } from "../pbr/pbrLibrary";
import { canvasClothMaterial, type ClothGlow } from "../street/canvasCloth";
import { STREET_FABRIC } from "../street/streetSurfaces";

/** The cloth's albedo until the weave's scan is in: its mean, on the cloth's UV channel (ExteriorDress disposes it). */
export function parasolTexture(): Texture {
  const a = pbrSetInfo(STREET_FABRIC).meanAlbedo ?? [0.36, 0.36, 0.36];
  const v = a.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255));
  const t = new DataTexture(new Uint8Array([v[0]!, v[1]!, v[2]!, 255]), 1, 1, RGBAFormat, UnsignedByteType);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.channel = 1;
  t.name = "parasol_cloth_standin";
  t.needsUpdate = true;
  return t;
}

/**
 * The parasols' night spill: the café's lit windows and the deck's warm light (its nightGlow) on their undersides, a little on their
 * tops (without it they read cold grey over the warm terrace at night).
 */
export const PARASOL_GLOW: ClothGlow = Object.freeze({ over: [0.012, 0.008, 0.004] as const, under: [0.042, 0.028, 0.013] as const });

/** The parasols' material (ExteriorDress's `parasol` surface): `map` is parasolTexture()'s stand-in, `spec` the surface's tint and roughness. */
export function parasolMaterial(map: Texture, spec: { tint: readonly [number, number, number]; roughness: number }): MeshStandardMaterial {
  return canvasClothMaterial({ key: "dress-parasol", map, tint: spec.tint, roughness: spec.roughness, glow: PARASOL_GLOW });
}
