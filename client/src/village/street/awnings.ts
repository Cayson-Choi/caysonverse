// The village's two striped awnings as real canvas awnings (texture roadmap phase 2, row 8): the flower kiosk's (one, over its
// counter) and the café's (three, over its windows and door). They were baked into the village model as two flat quads each (a
// slope and a straight valance, one atlas cell of 16 teal and cream stripes stretched over 3-4 m), with no frame. Now each is a
// fixed-frame shop awning: the canvas (woven-in block stripes, about 23 cm, an odd count so both ends are teal) over a charcoal
// powder-coated frame (wall rail, front bar, side arms and rafters), a scalloped valance with its hemmed edge, the panels' seams
// where the 1.2 m cloth widths are joined: street/canvasCloth.ts draws the weave, the seams, the hem and the sun through the cloth.
//
// The baked quads, and the café's old side brackets that stood over the new canvas, are taken out of the village clone (found by place
// and by their atlas cell, as streetTrim.ts finds the old posts): the clone's geometry is never edited in place (a copy with a new
// index), `restore()` puts it back.

import { BufferGeometry, Uint16BufferAttribute, Uint32BufferAttribute, Vector3, type BufferAttribute, type Material, type Mesh, type Object3D } from "three";
import { MATTE, MeshBuilder, lin, type V3 } from "../cafe/meshBuilder";
import { ClothRecords } from "./clothRecords";
import { TRIM_KEEP_FROM } from "./streetTrim";

/** One awning on a wall facing -x: its canopy from the wall (`back`, x and y) to the front edge, the valance under the front. */
export interface Awning {
  id: string;
  back: { x: number; y: number };
  front: { x: number; y: number };
  /** The valance's depth at its deepest (the baked one's: m). */
  valance: number;
  z0: number;
  z1: number;
}

/** From the village model (art/village bake; probed 2026-12-04: village_lm_21_5, LM_atlas, the cell u 0.625-0.75, v 0.25-0.375). */
export const AWNINGS: readonly Awning[] = [
  { id: "kiosk", back: { x: 48, y: 2.95 }, front: { x: 46.6, y: 2.55 }, valance: 0.28, z0: -5.45, z1: -2.25 },
  { id: "cafe-south", back: { x: 46.55, y: 3.8 }, front: { x: 44.95, y: 3.4 }, valance: 0.28, z0: -20.6, z1: -16.7 },
  { id: "cafe-middle", back: { x: 46.55, y: 3.8 }, front: { x: 44.95, y: 3.4 }, valance: 0.28, z0: -16.6, z1: -13.6 },
  { id: "cafe-north", back: { x: 46.55, y: 3.8 }, front: { x: 44.95, y: 3.4 }, valance: 0.28, z0: -13.5, z1: -9.6 },
];

/** The baked awnings' atlas cell (u0, v0, u1, v1), a hair wider. */
export const AWNING_CELL = [0.62, 0.245, 0.755, 0.38] as const;

/**
 * The old café awnings' side brackets, in another cell (one dark paint texel at u 0.352, v 0.508; probed 2026-12-05 from village.glb,
 * village_lm_21 LM_atlas): a bar 1.07 m long at each end of each café awning, just under the old canopy's top (x 45.53-46.60, y
 * 3.77-3.80, 10 triangles each). The new canopy runs lower at its outer end (3.53 m at x 45.53): they stood up to 0.25 m over the
 * cloth, a second frame. Taken out where its corners are all near the awning's top and at one of its two ends (the same cell's paint
 * elsewhere, the kiosk's sign ledge in the same box, stays).
 */
export const AWNING_BRACKET_CELL = [0.345, 0.5, 0.36, 0.516] as const;
/** A bracket's corners are within this (m) of its awning's top (back.y) and of the awning's end (z0 or z1). */
export const AWNING_BRACKET_REACH = 0.05;

/** The awnings' look: the atlas's own teal and cream (sRGB), the frame's paint, the sizes (m). */
export const AWNING_LOOK = Object.freeze({
  teal: "#2e8d85",
  cream: "#f1e8d8",
  frame: "#34373b",
  /** A block stripe's width, about (an odd count per awning: teal at both ends). */
  stripe: 0.23,
  /** Stripes per cloth width (the 1.2 m bolt): a seam every this many. */
  perPanel: 5,
  /** The canopy's sag at mid slope, the valance's depth at a scallop's edge (its deepest is the baked valance's). */
  sag: 0.012,
  valanceEdge: 0.2,
  /** Tube radii: wall rail, front bar, arms and rafters. */
  rail: 0.018,
  bar: 0.016,
  arm: 0.012,
  /** Rafters at most this far apart (besides the two side arms). */
  rafterGap: 1.3,
  /** The night spill (canvasCloth ClothGlow): the shop's lit window under the canopy, its lamps and the street's on the top and valance. */
  glow: { over: [0.02, 0.013, 0.006] as const, under: [0.07, 0.046, 0.02] as const },
});

/** The stripes across an awning of width `w`: an odd count near `w / stripe`, at least 3. */
export function stripeCount(w: number, stripe: number = AWNING_LOOK.stripe): number {
  let n = Math.max(3, Math.round(w / stripe));
  if (n % 2 === 0) n += w / stripe > n ? 1 : -1;
  return Math.max(3, n);
}

/** The canopy's point at t (0 the wall, 1 the front edge) and z, with the cloth's sag between its rafters. */
function canopyAt(a: Awning, t: number, z: number): V3 {
  const L = AWNING_LOOK;
  return [a.back.x + (a.front.x - a.back.x) * t, a.back.y + (a.front.y - a.back.y) * t - L.sag * Math.sin(Math.PI * t), z];
}

/** The awnings' canvas, valance and frame (world coordinates): vertex colour, normal, `uv1` and `aFab` (canvasCloth.ts). */
export function awningGeometry(list: readonly Awning[] = AWNINGS): BufferGeometry {
  const L = AWNING_LOOK;
  const b = new MeshBuilder();
  const recs = new ClothRecords();
  const teal = lin(L.teal);
  const cream = lin(L.cream);
  const frame = lin(L.frame);
  const up: V3 = [0, 1, 0];
  const out: V3 = [-1, 0, 0];
  for (const a of list) {
    const w = a.z1 - a.z0;
    const n = stripeCount(w);
    const sw = w / n;
    const slope = Math.hypot(a.back.x - a.front.x, a.back.y - a.front.y);
    const scallop = a.valance - L.valanceEdge;
    // along: from z0; the panels' seams every perPanel stripes (and the two side hems)
    const panelOf = (i: number) => Math.floor(i / L.perPanel);
    const panels = Math.ceil(n / L.perPanel);
    const seamL = (p: number) => p * L.perPanel * sw;
    const seamR = (p: number) => (p + 1 === panels ? w : (p + 1) * L.perPanel * sw);
    // a scallop: a half ellipse under each stripe (round at its bottom, square into its neighbours)
    const depthAt = (u: number) => L.valanceEdge + scallop * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2));
    const rows = 4;
    const subs = 6;
    for (let i = 0; i < n; i++) {
      const colour = i % 2 === 0 ? teal : cream;
      const p = panelOf(i);
      const a0 = i * sw;
      const a1 = (i + 1) * sw;
      const fabAt = (along: number, z: number, wv: number): [number, number, number, number] => [along - seamL(p), seamR(p) - along, z, wv];
      // the canopy: wall to front edge (uv1: metres along the awning and down the cloth from the wall)
      for (let r = 0; r < rows; r++) {
        const t0 = r / rows;
        const t1 = (r + 1) / rows;
        const c = (t: number, along: number) => recs.rec([along, t * slope], fabAt(along, (1 - t) * slope, depthAt(0)));
        b.quad(canopyAt(a, t0, a.z0 + a0), canopyAt(a, t1, a.z0 + a0), canopyAt(a, t1, a.z0 + a1), canopyAt(a, t0, a.z0 + a1), colour, MATTE, up, [
          c(t0, a0),
          c(t1, a0),
          c(t1, a1),
          c(t0, a1),
        ]);
      }
      // the valance: one scallop per stripe, hanging from the front edge
      for (let k = 0; k < subs; k++) {
        const u0 = k / subs;
        const u1 = (k + 1) / subs;
        const g0 = a0 + sw * u0;
        const g1 = a0 + sw * u1;
        const d0 = depthAt(u0);
        const d1 = depthAt(u1);
        const top0 = canopyAt(a, 1, a.z0 + g0);
        const top1 = canopyAt(a, 1, a.z0 + g1);
        const v = (along: number, d: number, depth: number) => recs.rec([along, slope + d], fabAt(along, -d, depth));
        b.quad(top0, [top0[0], top0[1] - d0, top0[2]], [top1[0], top1[1] - d1, top1[2]], top1, colour, MATTE, out, [v(g0, 0, d0), v(g0, d0, d0), v(g1, d1, d1), v(g1, 0, d1)]);
      }
    }
    // the frame: the wall rail, the front bar inside the fold, the side arms and the rafters under the cloth
    const under = (t: number, z: number, drop: number): V3 => {
      const q = canopyAt(a, t, z);
      return [q[0], q[1] - drop, q[2]];
    };
    b.tube([under(0, a.z0, 0.02), under(0, a.z1, 0.02)], L.rail, frame, MATTE, 8);
    b.tube([under(1, a.z0 + 0.01, 0.022), under(1, a.z1 - 0.01, 0.022)], L.bar, frame, MATTE, 8);
    const rafters = Math.max(0, Math.ceil(w / L.rafterGap) - 1);
    const arms = [a.z0 + 0.03, ...Array.from({ length: rafters }, (_, k) => a.z0 + (w * (k + 1)) / (rafters + 1)), a.z1 - 0.03];
    for (const z of arms) b.tube([under(0, z, 0.03), under(0.5, z, 0.026), under(1, z, 0.03)], L.arm, frame, MATTE, 6);
  }
  return recs.finish(b.build());
}

// ─────────────────────────────── the baked quads out ───────────────────────────────

/** Meshes never touched (see streetTrim.ts). */
const KEEP = /^(village_sky|village_water|village_backdrop|fountain_moon|col__|light__|seat__|inst__)/;
const va = new Vector3();

function inBox(x: number, y: number, z: number, a: Awning): boolean {
  const m = 0.06;
  return x > a.front.x - m && x < a.back.x + m && z > a.z0 - m && z < a.z1 + m && y > a.front.y - a.valance - m && y < a.back.y + m;
}
const inCell = (u: number, v: number, c: readonly [number, number, number, number]): boolean => u >= c[0] && u <= c[2] && v >= c[1] && v <= c[3];
/** A corner of an old bracket of `a`: in its box, near its top and at one of its ends. */
function atBracket(x: number, y: number, z: number, a: Awning): boolean {
  const r = AWNING_BRACKET_REACH;
  return inBox(x, y, z, a) && y > a.back.y - r && (Math.abs(z - a.z0) < r || Math.abs(z - a.z1) < r);
}

/**
 * A copy of the mesh's geometry without the baked awnings' triangles, or null: the canvas (all three corners in an awning's box and
 * the awnings' atlas cell) and the café's old side brackets (all three in the brackets' cell, at one awning's top and end).
 */
export function withoutAwnings(mesh: Mesh, list: readonly Awning[] = AWNINGS): { geometry: BufferGeometry; removed: number } | null {
  const geo = mesh.geometry;
  const pos = geo.getAttribute("position") as BufferAttribute | undefined;
  const uv = geo.getAttribute("uv") as BufferAttribute | undefined;
  if (!pos || !uv) return null;
  const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Material[];
  if (!mats.some((m) => m.name === "LM_atlas")) return null;
  const index = geo.index;
  const triCount = index ? index.count / 3 : pos.count / 3;
  const get = (t: number, k: number): number => (index ? index.getX(t * 3 + k) : t * 3 + k);
  const groups = geo.groups.length > 0 ? geo.groups : [{ start: 0, count: triCount * 3, materialIndex: 0 }];
  const kept: number[] = [];
  const newGroups: Array<{ start: number; count: number; materialIndex: number }> = [];
  let removed = 0;
  // the triangles another patch built new on the end (streetTrim.ts TRIM_KEEP_FROM) are never taken; the mark moves with what goes
  const keepFrom = (geo.userData[TRIM_KEEP_FROM] as number | undefined) ?? Infinity;
  let removedBefore = 0;
  for (const g of groups) {
    const start = kept.length;
    const atlas = mats[g.materialIndex ?? 0]?.name === "LM_atlas";
    for (let t = g.start / 3; t < (g.start + g.count) / 3; t++) {
      const c = [get(t, 0), get(t, 1), get(t, 2)];
      let drop = false;
      if (atlas && t < keepFrom) {
        // the cell first (cheap), the world places only for a triangle in one
        const canvas = c.every((i) => inCell(uv.getX(i), uv.getY(i), AWNING_CELL));
        const bracket = !canvas && c.every((i) => inCell(uv.getX(i), uv.getY(i), AWNING_BRACKET_CELL));
        if (canvas || bracket) {
          const w = c.map((i) => va.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).toArray() as [number, number, number]);
          drop = canvas
            ? w.every(([x, y, z]) => list.some((a) => inBox(x, y, z, a)))
            : list.some((a) => w.every(([x, y, z]) => atBracket(x, y, z, a)));
        }
      }
      if (drop) {
        removed++;
        removedBefore++;
      } else kept.push(c[0]!, c[1]!, c[2]!);
    }
    newGroups.push({ start, count: kept.length - start, materialIndex: g.materialIndex ?? 0 });
  }
  if (removed === 0) return null;
  const out = new BufferGeometry();
  for (const name of Object.keys(geo.attributes)) out.setAttribute(name, geo.getAttribute(name));
  out.setIndex(pos.count > 65535 ? new Uint32BufferAttribute(kept, 1) : new Uint16BufferAttribute(kept, 1));
  if (geo.groups.length > 0) for (const g of newGroups) out.addGroup(g.start, g.count, g.materialIndex);
  out.boundingSphere = geo.boundingSphere?.clone() ?? null;
  out.boundingBox = geo.boundingBox?.clone() ?? null;
  for (const [k, v] of Object.entries(geo.userData)) out.userData[k] = v;
  if (Number.isFinite(keepFrom)) out.userData[TRIM_KEEP_FROM] = keepFrom - removedBefore;
  return { geometry: out, removed };
}

/** Take the baked awnings out of a village clone. Safe to call twice (the second finds nothing). */
export function trimOldAwnings(root: Object3D, list: readonly Awning[] = AWNINGS): { removed: number; restore(): void } {
  const undo: Array<() => void> = [];
  let removed = 0;
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || (o as { isInstancedMesh?: boolean }).isInstancedMesh || KEEP.test(mesh.name) || !/^village_lm_/.test(mesh.name)) return;
    const t = withoutAwnings(mesh, list);
    if (!t) return;
    const original = mesh.geometry;
    mesh.geometry = t.geometry;
    removed += t.removed;
    undo.push(() => {
      // another patch may have layered its own copy over ours since: leave it to put ours back itself
      if (mesh.geometry !== t.geometry) return;
      mesh.geometry = original;
      t.geometry.dispose();
    });
  });
  return {
    removed,
    restore() {
      for (const u of undo.reverse()) u();
      undo.length = 0;
    },
  };
}
