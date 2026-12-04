// The street furniture's real surfaces (texture roadmap phase 2, row 8: the bus stop, the signals, the parasols and awnings).
//
// Two library sets, both at 1k on every tier (their grain is millimetres: a 2k map would add nothing at the distances they are seen):
//  - steel_painted (ambientCG Metal027): a powder coat's fine orange peel and its satin sheen, for the shelter's frame and roof, the
//    signals' housings and poles, the parasols' ribs and poles;
//  - fabric_upholstery (ambientCG Fabric030): a fine plain weave (about 1 mm threads), for the parasols' and awnings' canvas.
// A material is bound at once with 1x1 stand-ins in the same slots and on the same UV channel as the set's maps (its program is
// compiled before the plaza is revealed, VillageScene EntryReveal), and the set's textures replace them when they arrive: a texture
// swap of the same kind and channel never recompiles. The sets are held (lots/lotTextures holdPbrSet) while the village is up, and the
// entry's reveal waits until both are on (or failed): a load hold (game/loadTracker) from their start until then.

import { DataTexture, NoColorSpace, RGBAFormat, RepeatWrapping, SRGBColorSpace, UnsignedByteType, Vector2, type MeshStandardMaterial, type Texture, type WebGLRenderer } from "three";
import { pbrNormalScaleY, pbrSetCached, pbrSetInfo, pbrTextures, type PbrSet, type PbrTier } from "../pbr/pbrLibrary";
import { holdPbrSet, letGoPbrSet, pbrSetHolders } from "../lots/lotTextures";
import { loadTracker } from "../../game/loadTracker";

export const STREET_STEEL = "steel_painted";
export const STREET_FABRIC = "fabric_upholstery";
export type StreetSetId = typeof STREET_STEEL | typeof STREET_FABRIC;
export const STREET_SET_IDS: readonly StreetSetId[] = [STREET_STEEL, STREET_FABRIC];
/** One tier for all: the grain is fine (a 2k map's extra texels are sub-pixel at a metre). */
export const STREET_SET_TIER: PbrTier = "1k";

type Slot = "map" | "normalMap" | "aoMap" | "roughnessMap";

export interface StreetBindOptions {
  /** UV channel the maps read (1: the street meshes' own metre UVs, `uv1`). */
  channel?: 0 | 1;
  /** World metres per UV unit along u and v (1: the UVs are in metres). */
  unit?: number;
  /** Bind the set's albedo too (else only its relief and roughness). */
  map?: boolean;
  /** Relief strength (1 = the scan's own). */
  normal?: number;
}

interface Binding {
  m: MeshStandardMaterial;
  id: StreetSetId;
  opt: Required<StreetBindOptions>;
  stand: Partial<Record<Slot, Texture>>;
  clones: Texture[];
}

const bindings = new Map<StreetSetId, Set<Binding>>();
const loaded = new Map<StreetSetId, PbrSet>();
let holds = 0;

// ─────────────────────────────── the stand-ins ───────────────────────────────

const standIns = new Map<string, Texture>();
function standIn(kind: "albedo" | "normal" | "orm", channel: number, rgb: readonly [number, number, number]): Texture {
  const key = `${kind}|${channel}|${rgb.join(",")}`;
  let t = standIns.get(key);
  if (!t) {
    t = new DataTexture(new Uint8Array([rgb[0], rgb[1], rgb[2], 255]), 1, 1, RGBAFormat, UnsignedByteType);
    t.colorSpace = kind === "albedo" ? SRGBColorSpace : NoColorSpace;
    t.wrapS = t.wrapT = RepeatWrapping;
    t.channel = channel;
    t.name = `street_standin_${kind}`;
    t.needsUpdate = true;
    standIns.set(key, t);
  }
  return t;
}

/** A set's mean albedo / ORM as bytes (the stand-ins: the material looks the same before and after, only the grain arrives). */
function meanBytes(v: readonly number[] | null | undefined, fallback: number): [number, number, number] {
  const f = (i: number) => Math.round(Math.min(1, Math.max(0, v?.[i] ?? fallback)) * 255);
  return [f(0), f(1), f(2)];
}

// ─────────────────────────────── binding ───────────────────────────────

function apply(b: Binding, set: PbrSet): void {
  revert(b, false);
  const rep = 1 / (pbrSetInfo(b.id).tileMeters / b.opt.unit);
  const t = pbrTextures(set, { repeat: [rep, rep] });
  for (const x of [t.map, t.normalMap, t.orm]) x.channel = b.opt.channel;
  if (b.opt.map) b.m.map = t.map;
  else t.map.dispose();
  b.m.normalMap = t.normalMap;
  b.m.aoMap = t.orm;
  b.m.roughnessMap = t.orm;
  b.clones = b.opt.map ? [t.map, t.normalMap, t.orm] : [t.normalMap, t.orm];
}

function revert(b: Binding, toStandIns = true): void {
  for (const c of b.clones) c.dispose();
  b.clones = [];
  if (!toStandIns) return;
  for (const [slot, tex] of Object.entries(b.stand) as Array<[Slot, Texture]>) b.m[slot] = tex;
}

/**
 * Give `m` a street set's relief and roughness (and albedo with `map`): stand-ins now, the set's maps when it is in. The material's
 * `roughness` multiplies the scan's (set it near 1 / the scan's mean for the scan's own sheen). Disposing the material unbinds it.
 */
export function bindStreetSet(m: MeshStandardMaterial, id: StreetSetId, options: StreetBindOptions = {}): MeshStandardMaterial {
  const opt: Required<StreetBindOptions> = { channel: options.channel ?? 1, unit: options.unit ?? 1, map: options.map ?? false, normal: options.normal ?? 1 };
  const info = pbrSetInfo(id);
  const stand: Partial<Record<Slot, Texture>> = {
    normalMap: standIn("normal", opt.channel, [128, 128, 255]),
    aoMap: standIn("orm", opt.channel, meanBytes(info.meanOrm, 1)),
  };
  stand.roughnessMap = stand.aoMap;
  // (a map the material already has is its own stand-in: it must read the same channel)
  if (opt.map) stand.map = m.map ?? standIn("albedo", opt.channel, meanBytes(info.meanAlbedo, 0.5));
  const b: Binding = { m, id, opt, stand, clones: [] };
  for (const [slot, tex] of Object.entries(stand) as Array<[Slot, Texture]>) m[slot] = tex;
  m.normalScale = new Vector2(opt.normal, opt.normal * pbrNormalScaleY());
  m.aoMapIntensity = 1;
  let set = bindings.get(id);
  if (!set) bindings.set(id, (set = new Set()));
  set.add(b);
  const ready = loaded.get(id);
  if (ready) apply(b, ready);
  const onDispose = () => {
    m.removeEventListener("dispose", onDispose);
    bindings.get(id)?.delete(b);
    revert(b, false);
  };
  m.addEventListener("dispose", onDispose);
  return m;
}

/** How many materials wait on (or show) a set; DEV numbers and tests. */
export function streetBindings(id: StreetSetId): number {
  return bindings.get(id)?.size ?? 0;
}

/** Whether a set's maps are in (the bound materials show the scan). */
export function streetSetReady(id: StreetSetId): boolean {
  return loaded.has(id);
}

/** How long (ms) after the village goes its street sets are let go (a remount at once, React's dev double effect, finds them in). */
export const STREET_KEEP_MS = 3000;

/** The sets' current hold: whether each may be freed when let go (it was not loaded before, or a bank holds it: dressSets.ts' rule). */
interface StreetHold {
  free: Map<StreetSetId, boolean>;
  timer: ReturnType<typeof setTimeout> | null;
  /** The entry's load hold: released once every set is on its materials or failed, or when the session ends. */
  loading: () => void;
}
let session: StreetHold | null = null;

/** The load hold's label (game/loadTracker: the reveal waits for it). */
export const STREET_LOAD_LABEL = "street-sets";

/**
 * Hold the street sets while the village is up (call from an effect; returns the let-go). The first holder starts the loads and holds
 * the entry's reveal until both sets are on the bound materials (their transcode and the swap from the stand-ins, not only the files:
 * code review 12-05 #3) or failed; the last one's going, STREET_KEEP_MS later, puts every bound material back on its stand-ins and lets
 * the sets go (freed when this hold brought them in and nobody else holds them, never a set others keep loaded without holding it).
 */
export function holdStreetSets(gl: WebGLRenderer): () => void {
  holds++;
  const now = session as StreetHold | null;
  if (now?.timer) {
    // held again before the let-go: the sets stay
    clearTimeout(now.timer);
    now.timer = null;
  } else if (!now) {
    const s: StreetHold = { free: new Map(), timer: null, loading: loadTracker.hold(STREET_LOAD_LABEL) };
    session = s;
    let waiting = STREET_SET_IDS.length;
    const settled = () => {
      if (--waiting === 0) s.loading();
    };
    for (const id of STREET_SET_IDS) {
      s.free.set(id, !pbrSetCached(id, STREET_SET_TIER) || pbrSetHolders(id, STREET_SET_TIER) > 0);
      holdPbrSet(id, STREET_SET_TIER, gl)
        .then((set) => {
          if (session !== s || loaded.has(id)) return;
          loaded.set(id, set);
          for (const b of bindings.get(id) ?? []) apply(b, set);
        })
        .catch((e: unknown) => console.warn(`[street] ${id} not loaded: the street keeps its plain surfaces`, e))
        .finally(settled);
    }
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holds--;
    const s = session;
    if (holds > 0 || !s) return;
    s.timer = setTimeout(() => {
      if (session !== s || holds > 0) return;
      session = null;
      s.loading();
      for (const id of STREET_SET_IDS) {
        for (const b of bindings.get(id) ?? []) revert(b);
        loaded.delete(id);
        letGoPbrSet(id, STREET_SET_TIER, s.free.get(id) ?? true);
      }
    }, STREET_KEEP_MS);
  };
}

// ─────────────────────────────── shader helpers ───────────────────────────────

/**
 * A height (metres, any function of the fragment) as relief on `normal` (view space): three's bump-map perturbation (Mikkelsen's
 * surface gradient) with the height's own screen derivatives. Needs `vViewPosition` (every lit three material has it).
 */
export const STREET_BUMP_GLSL = /* glsl */ `vec3 streetBump( vec3 n, float h, float faceDir ) {
	vec3 sx = dFdx( - vViewPosition );
	vec3 sy = dFdy( - vViewPosition );
	vec2 dh = vec2( dFdx( h ), dFdy( h ) );
	vec3 r1 = cross( sy, n );
	vec3 r2 = cross( n, sx );
	float det = dot( sx, r1 ) * faceDir;
	vec3 grad = sign( det ) * ( dh.x * r1 + dh.y * r2 );
	return normalize( abs( det ) * n - grad );
}`;

/**
 * The night's light on a saturated cloth (lead review 12-04 on the timber: a violet slab under the blue moon). The live sky light
 * and moon are blue-violet; on these materials, with the night's weight (housesPrep: uHouseNight = night x nightDesaturate), the
 * moon's and the sky's light becomes its luminance times a hair-cool grey, and the albedo fades toward its grey a bit more than the
 * houses'. The lamps' warm light (the houses' lamp term, added after) stays as it is. By day the weight is 0: the same picture.
 */
export const STREET_NIGHT = Object.freeze({ tint: [0.66, 0.75, 0.86] as const, desat: 0.85, sheen: 0.3 });
const NIGHT_W = 1 / 0.45; // HOUSE_LOOK.nightDesaturate
const HOUSE_NIGHT_FADE = "diffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), uHouseNight );";
const DIRECT_LIGHT = "getDirectionalLightInfo( directionalLight, directLight );";

export const STREET_NIGHT_PARS = /* glsl */ `float streetNightW() { return clamp( uHouseNight * ${NIGHT_W.toFixed(5)}, 0.0, 1.0 ); }
vec3 streetNightLight( vec3 c ) { return mix( c, dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) * vec3( ${STREET_NIGHT.tint.map((v) => v.toFixed(3)).join(", ")} ), streetNightW() ); }`;

/** Rewrite a houses-lit fragment shader (housesPrep patchHouseLight) for the night's neutral light. Run after it. */
export function streetNightShader(fragment: string): string {
  return fragment
    .replace(HOUSE_NIGHT_FADE, HOUSE_NIGHT_FADE.replace("uHouseNight );", `uHouseNight * ${(STREET_NIGHT.desat * NIGHT_W).toFixed(4)} );`))
    .replaceAll(DIRECT_LIGHT, `${DIRECT_LIGHT}\n\t\tdirectLight.color = streetNightLight( directLight.color );`)
    .replace(
      "#include <lights_fragment_end>",
      /* glsl */ `{
	float snSheen = mix( 1.0, ${STREET_NIGHT.sheen.toFixed(2)}, streetNightW() );
	reflectedLight.directSpecular *= snSheen;
	irradiance = streetNightLight( irradiance );
	iblIrradiance = streetNightLight( iblIrradiance );
	radiance = streetNightLight( radiance ) * snSheen;
}
#include <lights_fragment_end>`,
    );
}
