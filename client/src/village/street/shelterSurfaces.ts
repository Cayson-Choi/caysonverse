// The bus shelter's real surfaces (texture roadmap phase 2, row 8). Its metal was flat colour, and partly "metallic" paint (the frame
// at metalness 0.6, the roof 0.4, the soffit 0.3: a painted frame is not a bare metal, and in this village's dim reflections they read
// near black and greenish). Now every painted part is what it is, a dielectric satin powder coat on steel or aluminium with the coat's
// fine orange peel and sheen (steel_painted, streetSurfaces.ts) at its true size on metre UVs; the colours stay the design's. The
// bench's oak slats get their grain's relief from their own picture. The glass, the printed panels, the light box and the pad keep
// theirs. The shelter's light (the scene's sun, sky and lamps) is untouched.

import { Color, type Material, type Mesh, type MeshStandardMaterial, type Object3D, type BufferGeometry } from "three";
import { pbrSetInfo } from "../pbr/pbrLibrary";
import { planarMetreUv1 } from "./metreUv";
import { STREET_BUMP_GLSL, STREET_STEEL, bindStreetSet } from "./streetSurfaces";

export interface ShelterPaint {
  /** The coat's colour (sRGB); none: the model's own. */
  colour?: string;
  /** The coat's mean roughness (the scan's own variation around it). */
  roughness: number;
  /** The orange peel's relief (1 = the scan's). */
  peel: number;
}

/** Per material of village_busstop.glb (art/village/tools/build_busstop.py). */
export const SHELTER_PAINT: Readonly<Record<string, ShelterPaint>> = Object.freeze({
  // the frame's slate (its posts, beams and fascia)
  M_stop_frame: { roughness: 0.42, peel: 0.8 },
  // the roof's top and edge
  M_stop_roof: { roughness: 0.45, peel: 0.8 },
  // the ceiling's slats: light grey painted aluminium
  M_stop_soffit: { roughness: 0.5, peel: 0.5 },
  // the sign's pole, the feet, the ceiling's plenum
  M_stop_black: { roughness: 0.45, peel: 0.8 },
  // the bench's frame and arms, the brackets: a silver-grey coat (it was a grey "metal" at 0.7 that read dark green)
  M_stop_steel: { colour: "#858c92", roughness: 0.46, peel: 0.6 },
});

/** The oak slats' relief from their picture: its luminance as height (m). */
export const SHELTER_WOOD_RELIEF = 0.00035;

function paintMaterial(src: MeshStandardMaterial, p: ShelterPaint): MeshStandardMaterial {
  const m = src.clone();
  if (p.colour) m.color = new Color(p.colour);
  m.metalness = 0;
  m.metalnessMap = null;
  m.roughness = p.roughness / (pbrSetInfo(STREET_STEEL).meanOrm?.[1] ?? 0.65);
  m.name = `${src.name}_coat`;
  bindStreetSet(m, STREET_STEEL, { channel: 1, normal: p.peel });
  return m;
}

function oakMaterial(src: MeshStandardMaterial): MeshStandardMaterial {
  const m = src.clone();
  m.name = `${src.name}_grain`;
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("void main() {", `${STREET_BUMP_GLSL}\nvoid main() {`).replace(
      "#include <normal_fragment_maps>",
      /* glsl */ `#include <normal_fragment_maps>
#ifdef USE_MAP
{
	// the grain's late wood (darker) a hair lower than its early wood: the slats' planed but open grain
	float lum = dot( texture2D( map, vMapUv ).rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
	normal = streetBump( normal, lum * ${SHELTER_WOOD_RELIEF.toFixed(5)}, faceDirection );
}
#endif`,
    );
  };
  m.customProgramCacheKey = () => "shelter-oak-grain";
  m.needsUpdate = true;
  return m;
}

/** Dress a clone of the shelter's model; returns what undoes it (the model's own geometries and materials back, ours disposed). */
export function dressShelter(root: Object3D): () => void {
  const made = new Map<Material, Material>();
  const geometries: BufferGeometry[] = [];
  const swaps: Array<{ mesh: Mesh; geometry: BufferGeometry; material: Material | Material[] }> = [];
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const src = mesh.material as MeshStandardMaterial;
    const paint = SHELTER_PAINT[src.name];
    const oak = src.name === "M_stop_wood" && !!src.map;
    if (!paint && !oak) return;
    let m = made.get(src);
    if (!m) {
      m = paint ? paintMaterial(src, paint) : oakMaterial(src);
      made.set(src, m);
    }
    swaps.push({ mesh, geometry: mesh.geometry, material: mesh.material });
    if (paint) {
      const g = planarMetreUv1(mesh.geometry);
      geometries.push(g);
      mesh.geometry = g;
    }
    mesh.material = m;
  });
  return () => {
    for (const s of swaps) {
      s.mesh.geometry = s.geometry;
      s.mesh.material = s.material;
    }
    for (const g of geometries) g.dispose();
    for (const m of made.values()) m.dispose();
  };
}
