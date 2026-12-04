// The real lake files dressed for the game (F, 2026-11-16): chunk A's `lake.glb` (ground, water, reeds, forest, the ridge round
// the valley; its day and night light maps on UV1) and chunk B's `lake_structures.glb` (pier, 좌대, office, pavilion, benches,
// chairs, lamps: lit materials with COLOR_0 for the hue and grey detail textures).
//
//  - `LM_*` (lake_ground): the village's light-map recipe as it is (configureLightmap + lightmapMaterial: channel 1, 1.6π, the
//    same GAME_GAIN the bake used) and the village's day/night light (liftMaterial) with the LAKE's own night map and weight.
//    LM_grass gets the village lawn's grade, so the seam at x 95.5 has no step in colour.
//  - Foliage (`M_plant`, `M_bark`, `M_leaf_green`): light in COLOR_0, the village's foliage tint and lift.
//  - `M_ridge`: unlit, its final light in COLOR_0 like the village backdrop: no fog, the haze tint of the time of day.
//  - `inst__lakehi_*`: the rich tier only.
//  - `lake_water`: the lake's runtime water (lakeWater.ts) reading COLOR_0 (r depth, g shallows, b distance from the shore).
//  - structures: `col__*`, `seat__*`, `spot__*`, `light__*`, `npc__*` helpers hidden; the lamps' and windows' emissive glow
//    follows the night; every lit-by-the-scene material of B's model (wood, metal, paint, siding, ...) is replaced by a
//    light-mapped one, like the terrain's: B's own day / night light maps (`lake_structures_lm*.webp`, UV1, baked with the
//    same sun, sky and lamps; art follow-up F2) give the pier, the huts and the office their ambient occlusion and the lamps'
//    light pools at night, on phones too. Emissive and glass materials stay as the loader made them. B's model now has the
//    lamps 2-4 where `LAKE_LAMPS` puts them (the old run-time vertex shift is gone).
//
// Everything here works on CLONES of the cached glTF scenes; the materials are the loader's, changed idempotently.

import { groundOld } from "../village/ground/groundMode";
import { clipAtSidewalk, wornEdges } from "./lakeTrailEdge";
import { dressLakeOffice } from "./lakeOfficeJoinery";
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import { LAKE_AREA } from "@caysonverse/shared/village/lakeLayout";
import { configureLightmap, lightmapMaterial } from "../game/hub/hubModelPrep";
import { GRASS_VARIATION_PARS } from "../village/grassVariation";
import { GROUND_GRADE, GROUND_GRADE_NIGHT, liftMaterial, type VillageTier } from "../village/villageModelPrep";
import type { DayNightState } from "../village/dayNightBlend";

/** A rectangle of the village model the lake replaces (lake.glb `extras.lake.seam`). */
export interface SeamRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** What the village patch takes out of the village's clone once the real lake is drawn (lakeVillagePatch.ts). */
export interface LakeSeam {
  /** Triangles of the village wholly inside one of these go (the ground hole, the backdrop hole). */
  holes: readonly SeamRect[];
  /** The ridge's footprint: a set of 4 m cells (`cellKey`) it covers; the village's far forest instances inside are hidden. */
  ridgeCells: ReadonlySet<number>;
  /** The lake lawn's height (world y) at a point of its footprint, null off it (made at load from its ground: `lawnTopOf`). */
  lawnTop?: LawnTop;
}

export type LawnTop = (x: number, z: number) => number | null;

/** The lookup's buckets (m): a point tests only the triangles whose footprint box touches its bucket. */
const LAWN_TOP_CELL = 2;

/**
 * The height of a ground (the lake lawn's meshes) at a world point: the highest of its triangles over the point, null where none
 * is. Its triangles in world space, bucketed by their xz box (a few thousand triangles: a few milliseconds at load).
 */
export function lawnTopOf(meshes: readonly Mesh[]): LawnTop | undefined {
  const tris: number[] = [];
  const v = new Vector3();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const pos = mesh.geometry.getAttribute("position") as BufferAttribute | undefined;
    if (!pos) continue;
    const idx = mesh.geometry.index;
    const n = idx ? idx.count : pos.count;
    for (let k = 0; k + 2 < n; k += 3)
      for (let j = 0; j < 3; j++) {
        v.fromBufferAttribute(pos, idx ? idx.getX(k + j) : k + j).applyMatrix4(mesh.matrixWorld);
        tris.push(v.x, v.y, v.z);
      }
  }
  if (tris.length === 0) return undefined;
  const t = Float32Array.from(tris);
  const cells = new Map<number, number[]>();
  const key = (cx: number, cz: number) => cx * 100003 + cz;
  for (let i = 0; i < t.length; i += 9) {
    const x0 = Math.floor(Math.min(t[i]!, t[i + 3]!, t[i + 6]!) / LAWN_TOP_CELL), x1 = Math.floor(Math.max(t[i]!, t[i + 3]!, t[i + 6]!) / LAWN_TOP_CELL);
    const z0 = Math.floor(Math.min(t[i + 2]!, t[i + 5]!, t[i + 8]!) / LAWN_TOP_CELL), z1 = Math.floor(Math.max(t[i + 2]!, t[i + 5]!, t[i + 8]!) / LAWN_TOP_CELL);
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const list = cells.get(key(cx, cz));
        if (list) list.push(i);
        else cells.set(key(cx, cz), [i]);
      }
  }
  return (x, z) => {
    const list = cells.get(key(Math.floor(x / LAWN_TOP_CELL), Math.floor(z / LAWN_TOP_CELL)));
    if (!list) return null;
    let top: number | null = null;
    for (const i of list) {
      const ax = t[i]!, az = t[i + 2]!;
      const e1x = t[i + 3]! - ax, e1z = t[i + 5]! - az, e2x = t[i + 6]! - ax, e2z = t[i + 8]! - az;
      const den = e1x * e2z - e2x * e1z;
      if (Math.abs(den) < 1e-9) continue;
      const px = x - ax, pz = z - az;
      const u = (px * e2z - e2x * pz) / den;
      const w = (e1x * pz - px * e1z) / den;
      if (u < -1e-5 || w < -1e-5 || u + w > 1 + 1e-5) continue;
      const y = t[i + 1]! + u * (t[i + 4]! - t[i + 1]!) + w * (t[i + 7]! - t[i + 1]!);
      if (top === null || y > top) top = y;
    }
    return top;
  };
}

export const RIDGE_CELL = 4;
export const cellKey = (x: number, z: number): number => Math.floor(x / RIDGE_CELL) * 100003 + Math.floor(z / RIDGE_CELL);

/** The seam when lake.glb says nothing (or the greybox): the lake zone. */
export const DEFAULT_SEAM: LakeSeam = { holes: [LAKE_AREA], ridgeCells: new Set() };

export interface LakeDressed {
  /** The lake's water meshes (they get the runtime water material). */
  water: Mesh[];
  /** Emissive materials of the structures (lamps, windows, the shop's fluorescent tube): their day / night strength. */
  glows: Array<{ material: MeshStandardMaterial; strength: number }>;
  /** The ridge's material and the like: × the time of day's haze tint. */
  hazed: MeshBasicMaterial[];
  /** LM_grass: graded like the village's lawns, day to night. */
  graded: Array<{ material: MeshBasicMaterial; day: readonly number[]; night: readonly number[] }>;
  /** Lamp heads (x, z, y) after the move: for the water's long reflections. */
  lampHeads: Vector3[];
  seam: LakeSeam;
  /** Copies made here (released by `disposeLake`). */
  own: BufferGeometry[];
}

/** The lake's own night light map and its weight (the village's are for village.glb's atlas). */
export const lakeNightMap: { value: Texture | null } = { value: null };
export const lakeNightBlend = { value: 0 };
const LAKE_LIGHT = { nightMap: lakeNightMap, nightBlend: lakeNightBlend, key: "lake", foreignBake: true };
/** The lake's lawn: lit and projected by its ground's smooth normal (made at load: smoothGroundNormals), like the village's. */
const LAKE_GRASS_LIGHT = { ...LAKE_LIGHT, geoNormal: true };

/**
 * Smooth normals for a ground mesh exported without any (lake.glb's lawn): each corner takes the area-weighted normals of every face
 * that meets at its position (welded by position to the centimetre, across the light map's uv seams), every face turned up. The lawn's
 * live sun, its blades' relief and its slope projections then read a smooth hill instead of flat triangles.
 */
export function smoothGroundNormals(g: BufferGeometry): void {
  if (g.attributes.normal) return;
  const pos = g.attributes.position!;
  const idx = g.index;
  const tris = Math.floor((idx ? idx.count : pos.count) / 3);
  const keyOf = (i: number) => `${Math.round(pos.getX(i) * 100)},${Math.round(pos.getY(i) * 100)},${Math.round(pos.getZ(i) * 100)}`;
  const keys: string[] = new Array(pos.count);
  for (let i = 0; i < pos.count; i++) keys[i] = keyOf(i);
  const sum = new Map<string, Vector3>();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let t = 0; t < tris; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1).sub(a);
    c.fromBufferAttribute(pos, i2).sub(a);
    const n = b.cross(c);
    if (n.y < 0) n.negate();
    for (const i of [i0, i1, i2]) {
      const k = keys[i]!;
      const acc = sum.get(k);
      if (acc) acc.add(n);
      else sum.set(k, n.clone());
    }
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const n = sum.get(keys[i]!);
    if (n && n.lengthSq() > 0) {
      n.normalize();
      out[i * 3] = n.x;
      out[i * 3 + 1] = n.y;
      out[i * 3 + 2] = n.z;
    } else out[i * 3 + 1] = 1;
  }
  g.setAttribute("normal", new BufferAttribute(out, 3));
}
/** The facilities' own night light map (UV1 of lake_structures.glb) and its light recipe (same weight as the terrain's). */
export const structuresNightMap: { value: Texture | null } = { value: null };
const STRUCT_LIGHT = { nightMap: structuresNightMap, nightBlend: lakeNightBlend, key: "lake-structures", foreignBake: true };

/**
 * The lake's lawn (its own light map, its own vertex tint) next to the village's lawn at x 95.5: measured in the game at noon the
 * lake's grass was 7 % / 5 % / 14 % brighter (r, g, b) than the village's, a visible seam; the village's grade times this makes the
 * two lawns the same colour at the seam (measured again after the re-bake; east of x ~104 the build's vertex tint moves the lake
 * to the photos' muted olive).
 */
export const LAKE_GRASS_MATCH = [0.8, 0.82, 0.55] as const;
/** The same at night: the lake's night bake is lifted (photos of night fishing are not black), the village's lawn is darker, so the seam showed a step. */
export const LAKE_GRASS_MATCH_NIGHT = [0.4, 0.46, 0.45] as const;

const NIGHT_YARD = /^LM_(dirt|gravel|mud)$/;
const FOLIAGE =/^(M_plant|M_bark|M_leaf_)/;
const HELPER = /^(col__|seat__|spot__|light__|npc__)/;

function materialsOf(m: Mesh): Material[] {
  return Array.isArray(m.material) ? m.material : [m.material];
}

/** The trail's and the office yard's meshes: they get a worn, ragged edge (lakeTrailEdge.ts). */
export function isTrailMesh(mesh: Mesh): boolean {
  return !groundOld() && !Array.isArray(mesh.material) && ((mesh.name === "lake_ground_1" && mesh.material.name === "LM_dirt") || (mesh.name === "lake_ground_4" && mesh.material.name === "LM_gravel"));
}

/**
 * The worn edge (and, for the dirt, the clip at the sidewalk) of one trail mesh. The two heaviest steps of the dressing (~0.8 s on a
 * 4x slower CPU), so LakeScene runs them one mesh per task before prepareLakeTerrain, which then skips a mesh already done.
 */
export function dressTrailMesh(mesh: Mesh): void {
  if (mesh.userData.trailDone || !isTrailMesh(mesh)) return;
  mesh.userData.trailDone = true;
  const worn = wornEdges(mesh.geometry);
  if (worn) mesh.geometry = worn;
  // the trail's mouth: lake.glb's dirt starts 0.5 m on the ring's cobble; it ends flush against the sidewalk's stone band instead
  if (!Array.isArray(mesh.material) && mesh.material.name === "LM_dirt") mesh.geometry = clipAtSidewalk(mesh.geometry) ?? mesh.geometry;
}

/** Dress a clone of lake.glb (A). */
export function prepareLakeTerrain(root: Object3D, day: Texture, night: Texture | null, tier: VillageTier, extras: unknown): Omit<LakeDressed, "glows" | "lampHeads" | "own"> {
  configureLightmap(day);
  if (night) configureLightmap(night);
  lakeNightMap.value = night;
  const water: Mesh[] = [];
  const hazed: MeshBasicMaterial[] = [];
  const graded: LakeDressed["graded"] = [];
  let ridge: Mesh | null = null;
  const lawn: Mesh[] = [];
  root.traverse((o) => {
    if (/^inst__lakehi_/.test(o.name) && tier !== "high") o.visible = false;
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    if (/water/i.test(mesh.name)) {
      water.push(mesh);
      return;
    }
    if (mesh.name === "lake_ridge") ridge = mesh;
    // the trail and the office's yard: a worn, ragged edge instead of a hard-cut sticker (lakeTrailEdge.ts)
    dressTrailMesh(mesh);
    // the lawn's ground: smooth normals before its material is lifted to read them (every mesh of LM_grass gets them here)
    if (materialsOf(mesh).some((m) => m.name === "LM_grass")) {
      smoothGroundNormals(mesh.geometry);
      lawn.push(mesh);
    }
    for (const m of materialsOf(mesh)) {
      if (m.name.startsWith("LM_")) {
        lightmapMaterial(m, day);
        liftMaterial(m, m.name === "LM_grass" ? LAKE_GRASS_LIGHT : LAKE_LIGHT);
        if (m.name === "LM_grass") {
          // the village lawn's triangles that straddle the lake zone's edge lie under / over the lake lawn at the same height (y 0): they showed
          // through as a straight seam and a wedge (the village's darker light). The lake lawn is drawn over them.
          m.polygonOffset = true;
          m.polygonOffsetFactor = -2;
          m.polygonOffsetUnits = -4;
        }
        const village = GROUND_GRADE[m.name];
        const grade = village && m.name === "LM_grass" ? ([village[0]! * LAKE_GRASS_MATCH[0], village[1]! * LAKE_GRASS_MATCH[1], village[2]! * LAKE_GRASS_MATCH[2]] as const) : village;
        const gnVillage = GROUND_GRADE_NIGHT[m.name];
        const gn = gnVillage && m.name === "LM_grass" ? ([gnVillage[0]! * LAKE_GRASS_MATCH_NIGHT[0], gnVillage[1]! * LAKE_GRASS_MATCH_NIGHT[1], gnVillage[2]! * LAKE_GRASS_MATCH_NIGHT[2]] as const) : gnVillage;
        if (grade) {
          (m as MeshBasicMaterial).color.setRGB(grade[0], grade[1], grade[2]);
          if (gn && !graded.some((g) => g.material === m)) graded.push({ material: m as MeshBasicMaterial, day: grade, night: gn });
        }
        // the bare yard (dirt, gravel, mud) was as bright at night as by day, away from every lamp: it darkens with the night like the lawn
        if (!grade && NIGHT_YARD.test(m.name) && !graded.some((g) => g.material === m)) {
          (m as MeshBasicMaterial).color.setRGB(1, 1, 1);
          graded.push({ material: m as MeshBasicMaterial, day: [1, 1, 1], night: [0.5, 0.53, 0.62] });
        }
      } else if (FOLIAGE.test(m.name)) {
        liftMaterial(m, LAKE_LIGHT);
      } else if (m.name === "M_ridge") {
        const b = m as MeshBasicMaterial;
        if (b.fog) {
          b.fog = false;
          b.needsUpdate = true;
        }
        if (!hazed.includes(b)) hazed.push(b);
        if (!b.userData.ridgeTextured) {
          // the ridge was one flat dark green (final light in COLOR_0, no texture): broad stands of lighter and darker forest and a fine
          // canopy speckle, by world position, so it reads as wooded hills (the village's forest greens) and not as a plane
          b.userData.ridgeTextured = true;
          b.onBeforeCompile = (shader) => {
            shader.vertexShader = shader.vertexShader
              .replace("#include <common>", "#include <common>\nvarying vec3 vRidgeWorld;")
              .replace("#include <project_vertex>", "#include <project_vertex>\nvRidgeWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
            shader.fragmentShader = shader.fragmentShader
              .replace("#include <common>", `#include <common>\nvarying vec3 vRidgeWorld;\n${GRASS_VARIATION_PARS}`)
              .replace(
                "#include <color_fragment>",
                `#include <color_fragment>
{
  float rb = gvNoise( vRidgeWorld.xz * 0.02 ) * 0.5 + gvNoise( vRidgeWorld.xz * 0.07 + 5.0 ) * 0.3 + gvNoise( vRidgeWorld.xz * 0.35 ) * 0.2;
  float rs = gvNoise( vRidgeWorld.xz * 1.3 + vRidgeWorld.y * 0.4 );
  // tree crowns: a cellular pattern (about 7 m cells, darker gaps between rounded lit crowns, each crown its own tint), faded to its mean with distance
  vec2 cp = vRidgeWorld.xz * 0.27;
  vec2 ci = floor( cp );
  float d1 = 9.0; float crownTint = 0.5;
  for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) {
    vec2 g = ci + vec2( float( i ), float( j ) );
    vec2 o = vec2( gvHash( g ), gvHash( g + 17.3 ) );
    float dd = length( g + o - cp );
    if ( dd < d1 ) { d1 = dd; crownTint = gvHash( g + 41.7 ); }
  }
  float crown = 1.0 - smoothstep( 0.15, 0.75, d1 );
  float farK = smoothstep( 120.0, 420.0, length( cameraPosition - vRidgeWorld ) );
  float relief = mix( 0.66 + 0.56 * crown, 1.0, farK );
  vec3 crownCol = mix( vec3( 0.88, 1.0, 0.8 ), vec3( 1.1, 1.0, 0.86 ), crownTint );
  // the slope's own light (the baked light is flat across a big triangle): sun side lit, the far side shaded
  vec3 rn = normalize( cross( dFdx( vRidgeWorld ), dFdy( vRidgeWorld ) ) );
  rn *= sign( rn.y + 1e-4 );
  float slope = 0.72 + 0.55 * max( dot( rn, normalize( vec3( 0.45, 0.8, 0.35 ) ) ), 0.0 );
  diffuseColor.rgb *= vec3( 0.7 + 0.75 * rb, 0.72 + 0.7 * rb, 0.62 + 0.6 * rb ) * ( 0.85 + 0.3 * rs ) * relief * mix( crownCol, vec3( 1.0 ), farK ) * mix( slope, 1.0, farK * 0.6 );
}`,
              );
          };
          b.customProgramCacheKey = () => "lake-ridge-forest";
          b.needsUpdate = true;
        }
      }
    }
  });
  return { water, hazed, graded, seam: seamOf(extras, ridge, lawn) };
}

/** The seam rectangles of lake.glb's extras, the ridge's footprint and the lake lawn's height (from its ground's meshes). */
export function seamOf(extras: unknown, ridge: Mesh | null, lawn: readonly Mesh[] = []): LakeSeam {
  const lake = (extras as { lake?: { seam?: Record<string, SeamRect> } } | undefined)?.lake;
  const rects = Object.values(lake?.seam ?? {}).filter((r): r is SeamRect => !!r && [r.minX, r.maxX, r.minZ, r.maxZ].every((v) => typeof v === "number"));
  const cells = new Set<number>();
  if (ridge) {
    ridge.updateWorldMatrix(true, false);
    const pos = ridge.geometry.getAttribute("position") as BufferAttribute;
    const v = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(ridge.matrixWorld);
      cells.add(cellKey(v.x, v.z));
    }
  }
  const lawnTop = lawn.length > 0 ? lawnTopOf(lawn) : undefined;
  return { holes: rects.length > 0 ? rects : DEFAULT_SEAM.holes, ridgeCells: cells, ...(lawnTop ? { lawnTop } : {}) };
}

/** The light-mapped copy of one of B's lit materials (one per source material, whatever clone asks). */
const lightMapped = new WeakMap<Material, MeshBasicMaterial>();

/** Emissive or see-through materials keep the loader's lit material (a lamp's bulb, a window: nothing to occlude). */
function keepsItsOwn(m: MeshStandardMaterial): boolean {
  return (m.emissive && m.emissive.r + m.emissive.g + m.emissive.b > 0.01) || m.transparent || m.alphaTest > 0 || /glass/i.test(m.name);
}

/** B's `MeshStandardMaterial` as a light-mapped basic one: the same texture, colour and vertex colours, the village's light recipe. */
export function structureMaterial(src: MeshStandardMaterial, day: Texture): MeshBasicMaterial {
  let m = lightMapped.get(src);
  if (!m) {
    m = new MeshBasicMaterial({ name: `LM_${src.name}`, map: src.map, color: src.color.clone(), vertexColors: src.vertexColors, side: src.side });
    lightMapped.set(src, m);
  }
  lightmapMaterial(m, day);
  liftMaterial(m, STRUCT_LIGHT);
  return m;
}

/** Dress a clone of lake_structures.glb (B). `day` / `night`: its light maps (null: the loader's lit materials stay). */
export function prepareLakeStructures(root: Object3D, day: Texture | null = null, night: Texture | null = null): Pick<LakeDressed, "glows" | "lampHeads" | "own"> {
  if (day) configureLightmap(day);
  if (night) configureLightmap(night);
  structuresNightMap.value = night;
  const glows: LakeDressed["glows"] = [];
  const own = dressLakeOffice(root);
  const lampHeads: Vector3[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if (HELPER.test(o.name)) {
      o.visible = false;
      if (/^light__lake_lamp_(\d+)/.test(o.name)) {
        const p = new Vector3();
        o.getWorldPosition(p);
        lampHeads.push(p);
      }
      return;
    }
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const mats = materialsOf(mesh);
    const dressed = mats.map((m) => {
      const s = m as MeshStandardMaterial;
      if (!s.isMeshStandardMaterial) return m;
      if (s.emissive && (s.emissive.r + s.emissive.g + s.emissive.b > 0.01) && !glows.some((g) => g.material === s)) glows.push({ material: s, strength: s.emissiveIntensity });
      if (!day || keepsItsOwn(s) || !mesh.geometry.getAttribute("uv1")) return m;
      return structureMaterial(s, day);
    });
    mesh.material = Array.isArray(mesh.material) ? dressed : dressed[0]!;
  });
  return { glows, lampHeads, own };
}

/** The `exposureKeep` of the mornings / afternoons the ridge's colour was tuned at (09:00 and 15:30 are about 1.24). */
export const RIDGE_KEEP_REF = 1.24;

/** Per frame: the time of day on the lake's own parts (the shared village uniforms are already written by the village). */
export function lakeDayNight(d: Pick<LakeDressed, "glows" | "hazed" | "graded">, s: DayNightState): void {
  lakeNightBlend.value = lakeNightMap.value || structuresNightMap.value ? s.night : 0;
  // the ridge is an unlit material: the exposure's sun adaptation (a high noon sun lowers the exposure, `exposureKeep` takes it back on the lit
  // ground) dimmed it by ~14 % at 12:30 only, a darker band of forest south of the lake. Kept level from the 09:00 / 15:30 value up.
  const ridgeKeep = Math.max(1, s.exposureKeep / RIDGE_KEEP_REF);
  for (const m of d.hazed) m.color.setRGB(s.hazeTint[0] * ridgeKeep, s.hazeTint[1] * ridgeKeep, s.hazeTint[2] * ridgeKeep);
  for (const g of d.graded) {
    const n = s.night;
    g.material.color.setRGB(g.day[0]! + (g.night[0]! - g.day[0]!) * n, g.day[1]! + (g.night[1]! - g.day[1]!) * n, g.day[2]! + (g.night[2]! - g.day[2]!) * n);
  }
  // the lamps and windows are off by day, on from dusk (the village's `lights` weight)
  for (const g of d.glows) g.material.emissiveIntensity = g.strength * (0.04 + 0.96 * s.lights);
}

export function disposeLake(d: Pick<LakeDressed, "own">): void {
  for (const g of d.own) g.dispose();
  d.own.length = 0;
}
