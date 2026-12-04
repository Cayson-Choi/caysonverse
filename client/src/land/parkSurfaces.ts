/**
 * The real surfaces of the park's shops, snack kiosk and ticket booth (texture roadmap track 4, 2026-12-04: the 12-01 audit found their
 * walls and plinths one flat colour each). They wear the PBR library's sets the village already keeps on the GPU (its exterior dress and
 * the gatehouse beside the promenade use them: the cafe and memorial render, the gate's oak and granite, the castle's ashlar), so the park
 * adds no download and no second copy of a texture: each material is a clone sharing the upload.
 *
 *   render   stucco_white     the plastered walls and gables, tinted to each building's own colour (vertex colours)
 *   ashlar   stone_ashlar     the plinths and chimney stacks: the castle wall's sandstone in smaller courses (its cut-stone patch:
 *                             a tone per block, lime joints, bevelled arrises)
 *   dressed  granite_flamed   quoins, cap courses, steps, sills and chimney caps: jointless dressed stone, its speckle softened to a
 *                             fine buff grain
 *   oak      wood_oak         the half-timbering, door leaves, counters, shelves, window boxes (grain along each member)
 *   painted  wood_oak         painted joinery (frames, shutters, the booth's back door): the oak's grain telegraphing through the
 *                             paint (its relief only; the colour is the paint's, vertex colours)
 *
 * The sets load before the park is revealed (ParkWorld suspends on them through `useParkSurfaceSets`).
 */
import { createContext, use, useContext } from "react";
import { Color, MeshStandardMaterial, type WebGLRenderer } from "three";
import { createPbrMaterial, getPbrSet, pbrTierFor, type PbrSet, type PbrTier } from "../village/pbr/pbrLibrary";
import type { VillageTier } from "../village/villageModelPrep";
import { patchCastleStone } from "./castleStone";
import type { GeoBuilder } from "./geoBuilder";

export const PARK_SURFACE_SET_IDS = ["stucco_white", "stone_ashlar", "granite_flamed", "wood_oak"] as const;
export type ParkSurfaceSetId = (typeof PARK_SURFACE_SET_IDS)[number];
export type ParkSurfaceSets = Readonly<Record<ParkSurfaceSetId, PbrSet>>;

/** The library tier the park's buildings read: the village's own (its exterior dress and the castle wall use the same), so the cache is shared. */
export function parkSurfaceTier(tier: VillageTier): PbrTier {
  return pbrTierFor(tier);
}

/** A promise React's `use` reads synchronously once it has settled (the status fields React itself writes on a thenable). */
type Tracked<T> = Promise<T> & { status?: "pending" | "fulfilled" | "rejected"; value?: T; reason?: unknown };
const tracked = new Map<string, Tracked<ParkSurfaceSets | null>>();

/** All the sets at a tier, once (null if one failed: the buildings then keep their plain materials). */
export function loadParkSurfaceSets(tier: PbrTier, gl: WebGLRenderer): Tracked<ParkSurfaceSets | null> {
  const key = tier;
  let p = tracked.get(key);
  if (!p) {
    const made: Tracked<ParkSurfaceSets | null> = Promise.all(PARK_SURFACE_SET_IDS.map((id) => getPbrSet(id, tier, gl)))
      .then((sets) => Object.fromEntries(PARK_SURFACE_SET_IDS.map((id, i) => [id, sets[i]!])) as unknown as ParkSurfaceSets)
      .catch((e: unknown) => {
        if (import.meta.env.DEV) console.warn("[park surfaces] library sets failed", e);
        // a later entry tries again
        tracked.delete(key);
        return null;
      });
    made.status = "pending";
    void made.then((v) => {
      made.status = "fulfilled";
      made.value = v;
    });
    tracked.set(key, made);
    p = made;
  }
  return p;
}

/** Suspends until the sets are in (ParkWorld's first call, beside its other files): never a flat shop after the reveal. */
export function useParkSurfaceSets(tier: VillageTier, gl: WebGLRenderer): ParkSurfaceSets | null {
  return use(loadParkSurfaceSets(parkSurfaceTier(tier), gl) as Promise<ParkSurfaceSets | null>);
}

/** The loaded sets for the park's buildings (ParkWorld provides them; null outside the park or when they failed). */
export const ParkSurfaceContext = createContext<ParkSurfaceSets | null>(null);
export function useParkSurfaces(): ParkSurfaceSets | null {
  return useContext(ParkSurfaceContext);
}

// ───────────────────────── materials ─────────────────────────

/** A library material with metre UVs (one UV unit a metre): the repeat from the set's real tile, `unit` metres a UV unit. */
function libMaterial(set: PbrSet, opts: { normal?: number; color?: [number, number, number]; vertexColors?: boolean; map?: boolean; tile?: number; roughness?: number; contrast?: number }): MeshStandardMaterial {
  const tile = opts.tile ?? set.info.tileMeters;
  const m = createPbrMaterial(set, {
    repeat: [1 / tile, 1 / tile],
    normalStrength: opts.normal ?? 1,
    params: { vertexColors: opts.vertexColors ?? true, color: new Color().setRGB(...(opts.color ?? [1, 1, 1])), metalness: 0, metalnessMap: null, roughness: opts.roughness ?? 1 },
  });
  if (opts.map === false) {
    m.map = null;
    m.aoMap = null;
  }
  if (opts.contrast !== undefined && opts.contrast !== 1) softenAlbedo(m, opts.contrast);
  return m;
}

/**
 * Pull a scan's albedo toward its own mean colour (the map's last mip): `k` of its contrast is kept. The flamed granite's black-and-white
 * speckle then reads as a fine-grained buff stone while its relief (the normal map) and its roughness stay the scan's.
 */
function softenAlbedo(m: MeshStandardMaterial, k: number): void {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      /* glsl */ `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  sampledDiffuseColor.rgb = mix( textureLod( map, vMapUv, 16.0 ).rgb, sampledDiffuseColor.rgb, ${k.toFixed(3)} );
  diffuseColor *= sampledDiffuseColor;
#endif`,
    );
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|soft${k.toFixed(3)}`;
}

/**
 * The plaster: the stucco's trowelled relief and its faint tone at real scale (2 m a tile), in the building's own colour (vertex colours).
 * `gain` lifts the set's near-white, faintly yellow albedo (and its occlusion) so a wall keeps the colour and brightness it was chosen at
 * (measured on the bakery's shaded front at noon: within 4 % of the old plain plaster).
 */
export function renderMaterial(sets: ParkSurfaceSets, gain: [number, number, number] = [1.48, 1.48, 1.58]): MeshStandardMaterial {
  const m = libMaterial(sets.stucco_white, { normal: 1.6, color: gain });
  m.name = "park_render";
  return m;
}

/**
 * The cut sandstone (the castle wall's ashlar and its block patch): `tile` metres a texture tile, five courses a tile (2.25 m: 45 cm
 * courses, two to a shop's 0.9 m plinth). UVs in metres (see `worldUv`): the courses then sit on the plinth's foot and top.
 */
export function ashlarMaterial(sets: ParkSurfaceSets, tile: number, color: [number, number, number] = [1.6, 1.5, 1.38]): MeshStandardMaterial {
  const m = libMaterial(sets.stone_ashlar, { normal: 1.2, color, tile });
  patchCastleStone(m, tile, { ground: false });
  m.name = "park_ashlar";
  return m;
}

/**
 * Dressed buff stone (the flamed granite's grain and relief, 1 m a tile, its speckle softened and warmed to the sandstone's buff; no
 * joints: the geometry has them): quoins, cap courses, steps, sills, copings.
 */
export function dressedMaterial(sets: ParkSurfaceSets, color: [number, number, number] = [1.35, 1.12, 0.82]): MeshStandardMaterial {
  const m = libMaterial(sets.granite_flamed, { normal: 0.85, color, contrast: 0.35 });
  m.name = "park_dressed";
  return m;
}

/** Oak (1.83 m a tile, grain along u): tinted by vertex colours over the set's warm mid-brown. */
export function oakMaterial(sets: ParkSurfaceSets, normal = 1): MeshStandardMaterial {
  const m = libMaterial(sets.wood_oak, { normal, color: [1, 1, 1] });
  m.name = "park_oak";
  return m;
}

/** Painted joinery: the paint's colour (vertex colours) over the oak's grain (its relief and gloss only). */
export function paintedMaterial(sets: ParkSurfaceSets): MeshStandardMaterial {
  const m = libMaterial(sets.wood_oak, { normal: 0.45, map: false, roughness: 0.85 });
  m.name = "park_painted";
  return m;
}

// ───────────────────────── uvs ─────────────────────────

/**
 * Rewrite the UVs of a builder's vertices from `from` on as world metres / `unit`, projected along each vertex's dominant normal axis: the
 * walls get (along the wall, height), tops and bottoms (x, z). Courses then line up round a plinth's corners and sit on its foot, and no
 * two buildings show the same stones.
 */
export function worldUv(b: GeoBuilder, from: number, unit = 1): void {
  for (let i = from; i < b.vertices; i++) {
    const x = b.pos[3 * i]!;
    const y = b.pos[3 * i + 1]!;
    const z = b.pos[3 * i + 2]!;
    const nx = Math.abs(b.nor[3 * i]!);
    const ny = Math.abs(b.nor[3 * i + 1]!);
    const nz = Math.abs(b.nor[3 * i + 2]!);
    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      u = x;
      v = z;
    } else if (nx >= nz) {
      u = z;
      v = y;
    } else {
      u = x;
      v = y;
    }
    b.uv[2 * i] = u / unit;
    b.uv[2 * i + 1] = v / unit;
  }
}
