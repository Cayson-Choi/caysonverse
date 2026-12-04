/**
 * 외관 마감 (exterior dress, 2026-11-18 audit): village.glb bakes some buildings' parts as flat colour swatches (the memorial's black
 * plant-room and plinth, its grey roof slab and white parapet, the cafe's parasols, the pavilion's black roof, the plaza trees' plastic
 * brown seats). This module finds those faces by material, place and swatch, takes them out of the village clone and gives them a real
 * surface: a CC0 library set (pbr/pbrLibrary.ts) on a lit material with the live sun's shadows (the houses' recipe, housesPrep.ts
 * `patchHouseLight`), UVs in metres so nothing stretches. The pure part (selection, splitting, UVs, materials' numbers) is here and
 * unit-tested; ExteriorDress.tsx loads the sets and drives it.
 */
import { BufferGeometry, Float32BufferAttribute, Matrix3, Matrix4, Mesh, Vector3, type Object3D } from "three";
import { pavilionCeiling, pavilionFloor, pavilionPaint, pavilionRoof } from "./timber/pavilion";
import { footbridgeDeck, terraceDeck, timberMembers } from "./timber/decks";

/** A triangle as a rule's test sees it (world space; uv, colour and normal of the first corner). */
export interface TriView {
  cx: number;
  cy: number;
  cz: number;
  /** Unit face normal (world). */
  nx: number;
  ny: number;
  nz: number;
  area: number;
  u: number;
  v: number;
  /** Vertex colour of the first corner (linear), or null when the mesh has none. */
  color: readonly [number, number, number] | null;
}

export type DressBox = readonly [number, number, number, number, number, number];

/** How the faces' UVs are made: the file's own UVs scaled (`keep`, `unit` = metres per UV unit), or planar from the face's own plane (`box`). */
export type UvMode = { mode: "keep"; unit: number } | { mode: "box" };

/** What a rebuild is told: the surface's set's tile (m). */
export interface RebuildContext {
  tile: number;
}

/**
 * A rule's new geometry from its taken faces (unindexed, world space: position, normal, uv as the surface's mode, and the baked swatch's
 * `color` when the source has one) — all the rule's faces of every village cell at once. null (or nothing): the faces only go.
 */
export type Rebuild = (faces: BufferGeometry, ctx: RebuildContext) => BufferGeometry | null;

export interface FaceRule {
  id: string;
  /** Source material name in village.glb (`LM_atlas`). */
  material: string;
  /** Only meshes whose name matches (a village cell). */
  mesh?: RegExp;
  /** World box: the face's centroid must be inside (minX, minY, minZ, maxX, maxY, maxZ). */
  box: DressBox;
  test?: (t: TriView) => boolean;
  surface: string;
  /** Build new geometry from the faces (timber/*): one mesh for the whole rule. */
  rebuild?: Rebuild;
  /** Read the faces but leave them in the village (another rule takes them, or they stay as they are). */
  keep?: boolean;
  /**
   * The rebuild rule whose mesh covers this one's back (the pavilion's ceiling under its single-sided tiles): built before it, and if it
   * made no mesh (its set did not load, its rebuild failed) this surface is drawn double-sided (code review 12-04: else the sky showed
   * through the roof from under it).
   */
  backedBy?: string;
}

export interface SurfaceSpec {
  /** Library set id (pbr/pbrLibrary.ts); null for a canvas-made one. */
  pbr: string | null;
  uv: UvMode;
  /** Albedo multiplier (linear; below 1 keeps white from blowing out under the bloom). */
  tint: readonly [number, number, number];
  normalStrength: number;
  /** Multiplies the set's roughness (the ORM's G). */
  roughness: number;
  metalness: number;
  doubleSided?: boolean;
  /** Linear radiance added once the village's lamps are lit (× litUniform): the warm spill of a shop's own lit windows and lamps on its
   * facade, which the baked night map had and a live-lit surface far from the street lamps loses. */
  nightGlow?: readonly [number, number, number];
  /** The geometry's `color` multiplies the tint (a rebuild's per-board tone, the 단청's paints on the atlas' neutral strip). */
  vertexColors?: boolean;
  /**
   * The key light's (the sun's, the moon's) share, default 1. Under a roof (the pavilion's ceiling and rafters) 0: the live shadow's
   * bias let the sun leak in a hand's breadth under the boards (bright lines along every rafter); only the sky's and the ground's light
   * (and the lamps') reach there.
   */
  sun?: number;
  /**
   * Rebuilt timber at night (ExteriorDress `patchNightWood`, lead review 12-04): the live moon's and sky's light takes the baked village's
   * warm-neutral cast instead of three's blue-violet, the albedo keeps more of its own colour, and the moon's sheen is cut. A honey
   * albedo under the blue sky light read violet beside the baked dark-brown wood, stone and lawns. By day nothing changes.
   */
  nightWood?: boolean;
}

const near = (a: number, b: number, e = 0.006): boolean => Math.abs(a - b) <= e;

/** The atlas swatch of a flat black (windows' frames, plinths, plant rooms): the cell of `T_atlas` at (0.352, 0.508). */
export const SWATCH_BLACK = { u: 0.352, v: 0.508 } as const;

/** The memorial's footprint on the village plan (x, z) with its roof's height: the faces of the building and its roof deck. */
export const MEMORIAL_BOX: DressBox = [-14, -0.2, -70, 14, 12, -44];

/** The cafe's shell (village.glb: the walls' outer planes x 46.6 / 60.2, z -22.2 / -8.0, gables to 10 m). */
export const CAFE_SHELL_BOX: DressBox = [46.4, 0, -22.4, 60.4, 10.6, -7.8];
/** The flower kiosk by the bus stop. */
export const KIOSK_BOX: DressBox = [47.9, 0, -5.7, 51.1, 4.0, -1.9];

/** A vertex colour within 0.03 of (r, g, b): the baked swatch's tint picks one building's wood out of the shared LM_wood. */
const isWarm = (t: TriView, r: number, g: number, b: number): boolean => !!t.color && near(t.color[0], r, 0.03) && near(t.color[1], g, 0.03) && near(t.color[2], b, 0.03);

/** A vertical face lying on one of the box's four side planes (within 0.3 m) and facing out of it. */
export function onShell(t: TriView, box: DressBox): boolean {
  const [x0, , z0, x1, , z1] = box;
  if (Math.abs(t.ny) > 0.3) return false;
  const e = 0.3 + 0.2; // the box's own 0.2 m margin + the tolerance
  return (t.nx < -0.9 && t.cx < x0 + e) || (t.nx > 0.9 && t.cx > x1 - e) || (t.nz < -0.9 && t.cz < z0 + e) || (t.nz > 0.9 && t.cz > z1 - e);
}

/** A face whose normal points away from the box's centre (an outside face of a small building). */
export function outward(t: TriView, box: DressBox): boolean {
  const mx = (box[0] + box[3]) / 2;
  const mz = (box[2] + box[5]) / 2;
  return (t.cx - mx) * t.nx + (t.cz - mz) * t.nz > 0;
}

/** The 정자's roof (its tiles and the ridge cap). */
export const PAVILION_ROOF_BOX: DressBox = [-24, 2, 54, -10, 6.4, 67];
/** The creek's footbridge: deck, posts, rails and stringers. */
export const FOOTBRIDGE_BOX: DressBox = [-26.2, -0.7, 70.6, -21.8, 1.7, 79.4];
/** The footbridge's light timber swatch (deck, posts, rails); its stringers are darker. */
const BRIDGE_LIGHT = [0.644, 0.371, 0.195] as const;
/** The terrace's tables' swatch (the round ones' tops and the long ones). */
const TERRACE_TABLE = [0.391, 0.201, 0.091] as const;
/** The footbridge's deck: its light swatch, flat (up or down), below the posts' tops. */
const isBridgeDeck = (t: TriView): boolean => isWarm(t, ...BRIDGE_LIGHT) && Math.abs(t.ny) > 0.9 && t.cy < 0.25;

/** The faces to re-skin, by place. Each is selected from the village clone's own meshes; the rest of each mesh is untouched. */
export const DRESS_RULES: readonly FaceRule[] = Object.freeze([
  // the memorial's roof deck: two huge triangles of flat grey -> real ballast gravel
  { id: "memorial-roof-deck", material: "LM_concrete", box: [-14, 5.2, -70, 14, 5.9, -44], test: (t) => t.ny > 0.9, surface: "ballast" },
  // the plant room on the roof (black swatch above the deck) -> standing-seam metal cladding
  { id: "memorial-plant-room", material: "LM_atlas", box: [-14, 5.9, -70, 14, 9, -44], test: (t) => near(t.u, SWATCH_BLACK.u) && near(t.v, SWATCH_BLACK.v), surface: "seam" },
  // the black slab at the foot of the east slats -> dark flamed granite plinth
  { id: "memorial-plinth", material: "LM_atlas", box: [3, -0.1, -52.8, 10.6, 1.7, -50.4], test: (t) => near(t.u, SWATCH_BLACK.u) && near(t.v, SWATCH_BLACK.v), surface: "granite" },
  // the walls, the canopy and the parapet cap: white render that bloomed -> lit lime render at a calmer albedo
  { id: "memorial-render", material: "LM_render", box: MEMORIAL_BOX, surface: "render" },
  // the cafe's parasols: the red and white atlas cells of the baked canopy
  { id: "cafe-parasols", material: "LM_atlas", mesh: /^village_lm_/, box: [36, 2.4, -24, 46, 4.6, -6], test: (t) => near(t.v, 0.363) && (near(t.u, 0.794) || near(t.u, 0.856)), surface: "parasol" },
  // the Korean pavilion's black roof (vertex colour 0.1): the hanok's dark grey tiles; its crown closed and its eave edge given depth
  // (timber/pavilion.ts `pavilionRoof`: single-sided now, the ceiling below it; double-sided if the ceiling is not built)
  { id: "pavilion-roof", material: "LM_roof", box: PAVILION_ROOF_BOX, surface: "giwa", rebuild: (f, c) => pavilionRoof(f, c.tile), backedBy: "pavilion-ceiling" },
  // 목재 실사화 (texture roadmap track 2, 2026-12-04; timber/pavilion.ts): under the roof — 도리, a 뇌록 ceiling, 서까래 and 추녀 — from
  // the same roof faces (kept: the roof rule takes them)
  { id: "pavilion-ceiling", material: "LM_roof", box: PAVILION_ROOF_BOX, surface: "dancheongUnder", rebuild: pavilionCeiling, keep: true },
  // the floor: the dark-red slab and its sleeper -> a 우물마루 of pine boards in their frames
  { id: "pavilion-floor", material: "LM_wood", mesh: /^village_lm_/, box: [-18.6, 0.25, 59.4, -13.4, 0.62, 64.6], test: (t) => isWarm(t, 0.342, 0.147, 0.069), surface: "maru", rebuild: pavilionFloor },
  // the columns, the 창방 and the railings (one red-brown swatch) -> painted on the temple's 단청 atlas
  { id: "pavilion-paint", material: "LM_wood", mesh: /^village_lm_/, box: [-18.6, 0.25, 59.4, -13.4, 3.2, 64.6], test: (t) => isWarm(t, 0.27, 0.044, 0.02), surface: "dancheong", rebuild: pavilionPaint },
  // the 창방's baked 단청 band (its atlas u ran over four regions' width: the audit's black and beige squares) -> gone: the beams carry it now
  { id: "pavilion-band", material: "LM_atlas", mesh: /^village_lm_/, box: [-18.6, 2.6, 59.4, -13.4, 3.2, 64.6], surface: "dancheong", rebuild: () => null },
  // the creek's footbridge (timber/decks.ts): the deck -> pine boards across the span; posts, rails and stringers -> oak along each part
  { id: "footbridge-deck", material: "LM_wood", mesh: /^village_lm_/, box: FOOTBRIDGE_BOX, test: (t) => isBridgeDeck(t), surface: "bridgeDeck", rebuild: footbridgeDeck },
  {
    id: "footbridge-frame",
    material: "LM_wood",
    mesh: /^village_lm_/,
    box: FOOTBRIDGE_BOX,
    test: (t) => (isWarm(t, ...BRIDGE_LIGHT) && !isBridgeDeck(t)) || isWarm(t, 0.434, 0.227, 0.117),
    surface: "bridgeOak",
    rebuild: (f, c) => timberMembers(f, { tile: c.tile, grain: "v", spread: 0.06, endShade: 0.6, seed: 11, ref: BRIDGE_LIGHT }),
  },
  // the cafe's outer walls (#13 exteriors 2026-11-27): a baked, unlit honey-wood swatch with no relief -> real lap siding, lit, with its
  // normal map (the boards' shadow lines). Only the shell's outward faces on its four planes (the inner faces stay for the showcase).
  { id: "cafe-siding", material: "LM_wood", mesh: /^village_lm_/, box: CAFE_SHELL_BOX, test: (t) => isWarm(t, 0.9, 0.68, 0.43) && onShell(t, CAFE_SHELL_BOX), surface: "siding" },
  // the flower kiosk by the bus stop: the same flat swatch in a darker brown -> the same siding, stained darker
  { id: "kiosk-siding", material: "LM_wood", mesh: /^village_lm_/, box: KIOSK_BOX, test: (t) => isWarm(t, 0.62, 0.36, 0.19) && Math.abs(t.ny) < 0.3 && outward(t, KIOSK_BOX), surface: "sidingDark" },
  // the café terrace's two round bistro tables (prop sweep 2026-11-28): the baked tops are octagons that a phone over the table shows
  // as eight flat facets -> rebuilt as true discs of the same size (cafe/terraceTableTop.ts) in oiled walnut
  { id: "cafe-terrace-top-s", material: "LM_wood", mesh: /^village_lm_/, box: [41.7, 0.7, -18.2, 42.9, 0.8, -17.0], test: (t) => isWarm(t, 0.391, 0.201, 0.091), surface: "terraceTop" },
  { id: "cafe-terrace-top-n", material: "LM_wood", mesh: /^village_lm_/, box: [41.7, 0.7, -13.2, 42.9, 0.8, -12.0], test: (t) => isWarm(t, 0.391, 0.201, 0.091), surface: "terraceTop" },
  // the café terrace (timber/decks.ts): the deck -> pine boards in staggered lengths; the chairs and the long tables -> walnut along each
  // part (the round tables' tops are the rules above)
  { id: "terrace-deck", material: "LM_wood", mesh: /^village_lm_/, box: [40.5, -0.02, -22.7, 46.3, 0.05, -7.5], test: (t) => isWarm(t, 0.584, 0.361, 0.201), surface: "terraceDeck", rebuild: terraceDeck },
  {
    id: "terrace-furniture",
    material: "LM_wood",
    mesh: /^village_lm_/,
    box: [40.5, -0.02, -22.7, 46.3, 0.95, -7.5],
    test: (t) => isWarm(t, 0.262, 0.175, 0.133) || (isWarm(t, ...TERRACE_TABLE) && (t.cz < -18.5 || t.cz > -11.6)),
    surface: "walnut",
    rebuild: (f, c) => timberMembers(f, { tile: c.tile, grain: "v", spread: 0.06, endShade: 0.6, seed: 13, ref: TERRACE_TABLE }),
  },
  // the plaza trees' seats: saturated brown plastic -> natural oak boards
  { id: "plaza-tree-seats", material: "LM_wood", box: [-40, -0.1, -40, 40, 1.0, 40], test: (t) => !!t.color && t.color[0] > 0.42 && t.color[0] < 0.68 && t.color[1] > 0.22 && t.color[1] < 0.38 && t.color[2] < 0.26, surface: "oak" },
]);

export const SURFACES: Readonly<Record<string, SurfaceSpec>> = Object.freeze({
  ballast: { pbr: "gravel", uv: { mode: "box" }, tint: [1.7, 1.68, 1.62], normalStrength: 1, roughness: 1, metalness: 0 },
  seam: { pbr: "metal_roof_seam", uv: { mode: "box" }, tint: [3.4, 3.6, 3.9], normalStrength: 1, roughness: 1, metalness: 0.3 },
  granite: { pbr: "granite_flamed", uv: { mode: "box" }, tint: [0.3, 0.31, 0.34], normalStrength: 1, roughness: 1, metalness: 0 },
  render: { pbr: "stucco_white", uv: { mode: "keep", unit: 1 }, tint: [1.14, 1.05, 0.9], normalStrength: 1.2, roughness: 1, metalness: 0 },
  parasol: { pbr: null, uv: { mode: "box" }, tint: [0.88, 0.88, 0.88], normalStrength: 1, roughness: 0.9, metalness: 0, doubleSided: true },
  // single-sided since 2026-12-04: the pavilion has a ceiling under its roof (timber/pavilion.ts), no longer the tiles' backs (the
  // roof rule's `backedBy`: double-sided again when the ceiling could not be built)
  giwa: { pbr: "roof_giwa", uv: { mode: "keep", unit: 2 }, tint: [4.6, 4.6, 4.8], normalStrength: 1.2, roughness: 1, metalness: 0 },
  oak: { pbr: "wood_oak", uv: { mode: "box" }, tint: [1.05, 0.9, 0.7], normalStrength: 1, roughness: 1, metalness: 0 },
  // the terrace tables' rebuilt round tops: the baked swatch's warm walnut, oiled (a little sheen)
  terraceTop: { pbr: "wood_oak", uv: { mode: "box" }, tint: [0.46, 0.28, 0.16], normalStrength: 0.8, roughness: 0.8, metalness: 0, nightGlow: [0.04, 0.022, 0.011] },
  // the cafe's warm honey boards and the kiosk's darker stain (the set's mean albedo is a mid grey-brown)
  siding: { pbr: "wood_siding", uv: { mode: "box" }, tint: [1.5, 1.08, 0.72], normalStrength: 1.4, roughness: 0.95, metalness: 0, nightGlow: [0.075, 0.04, 0.017] },
  // the memorial's stone order (memorialTrimBoxes): a mid-grey flamed granite plinth, warm light ashlar pilasters and cornice
  trimGranite: { pbr: "granite_flamed", uv: { mode: "box" }, tint: [0.62, 0.6, 0.58], normalStrength: 1, roughness: 1, metalness: 0 },
  // round 2: the blind windows' panels, a pale honed granite (calmer than the plinth's mid grey)
  trimPanel: { pbr: "granite_flamed", uv: { mode: "box" }, tint: [1.05, 1.03, 1.0], normalStrength: 0.6, roughness: 0.9, metalness: 0 },
  trimAshlar: { pbr: "stone_ashlar", uv: { mode: "box" }, tint: [2.0, 1.92, 1.74], normalStrength: 1.2, roughness: 1, metalness: 0 },
  sidingDark: { pbr: "wood_siding", uv: { mode: "box" }, tint: [1.0, 0.62, 0.4], normalStrength: 1.4, roughness: 0.95, metalness: 0, nightGlow: [0.05, 0.025, 0.011] },
  // 목재 실사화 (2026-12-04, timber/): the decks on the pine scan (true 14.5 cm boards, oiled: a little sheen), the frames on the oak,
  // the 정자's paint on the temple's 단청 atlas. Each board's / part's tone and the paints come in the vertex colour.
  // oiled 마루 (a finished honey tone beside the 석간주 posts; the raw pine read yellow next to them: lead review 12-04)
  maru: { pbr: "wood_pine_natural", uv: { mode: "box" }, tint: [0.86, 0.66, 0.46], normalStrength: 1.3, roughness: 0.72, metalness: 0, vertexColors: true, nightWood: true },
  dancheong: { pbr: "dancheong_wood", uv: { mode: "box" }, tint: [1, 1, 1], normalStrength: 1, roughness: 0.9, metalness: 0, vertexColors: true, nightWood: true },
  dancheongUnder: { pbr: "dancheong_wood", uv: { mode: "box" }, tint: [1, 1, 1], normalStrength: 1, roughness: 0.9, metalness: 0, vertexColors: true, sun: 0, nightWood: true },
  bridgeDeck: { pbr: "wood_pine_natural", uv: { mode: "box" }, tint: [1.05, 0.72, 0.48], normalStrength: 1.3, roughness: 0.85, metalness: 0, vertexColors: true, nightWood: true },
  bridgeOak: { pbr: "wood_oak", uv: { mode: "box" }, tint: [1.0, 0.66, 0.42], normalStrength: 1, roughness: 0.85, metalness: 0, vertexColors: true, nightWood: true },
  terraceDeck: { pbr: "wood_pine_natural", uv: { mode: "box" }, tint: [0.95, 0.66, 0.44], normalStrength: 1.3, roughness: 0.85, metalness: 0, vertexColors: true, nightGlow: [0.042, 0.03, 0.006], nightWood: true },
  walnut: { pbr: "wood_oak", uv: { mode: "box" }, tint: [0.46, 0.28, 0.16], normalStrength: 0.8, roughness: 0.8, metalness: 0, vertexColors: true, nightGlow: [0.04, 0.022, 0.011], nightWood: true },
});


const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _n = new Vector3();

/** The triangle indices (first-corner index offsets into the index, or the vertex order when unindexed) a rule picks in a mesh. */
export function selectFaces(mesh: Mesh, rule: FaceRule): number[] {
  const g = mesh.geometry;
  const pos = g.getAttribute("position");
  if (!pos) return [];
  const idx = g.index;
  const uv = g.getAttribute("uv");
  const col = g.getAttribute("color");
  const m = mesh.matrixWorld;
  const total = idx ? idx.count : pos.count;
  const out: number[] = [];
  const [x0, y0, z0, x1, y1, z1] = rule.box;
  for (let t = 0; t + 2 < total; t += 3) {
    const ia = idx ? idx.getX(t) : t;
    const ib = idx ? idx.getX(t + 1) : t + 1;
    const ic = idx ? idx.getX(t + 2) : t + 2;
    _a.fromBufferAttribute(pos, ia).applyMatrix4(m);
    _b.fromBufferAttribute(pos, ib).applyMatrix4(m);
    _c.fromBufferAttribute(pos, ic).applyMatrix4(m);
    const cx = (_a.x + _b.x + _c.x) / 3;
    const cy = (_a.y + _b.y + _c.y) / 3;
    const cz = (_a.z + _b.z + _c.z) / 3;
    if (cx < x0 || cx > x1 || cy < y0 || cy > y1 || cz < z0 || cz > z1) continue;
    if (rule.test) {
      _n.subVectors(_b, _a).cross(_c.clone().sub(_a));
      const len = _n.length() || 1;
      const tri: TriView = {
        cx,
        cy,
        cz,
        nx: _n.x / len,
        ny: _n.y / len,
        nz: _n.z / len,
        area: len / 2,
        u: uv ? uv.getX(ia) : 0,
        v: uv ? uv.getY(ia) : 0,
        color: col ? [col.getX(ia), col.getY(ia), col.getZ(ia)] : null,
      };
      if (!rule.test(tri)) continue;
    }
    out.push(t);
  }
  return out;
}

/**
 * A fingerprint of faces picked in a geometry (their count and the sum of their corners, local, to the mm): the same faces under another
 * index (a patch rebuilt the mesh's index around them, ExteriorDress `applyDress`) give the same one; faces moved, gone or added do not.
 */
export function facesKey(geometry: BufferGeometry, taken: readonly number[]): string {
  const pos = geometry.getAttribute("position");
  const idx = geometry.index;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const t of taken)
    for (let k = 0; k < 3; k++) {
      const i = idx ? idx.getX(t + k) : t + k;
      x += pos.getX(i);
      y += pos.getY(i);
      z += pos.getZ(i);
    }
  return `${taken.length}:${x.toFixed(3)}:${y.toFixed(3)}:${z.toFixed(3)}`;
}

/** A mesh's geometry without the triangles at `taken` (an index buffer rebuilt; the attributes are shared). */
export function geometryWithout(geometry: BufferGeometry, taken: ReadonlySet<number>): BufferGeometry {
  const idx = geometry.index;
  const pos = geometry.getAttribute("position");
  const total = idx ? idx.count : pos.count;
  const keep: number[] = [];
  for (let t = 0; t + 2 < total; t += 3) {
    if (taken.has(t)) continue;
    keep.push(idx ? idx.getX(t) : t, idx ? idx.getX(t + 1) : t + 1, idx ? idx.getX(t + 2) : t + 2);
  }
  const out = new BufferGeometry();
  for (const name of Object.keys(geometry.attributes)) out.setAttribute(name, geometry.getAttribute(name));
  out.setIndex(keep);
  out.boundingBox = geometry.boundingBox?.clone() ?? null;
  out.boundingSphere = geometry.boundingSphere?.clone() ?? null;
  return out;
}

/** Planar UV (metres / tile) of a world point and normal: the dominant axis' plane. */
export function boxUv(x: number, y: number, z: number, nx: number, ny: number, nz: number, tile: number): [number, number] {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ay >= ax && ay >= az) return [x / tile, z / tile];
  if (ax >= az) return [z / tile, y / tile];
  return [x / tile, y / tile];
}

export interface TakenFaces {
  /** Unindexed, world-space geometry of the triangles (position, normal, uv). */
  geometry: BufferGeometry;
  triangles: number;
}

/** The faces at `taken` in world space with the surface's UVs. `tile` is the set's tile size in metres. */
export function takeFaces(mesh: Mesh, taken: readonly number[], uvMode: UvMode, tile: number, withColor = false, geometry: BufferGeometry = mesh.geometry): TakenFaces {
  // (`geometry`: the one `taken` indexes, when another patch may have swapped the mesh's since: ExteriorDress `applyDress`)
  const g = geometry;
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  const uv = g.getAttribute("uv");
  const col = withColor ? g.getAttribute("color") : undefined;
  const Cl: number[] = [];
  const idx = g.index;
  const m = mesh.matrixWorld;
  const nm = new Matrix3().getNormalMatrix(m as Matrix4);
  const P: number[] = [];
  const N: number[] = [];
  const U: number[] = [];
  const v3 = [new Vector3(), new Vector3(), new Vector3()];
  const n3 = [new Vector3(), new Vector3(), new Vector3()];
  for (const t of taken) {
    const ids = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
    ids.forEach((i, k) => {
      v3[k]!.fromBufferAttribute(pos, i).applyMatrix4(m);
      if (nor) n3[k]!.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
    });
    const face = new Vector3().subVectors(v3[1]!, v3[0]!).cross(new Vector3().subVectors(v3[2]!, v3[0]!)).normalize();
    for (let k = 0; k < 3; k++) {
      const p = v3[k]!;
      const n = nor ? n3[k]! : face;
      P.push(p.x, p.y, p.z);
      N.push(n.x, n.y, n.z);
      if (col) Cl.push(col.getX(ids[k]!), col.getY(ids[k]!), col.getZ(ids[k]!));
      if (uvMode.mode === "keep") {
        const s = uvMode.unit / tile;
        U.push((uv ? uv.getX(ids[k]!) : 0) * s, (uv ? uv.getY(ids[k]!) : 0) * s);
      } else {
        const [u, v] = boxUv(p.x, p.y, p.z, face.x, face.y, face.z, tile);
        U.push(u, v);
      }
    }
  }
  const out = new BufferGeometry();
  out.setAttribute("position", new Float32BufferAttribute(P, 3));
  out.setAttribute("normal", new Float32BufferAttribute(N, 3));
  out.setAttribute("uv", new Float32BufferAttribute(U, 2));
  if (col) out.setAttribute("color", new Float32BufferAttribute(Cl, 3));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return { geometry: out, triangles: taken.length };
}

/** Several taken-face geometries (one per village cell) as one (the attributes they all have). */
export function mergeTaken(parts: readonly BufferGeometry[]): BufferGeometry {
  if (parts.length === 1) return parts[0]!;
  const out = new BufferGeometry();
  const names = ["position", "normal", "uv", "color"].filter((n) => parts.every((p) => p.getAttribute(n)));
  for (const n of names) {
    const size = parts[0]!.getAttribute(n).itemSize;
    const arr = new Float32Array(parts.reduce((t, p) => t + p.getAttribute(n).count * size, 0));
    let at = 0;
    for (const p of parts) {
      const src = p.getAttribute(n).array as ArrayLike<number>;
      arr.set(src, at);
      at += src.length;
    }
    out.setAttribute(n, new Float32BufferAttribute(arr, size));
  }
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

export interface FaceSplit {
  rule: FaceRule;
  mesh: Mesh;
  original: BufferGeometry;
  trimmed: BufferGeometry;
  taken: number[];
}

/** Every (mesh, rule) pair of the root with at least one face to take. Only meshes whose first material is the rule's. */
export function findSplits(root: Object3D, rules: readonly FaceRule[] = DRESS_RULES): FaceSplit[] {
  root.updateWorldMatrix(true, true);
  const out: FaceSplit[] = [];
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || (o as { isInstancedMesh?: boolean }).isInstancedMesh) return;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!mat) return;
    for (const rule of rules) {
      if (mat.name !== rule.material) continue;
      if (rule.mesh && !rule.mesh.test(mesh.name)) continue;
      const taken = selectFaces(mesh, rule);
      if (taken.length) out.push({ rule, mesh, original: mesh.geometry, trimmed: mesh.geometry, taken });
    }
  });
  return out;
}

// ─────────────────────────────── the memorial's blank walls: pilasters, plinth, cornice ───────────────────────────────

/** An axis-aligned box (minX, minY, minZ, maxX, maxY, maxZ), world metres. */
export type TrimBox = readonly [number, number, number, number, number, number];

/** The memorial's shell (village.glb): outer walls x -10 / 10, back z -68, front z -52 (the entrance: left as it is), 0.15 .. 6.2 m. */
export const MEMORIAL_SHELL = { x0: -10, x1: 10, zb: -68, zf: -52, y0: 0.15, y1: 6.2 } as const;

/**
 * #13 exteriors (2026-11-27): the memorial's sides and back were 6 m of blank render over 16 and 20 m (a flat box from the plaza's
 * paths). They get a stone order of their own, like a civic hall's: a flamed-granite plinth all round the three walls, light ashlar
 * pilasters at every corner and every 4 m between, and a projecting ashlar cornice over the parapet. Boxes only (the walls keep their
 * own faces): `granite` the plinth, `ashlar` the pilasters and the cornice.
 */
export function memorialTrimBoxes(): { granite: TrimBox[]; ashlar: TrimBox[]; panel: TrimBox[] } {
  const { x0, x1, zb, zf, y0, y1 } = MEMORIAL_SHELL;
  const P = 0.12; // pilasters' projection
  const W = 0.7; // pilasters' width
  const plinthTop = 0.75;
  const corniceBot = 5.62;
  const granite: TrimBox[] = [
    [x0 - 0.08, y0 - 0.1, zb - 0.08, x0, plinthTop, zf], // west
    [x1, y0 - 0.1, zb - 0.08, x1 + 0.08, plinthTop, zf], // east
    [x0, y0 - 0.1, zb - 0.08, x1, plinthTop, zb], // back (the side bands turn its corners)
  ];
  const ashlar: TrimBox[] = [
    // the cornice: one band over each of the three walls (the side bands turn the back corners)
    [x0 - 0.16, corniceBot, zb - 0.16, x0, y1 + 0.12, zf],
    [x1, corniceBot, zb - 0.16, x1 + 0.16, y1 + 0.12, zf],
    [x0, corniceBot, zb - 0.16, x1, y1 + 0.12, zb],
  ];
  // the back corners: one pilaster wrapping each
  for (const sx of [-1, 1]) {
    const xa = sx < 0 ? x0 - P : x1 - W + P;
    ashlar.push([xa, plinthTop, zb - P, xa + W, corniceBot, zb - P + W]);
  }
  // the front corners of the side walls (the entrance front keeps its own)
  ashlar.push([x0 - P, plinthTop, zf - W, x0, corniceBot, zf]);
  ashlar.push([x1, plinthTop, zf - W, x1 + P, corniceBot, zf]);
  // between: every 4 m on the sides (z -64, -60, -56) and on the back (x -6, -2, 2, 6)
  for (const z of [-64, -60, -56]) {
    ashlar.push([x0 - P, plinthTop, z - W / 2, x0, corniceBot, z + W / 2]);
    ashlar.push([x1, plinthTop, z - W / 2, x1 + P, corniceBot, z + W / 2]);
  }
  for (const x of [-6, -2, 2, 6]) ashlar.push([x - W / 2, plinthTop, zb - P, x + W / 2, corniceBot, zb]);
  // round 2: a blind window in every bay (MEMORIAL_BLIND)
  const panel: TrimBox[] = [];
  for (const b of memorialBlindWindows()) {
    panel.push(...b.granite);
    ashlar.push(...b.ashlar);
  }
  return { granite, ashlar, panel };
}

/**
 * #13 exteriors round 2 (owner 2026-11-27): the render between the pilasters was still blank. Every bay of the sides and the back gets a
 * BLIND WINDOW in the stone order's calm language (no glass: the hall's rooms are behind): an ashlar surround standing off the render, a
 * projecting sill and a head, and inside them a recessed panel of the plinth's honed grey granite, so the bay reads as a tall window
 * opening filled with stone (`trimPanel`: pale honed granite). Sizes in m.
 */
export const MEMORIAL_BLIND = Object.freeze({ width: 1.4, foot: 1.62, head: 4.86, surround: 0.15, proud: 0.075, panelProud: 0.018, sill: 0.12, sillOut: 0.13, headH: 0.16, headOut: 0.1 });

/** The bays' centres: along each side wall (z) and along the back (x). */
export const MEMORIAL_BAYS = Object.freeze({ side: [-65.9, -62, -58, -54.2], back: [-7.9, -4, 0, 4, 7.9] });

/** Each blind window's boxes: its granite panel, its ashlar surround, sill and head. */
export function memorialBlindWindows(): Array<{ granite: TrimBox[]; ashlar: TrimBox[] }> {
  const { x0, x1, zb } = MEMORIAL_SHELL;
  const B = MEMORIAL_BLIND;
  const out: Array<{ granite: TrimBox[]; ashlar: TrimBox[] }> = [];
  const hw = B.width / 2;
  const s = B.surround;
  // one window on a wall: u along the wall, the wall's plane at w0 and its outward sign; (u, y, depth) -> a box
  const make = (box: (u0: number, u1: number, y0: number, y1: number, d0: number, d1: number) => TrimBox, c: number) => {
    const granite: TrimBox[] = [box(c - hw, c + hw, B.foot, B.head, 0, B.panelProud)];
    const ashlar: TrimBox[] = [
      box(c - hw - s, c - hw, B.foot, B.head, 0, B.proud), // jambs
      box(c + hw, c + hw + s, B.foot, B.head, 0, B.proud),
      box(c - hw - s - 0.08, c + hw + s + 0.08, B.foot - B.sill, B.foot, 0, B.sillOut), // the sill
      box(c - hw - s - 0.06, c + hw + s + 0.06, B.head, B.head + B.headH, 0, B.headOut), // the head
    ];
    out.push({ granite, ashlar });
  };
  for (const z of MEMORIAL_BAYS.side) {
    make((u0, u1, y0, y1, d0, d1) => [x0 - d1, y0, u0, x0 - d0, y1, u1], z);
    make((u0, u1, y0, y1, d0, d1) => [x1 + d0, y0, u0, x1 + d1, y1, u1], z);
  }
  for (const x of MEMORIAL_BAYS.back) make((u0, u1, y0, y1, d0, d1) => [u0, y0, zb - d1, u1, y1, zb - d0], x);
  return out;
}

/** Boxes as one lit-surface geometry (no bottoms; planar UVs in metres / tile, as `boxUv`). */
export function trimGeometry(boxes: readonly TrimBox[], tile: number): BufferGeometry {
  const P: number[] = [];
  const N: number[] = [];
  const U: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], n: [number, number, number]) => {
    for (const p of [a, b, c, a, c, d]) {
      P.push(p[0]!, p[1]!, p[2]!);
      N.push(n[0], n[1], n[2]);
      const [u, v] = boxUv(p[0]!, p[1]!, p[2]!, n[0], n[1], n[2], tile);
      U.push(u, v);
    }
  };
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new Float32BufferAttribute(N, 3));
  g.setAttribute("uv", new Float32BufferAttribute(U, 2));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}
