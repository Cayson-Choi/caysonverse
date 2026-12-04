/**
 * The real surfaces of the park's shops, snack kiosk and ticket booth (texture roadmap track 4, 2026-12-04: the 12-01 audit found their
 * walls and plinths one flat colour each). They wear the PBR library's sets the village already keeps on the GPU (its exterior dress and
 * the gatehouse beside the promenade use them: the cafe and memorial render, the gate's oak and granite, the castle's ashlar), so the park
 * adds no second copy of a texture (each material is a clone sharing the upload) and no download but the clay roof tiles' (below).
 *
 *   render   stucco_white     the plastered walls and gables, tinted to each building's own colour (vertex colours), a soft lime tone
 *   ashlar   stone_ashlar     the plinths and chimney stacks: the castle wall's sandstone in smaller courses (its cut-stone patch:
 *                             a tone per block, lime joints, bevelled arrises)
 *   dressed  granite_flamed   quoins, cap courses, steps, sills and chimney caps: jointless dressed stone, its speckle softened to a
 *                             fine buff grain
 *   oak      wood_oak         the half-timbering, door leaves, counters, shelves, window boxes (grain along each member)
 *   painted  wood_oak         painted joinery (frames, shutters, the booth's back door): the oak's grain telegraphing through the
 *                             paint (its relief only; the colour is the paint's, vertex colours)
 *   roof     roof_clay_tile   the shops' and the snack kiosk's new red clay pantiles (round 2, 2026-12-04: the park's RoofingTiles013A
 *                             was a near-black blur that read as one flat dark slab; their designed tint was this terracotta)
 *            roof_slate       the ticket booth's blue slates: the park wall's towers' own slate and blue (the castle keeps it loaded)
 *
 * The sets are warmed into the library's cache as the gate comes near, with the park's other files (parkAssets.ts maybePreloadPark: no
 * holds, once an approach), and the park is not revealed before they are in (ParkWorld suspends on them through `useParkSurfaceSets`).
 * roof_clay_tile is the one set the village does not already keep there (its school lot loads it only nearby): the park fetches it (1.4 MB
 * at 1k).
 *
 * A visit HOLDS its sets (the lot banks' holder count, lotTextures.ts), from ParkWorld's first render to a while after the park's area
 * (VillageScene's ParkArea, holdParkSurfaces) unmounts: a bank letting go of one on the way in does not free it under the park. When the
 * visit ends the holds go: the sets the park brought in, or that someone held (theirs to free), are freed; the buildings dispose their
 * repeat clones with their materials (disposeSurfaceMaterial). So a walk village → park → village leaves the GPU as it was, and the next
 * visit uploads one copy. The castle walls keep their two sets (keepPbrSet): never freed under them.
 */
import { createContext, use, useContext } from "react";
import { Color, MeshStandardMaterial, type WebGLRenderer } from "three";
import { createPbrMaterial, disposePbrClones, getPbrSet, pbrSetCached, pbrTierFor, type PbrSet, type PbrTier } from "../village/pbr/pbrLibrary";
import { holdPbrSet, letGoPbrSet, pbrSetHolders } from "../village/lots/lotTextures";
import type { VillageTier } from "../village/villageModelPrep";
import { patchCastleStone } from "./castleStone";
import type { GeoBuilder } from "./geoBuilder";

export const PARK_SURFACE_SET_IDS = ["stucco_white", "stone_ashlar", "granite_flamed", "wood_oak", "roof_clay_tile", "roof_slate"] as const;
export type ParkSurfaceSetId = (typeof PARK_SURFACE_SET_IDS)[number];
export type ParkSurfaceSets = Readonly<Record<ParkSurfaceSetId, PbrSet>>;

/** The library tier the park's buildings read: the village's own (its exterior dress and the castle wall use the same), so the cache is shared. */
export function parkSurfaceTier(tier: VillageTier): PbrTier {
  return pbrTierFor(tier);
}

/** A promise React's `use` reads synchronously once it has settled (the status fields React itself writes on a thenable). */
type Tracked<T> = Promise<T> & { status?: "pending" | "fulfilled" | "rejected"; value?: T; reason?: unknown };
/** The visit's load of the buildings' sets, per tier (the gate's warm keeps none: it only fills the library's cache). */
const tracked = new Map<PbrTier, Tracked<ParkSurfaceSets | null>>();

/** Sets the park brought into the cache (not loaded before the warm's or a visit's first ask): a visit's end frees them. */
const brought = new Set<string>();
/** The library sets this visit holds (by `id@tier`): the hold's load, and whether the visit's end frees the set. */
interface VisitHold {
  id: string;
  tier: PbrTier;
  free: boolean;
  set: Promise<PbrSet>;
}
const visitHolds = new Map<string, VisitHold>();

function note(id: string, tier: PbrTier): void {
  if (!pbrSetCached(id, tier)) brought.add(`${id}@${tier}`);
}

/** Holds that never free (keepPbrSet), by `id@tier`: counted apart from the holds that do. */
const keeps = new Map<string, number>();
/**
 * Hold a library set without ever freeing it (the castle walls, village and park side): others' let-go no longer frees it under the
 * holder, and the holder's own going leaves it loaded (written when the village's exterior dress used these sets without holding them;
 * it holds them now while it is on, village/dressSets.ts, so this is the cautious side). Not counted in a visit's snapshot below, so the
 * snapshot keeps protecting unheld users.
 */
export function keepPbrSet(id: string, tier: PbrTier, gl: WebGLRenderer): Promise<PbrSet> {
  const key = `${id}@${tier}`;
  keeps.set(key, (keeps.get(key) ?? 0) + 1);
  return holdPbrSet(id, tier, gl);
}
/** Let go of a keepPbrSet (the set stays loaded). */
export function unkeepPbrSet(id: string, tier: PbrTier): void {
  const key = `${id}@${tier}`;
  const n = (keeps.get(key) ?? 1) - 1;
  if (n > 0) keeps.set(key, n);
  else keeps.delete(key);
  letGoPbrSet(id, tier, false);
}

/**
 * A library set for the park, held for the visit (the buildings' sets, the fountain's granite, the lamps' iron); once a visit (every
 * later call returns the same load: a failed set is not fetched again on each render). When the visit ends it is freed if the park
 * brought it in or someone held it (to free it) at the visit's first hold, so it is theirs to free; a set others keep loaded without
 * holding it stays (as do the keepers' sets: keepPbrSet does not count here). Every village user of the park's sets holds them now (the
 * lot banks, the castle walls' keep, the exterior dress while it is on: village/dressSets.ts), but the village still reads other library
 * sets without a hold (the lake shore, the creek, the falls and the temple pond: gravel, dirt_path, rock): the snapshot stays, so a set a
 * future unheld user shares with the park is never freed under it.
 */
export function holdParkSet(id: string, tier: PbrTier, gl: WebGLRenderer): Promise<PbrSet> {
  const key = `${id}@${tier}`;
  let h = visitHolds.get(key);
  if (!h) {
    note(id, tier);
    h = { id, tier, free: brought.has(key) || pbrSetHolders(id, tier) > (keeps.get(key) ?? 0), set: holdPbrSet(id, tier, gl) };
    h.set.catch(() => undefined);
    visitHolds.set(key, h);
  }
  return h.set;
}

/**
 * The visit's sets (ParkWorld, every render): null if one failed (the buildings then keep their plain materials). The first render
 * starts the visit's own load from the library, holding each set (a set the gate's warm brought in is there already; one whose warm
 * failed left the cache, so it is fetched again: the retry). The settled load is kept for the visit, a failed one too: every render finds
 * it settled (a new load each render would suspend the whole park on every render). While no park area is mounted (the first render,
 * one that never commits) the visit ends a while later unless one is.
 */
export function loadParkSurfaceSets(tier: PbrTier, gl: WebGLRenderer): Tracked<ParkSurfaceSets | null> {
  let p = tracked.get(tier);
  if (!p) {
    const load: Tracked<ParkSurfaceSets | null> = Promise.all(PARK_SURFACE_SET_IDS.map((id) => holdParkSet(id, tier, gl)))
      .then((sets) => Object.fromEntries(PARK_SURFACE_SET_IDS.map((id, i) => [id, sets[i]!])) as unknown as ParkSurfaceSets)
      .catch((e: unknown) => {
        if (import.meta.env.DEV) console.warn("[park surfaces] library sets failed", e);
        return null;
      });
    load.status = "pending";
    void load.then((v) => {
      load.status = "fulfilled";
      load.value = v;
    });
    tracked.set(tier, (p = load));
  }
  if (mounted === 0) armVisitEnd();
  return p;
}

let warmArmed = true;
/**
 * The gate's preload (parkAssets.ts, within PRELOAD_RANGE_M): the sets into the library's cache before the gate is pressed, so they do
 * not lengthen the park's loading screen. Holds and keeps nothing (a visit asks the library again and takes its holds: never a stale set
 * a bank has freed since, never a failed warm); once an approach: again only after the player has left the range (parkSurfacesOutOfRange)
 * — not when a visit ends at the gate, which has just let them go.
 */
export function warmParkSurfaceSets(tier: PbrTier, gl: WebGLRenderer): void {
  if (!warmArmed) return;
  warmArmed = false;
  for (const id of PARK_SURFACE_SET_IDS) {
    note(id, tier);
    getPbrSet(id, tier, gl).catch(() => undefined); // (a failure leaves the cache: the visit fetches it again)
  }
}
/** The player is out of the preload's range: the next approach warms the sets again. */
export function parkSurfacesOutOfRange(): void {
  warmArmed = true;
}

/** How long (ms) after the park area unmounted its sets go: a remount (a quality tier change, a boundary's retry) finds them still there. */
export const PARK_SURFACE_KEEP_MS = 3000;
let mounted = 0;
/** The one pending end of the visit (a new mount cancels it, the last unmount starts it again). */
let endTimer: ReturnType<typeof setTimeout> | undefined;
function armVisitEnd(): void {
  clearTimeout(endTimer);
  endTimer = setTimeout(() => {
    endTimer = undefined;
    if (mounted === 0) endParkSurfaceVisit();
  }, PARK_SURFACE_KEEP_MS);
}
/**
 * Held while the park's area is mounted (VillageScene's ParkArea: from the press of the gate, through the park's loading, to the way out;
 * returns its release). A while after the last release the visit ends. Leaving the park at the gate is no new approach (warmParkSurfaceSets).
 */
export function holdParkSurfaces(): () => void {
  mounted++;
  warmArmed = false;
  clearTimeout(endTimer);
  endTimer = undefined;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    mounted--;
    if (mounted === 0) armVisitEnd();
  };
}

/** The visit is over: forget its loads (a failed one is tried again next time) and let go of every set it held. */
export function endParkSurfaceVisit(): void {
  clearTimeout(endTimer);
  endTimer = undefined;
  tracked.clear();
  for (const h of visitHolds.values()) letGoPbrSet(h.id, h.tier, h.free);
  visitHolds.clear();
  brought.clear();
}

/**
 * Dispose a park building's material with the maps it owns: the library's repeat clones (never a set's shared originals) or, on the
 * plain fallback (`fallback`: the sets failed), parkMaterial's own clones of the park's maps.
 */
export function disposeSurfaceMaterial(m: MeshStandardMaterial, fallback: boolean): void {
  if (fallback) for (const t of new Set([m.map, m.normalMap, m.roughnessMap, m.aoMap, m.metalnessMap])) t?.dispose();
  else disposePbrClones(m);
  m.dispose();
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

/** The arris chamfer of the planed timbers and the joinery (m): brand-new joinery's crisp edges catching the light (round 2). */
export const TIMBER_BEVEL = 0.018;
/** The stained oak's grain against its mean colour (1: the scan's own; round 2: deepened so the frames read as timber from the follow camera). */
export const TIMBER_CONTRAST = 1.6;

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
 * Pull a scan's albedo toward its own mean colour (the map's last mip): `k` of its contrast is kept (above 1: deepened). The flamed
 * granite's black-and-white speckle then reads as a fine-grained buff stone while its relief (the normal map) and its roughness stay the
 * scan's; the stained oak's grain shows through its stain.
 */
function softenAlbedo(m: MeshStandardMaterial, k: number): void {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      /* glsl */ `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  sampledDiffuseColor.rgb = max( mix( textureLod( map, vMapUv, 16.0 ).rgb, sampledDiffuseColor.rgb, ${k.toFixed(3)} ), 0.0 );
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
 * (measured on the bakery's shaded front at noon: within 4 % of the old plain plaster). Round 2 (lead review 2026-12-04: "the infill
 * panels are still flat beige"): a hand-laid lime render's soft cloud over the scan (`limeTone`) and a deeper relief, so a panel reads
 * as plaster from the follow camera too, not only up close. Brand-new: no stains, the cloud is the render's own tone.
 */
export function renderMaterial(sets: ParkSurfaceSets, gain: [number, number, number] = [1.48, 1.48, 1.58]): MeshStandardMaterial {
  const m = libMaterial(sets.stucco_white, { normal: 2.4, color: gain });
  limeTone(m, sets.stucco_white.info.tileMeters, LIME_TONE);
  m.name = "park_render";
  return m;
}

/** The depth of a fresh lime render's tone: its brightness's swing about the wall's colour (at most half of this either way, typically a tenth). */
export const LIME_TONE = 0.28;

/**
 * A fresh lime render's tone: the soft, even cloud of a hand-laid lime coat (a hand's sweep to an arm's span across), over the scan's own
 * fine grain. A smooth value noise in metres (three octaves, 0.9 m, 34 cm and 14 cm), each octave faded out once its blots are a few
 * pixels across, so far walls stay calm and nothing sparkles; brightness only (`amp`), the wall keeps its colour. Round 2: the scan's
 * own albedo, magnified and blurred for the cloud, gave either terrazzo specks (sharp) or nothing (blurred).
 */
function limeTone(m: MeshStandardMaterial, tile: number, amp: number): void {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "void main() {",
        /* glsl */ `float limeHash( vec2 q ) {
  vec3 r = fract( vec3( q.xyx ) * 0.1031 );
  r += dot( r, r.yzx + 33.33 );
  return fract( ( r.x + r.y ) * r.z );
}
float limeNoise( vec2 q ) {
  vec2 i = floor( q );
  vec2 f = fract( q );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( limeHash( i ), limeHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( limeHash( i + vec2( 0.0, 1.0 ) ), limeHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
void main() {`,
      )
      .replace(
        "#include <map_fragment>",
        /* glsl */ `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  vec2 limeP = vMapUv * ${tile.toFixed(4)};
  float limePx = fwidth( limeP.x ) + fwidth( limeP.y );
  float limeCloud = 0.55 * ( limeNoise( limeP * 1.1 + vec2( 3.1, 5.3 ) ) - 0.5 );
  limeCloud += 0.3 * ( limeNoise( limeP * 2.9 + vec2( 7.7, 1.9 ) ) - 0.5 ) * ( 1.0 - smoothstep( 0.05, 0.12, limePx * 2.9 ) );
  limeCloud += 0.15 * ( limeNoise( limeP * 7.3 + vec2( 1.3, 9.1 ) ) - 0.5 ) * ( 1.0 - smoothstep( 0.05, 0.12, limePx * 7.3 ) );
  sampledDiffuseColor.rgb *= 1.0 + ${amp.toFixed(3)} * limeCloud;
  diffuseColor *= sampledDiffuseColor;
#endif`,
      );
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|lime${tile.toFixed(2)}:${amp.toFixed(3)}`;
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

/**
 * Oak (1.83 m a tile, grain along u): tinted by vertex colours over the set's warm mid-brown. `contrast` above 1 deepens the grain against
 * its mean colour (round 2: the dark-stained frames read as flat brown from the follow camera; the stain keeps the figure showing).
 */
export function oakMaterial(sets: ParkSurfaceSets, normal = 1, contrast = 1): MeshStandardMaterial {
  const m = libMaterial(sets.wood_oak, { normal, color: [1, 1, 1], contrast });
  m.name = "park_oak";
  return m;
}

/** Painted joinery: the paint's colour (vertex colours) over the oak's grain (its relief and gloss only). */
export function paintedMaterial(sets: ParkSurfaceSets): MeshStandardMaterial {
  const m = libMaterial(sets.wood_oak, { normal: 0.45, map: false, roughness: 0.85 });
  m.name = "park_painted";
  return m;
}

/**
 * A tiled roof: the shops' and kiosk's red clay pantiles (2.9 m a tile) or the ticket booth's slates (2 m), UVs in metres with u along the
 * eaves and v up the slope (the courses lie along the eaves). `color` tints the set (the slates: the park towers' blue).
 */
export function roofMaterial(sets: ParkSurfaceSets, kind: "clay" | "slate", color: readonly [number, number, number] = [1, 1, 1]): MeshStandardMaterial {
  const m = libMaterial(kind === "clay" ? sets.roof_clay_tile : sets.roof_slate, { normal: 1.3, color: [color[0], color[1], color[2]] });
  m.name = kind === "clay" ? "park_roof_clay" : "park_roof_slate";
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
