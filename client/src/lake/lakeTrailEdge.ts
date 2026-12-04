// The lake trail's worn edge (2026-11-18, the owner's "sticker" of sandy dirt on the grass).
//
// lake.glb's dirt (LM_dirt: the 2.5 m trail from the bus lane to the pier and the fishing office's yard) is one flat mesh whose
// outline is cut hard against the lawn, in one uniform colour. A real footpath is worn from the middle: packed and light in the
// centre, darker and mixed with grass roots toward the edge, and its edge is ragged where the grass thins out. This copy of the
// geometry (the loader's cache owns the original) gets exactly that, with no new draw call and no new texture: the boundary
// vertices are moved a little along the outline's normal (noise, never at the sidewalk's end), and the vertex colour (which the
// light-mapped material multiplies into the albedo) goes from the packed centre to a grass-tinted rim over the outer two rings.

import { BufferAttribute, BufferGeometry, Uint16BufferAttribute, Uint32BufferAttribute } from "three";

/** The rim's colour factor (× the albedo, linear): dirt mixed with grass roots, darker and greener. */
export const RIM_TINT: readonly [number, number, number] = [0.5, 0.64, 0.3];
/** The packed centre's factor (a little lighter than the baked colour). */
export const CENTRE_TINT: readonly [number, number, number] = [1.08, 1.06, 1.0];
/**
 * How far (m) the rim wanders along its normal: noise in [0, +0.32], out over the ground beside it only. Never in: that ground (the lawn,
 * the mud) is cut to the trail's own outline, so a rim pulled inward opened a see-through sliver between the two (review 2026-12-04: the
 * white sliver at the trail's entry beside the 케이슨 낚시터 sign, and 4-15 cm cracks where the gravel meets the mud round the lake).
 */
export const RIM_WANDER: readonly [number, number] = [0, 0.32];
/** The trail's mouth at the sidewalk: vertices nearer than this x (m) keep their place (the paving's curb cuts the dirt there). */
export const MOUTH_X = 40.5;
/**
 * Where the dirt must stop at the ring's sidewalk: the radius (m from the village centre) of the outer face of the flat stone band
 * that edges the walk (village.glb LM_stone, x 38.8..39.0 at z 1). lake.glb's dirt starts at x 38.5, i.e. 0.5 m ON the cobble and across
 * the band (the dirt lies 2-3 cm higher), a tongue of dirt on the paving with hard straight sides.
 */
export const MOUTH_R = 39.02;
/** A vertex this close (m) inside the circle counts as on it (the cut is a chord, a re-cut must not cut again). */
const CUT_SLACK = 0.03;

const hash = (x: number, z: number): number => {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Smooth value noise in [0, 1]. */
export function noise2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash(xi, zi);
  const b = hash(xi + 1, zi);
  const c = hash(xi, zi + 1);
  const d = hash(xi + 1, zi + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

/** A copy of an LM_dirt geometry with the worn edge; `null` when it is not a mesh this can read (no index / no colour). */
export function wornEdges(geo: BufferGeometry): BufferGeometry | null {
  const idx = geo.getIndex();
  const pos = geo.getAttribute("position") as BufferAttribute | undefined;
  const col = geo.getAttribute("color") as BufferAttribute | undefined;
  if (!idx || !pos || !col || col.itemSize < 3) return null;
  const n = pos.count;
  // vertices at one spot (the mesh may split them for its light-map charts) are one point of the outline
  const keyOf = (i: number): string => `${Math.round(pos.getX(i) * 50)},${Math.round(pos.getZ(i) * 50)}`;
  const idOf = new Map<string, number>();
  const rep = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = keyOf(i);
    let r = idOf.get(k);
    if (r === undefined) idOf.set(k, (r = i));
    rep[i] = r;
  }
  const edgeCount = new Map<string, number>();
  // an edge's triangle's third corner: the outline edge's outward side is away from it
  const third = new Map<string, number>();
  const nbr = new Map<number, Set<number>>();
  const link = (a: number, b: number): void => {
    (nbr.get(a) ?? nbr.set(a, new Set()).get(a)!).add(b);
    (nbr.get(b) ?? nbr.set(b, new Set()).get(b)!).add(a);
  };
  for (let t = 0; t < idx.count; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = rep[idx.getX(t + k)];
      const b = rep[idx.getX(t + ((k + 1) % 3))];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
      third.set(key, rep[idx.getX(t + ((k + 2) % 3))]);
      link(a, b);
    }
  }
  // the outline: edges seen once; each boundary vertex's outward normal, the sum of its outline edges' own, each turned away from its
  // triangle's third corner. (Review 2026-12-04: the edges' normals were taken from their corners' index order, half of them pointing in,
  // and a sum of an outward and an inward one runs along the outline: a corner moved along it pulled the dirt's edge in off the lawn's,
  // a see-through sliver by the fishing office's yard.)
  const nx = new Map<number, number>();
  const nz = new Map<number, number>();
  for (const [key, c] of edgeCount) {
    if (c !== 1) continue;
    const [a, b] = key.split("_").map(Number);
    const dx = pos.getX(b) - pos.getX(a);
    const dz = pos.getZ(b) - pos.getZ(a);
    const len = Math.hypot(dx, dz);
    if (len < 1e-9) continue;
    let ex = dz / len;
    let ez = -dx / len;
    const o = third.get(key)!;
    if ((pos.getX(o) - pos.getX(a)) * ex + (pos.getZ(o) - pos.getZ(a)) * ez > 0) {
      ex = -ex;
      ez = -ez;
    }
    for (const v of [a, b]) {
      nx.set(v, (nx.get(v) ?? 0) + ex);
      nz.set(v, (nz.get(v) ?? 0) + ez);
    }
  }
  // a corner whose edges' normals cancel (a spike of the outline) stays where it is
  const outward = new Map<number, [number, number]>();
  for (const v of nx.keys()) {
    const ox = nx.get(v)!;
    const oz = nz.get(v)!;
    const l = Math.hypot(ox, oz);
    outward.set(v, l < 1e-3 ? [0, 0] : [ox / l, oz / l]);
  }
  // rings: 0 on the outline, 1 next to it, ... (breadth first over the mesh's edges)
  const ring = new Map<number, number>();
  let frontier = [...outward.keys()];
  frontier.forEach((v) => ring.set(v, 0));
  for (let h = 1; h <= 3 && frontier.length; h++) {
    const next: number[] = [];
    for (const v of frontier) for (const w of nbr.get(v) ?? []) if (!ring.has(w)) (ring.set(w, h), next.push(w));
    frontier = next;
  }
  const outPos = new Float32Array(pos.array.length);
  outPos.set(pos.array as ArrayLike<number>);
  const outCol = new Float32Array(col.array.length);
  outCol.set(col.array as ArrayLike<number>);
  const P = new BufferAttribute(outPos, pos.itemSize);
  const C = new BufferAttribute(outCol, col.itemSize);
  for (let i = 0; i < n; i++) {
    const r = ring.get(rep[i]) ?? 4;
    const x = pos.getX(i);
    const z = pos.getZ(i);
    // the rim wanders (the representative's normal and noise, so split copies move together)
    const o = outward.get(rep[i]);
    if (o && x > MOUTH_X) {
      const w = RIM_WANDER[0] + (RIM_WANDER[1] - RIM_WANDER[0]) * noise2(pos.getX(rep[i]) * 0.9, pos.getZ(rep[i]) * 0.9);
      P.setXYZ(i, x + o[0] * w, pos.getY(i), z + o[1] * w);
    }
    // worn from the middle: the rim tinted toward grass, the next ring half, the centre light, with a little patchiness
    const t = r >= 3 ? 0 : r === 2 ? 0.2 : r === 1 ? 0.55 : 1; // 1 = rim
    const patch = 0.94 + 0.12 * noise2(x * 0.6 + 11, z * 0.6 - 7);
    for (let c = 0; c < 3; c++) {
      const base = col.getComponent(i, c);
      const centre = CENTRE_TINT[c];
      const rim = RIM_TINT[c];
      C.setComponent(i, c, base * (centre + (rim - centre) * t) * patch);
    }
    if (col.itemSize > 3) C.setComponent(i, 3, col.getComponent(i, 3));
  }
  const out = new BufferGeometry();
  for (const name of Object.keys(geo.attributes)) out.setAttribute(name, geo.getAttribute(name));
  out.setAttribute("position", P);
  out.setAttribute("color", C);
  out.setIndex(idx);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// ───────────────────────────────────────────── the mouth, cut clean ─────────────────────────────────────────────

/**
 * A copy of the trail's geometry with everything nearer the village centre than `r` cut away (triangles clipped exactly on the
 * circle, every attribute interpolated), so the dirt ends flush against the sidewalk's stone band and never lies on the paving.
 * Returns the same geometry when nothing is inside, `null` when it has no index / position.
 */
export function clipAtSidewalk(geo: BufferGeometry, r = MOUTH_R): BufferGeometry | null {
  const idx = geo.getIndex();
  const pos = geo.getAttribute("position") as BufferAttribute | undefined;
  if (!idx || !pos) return null;
  const f = (i: number): number => Math.hypot(pos.getX(i), pos.getZ(i)) - r; // >= 0: kept
  let any = false;
  for (let k = 0; k < idx.count; k++) if (f(idx.getX(k)) < -CUT_SLACK) any = true;
  if (!any) return geo;
  const names = Object.keys(geo.attributes);
  const attrs = names.map((n) => geo.getAttribute(n) as BufferAttribute);
  // new vertices as attribute rows: [source a, source b, t] (a + (b - a) * t)
  const extra: Array<[number, number, number]> = [];
  const cache = new Map<string, number>();
  const cutVertex = (a: number, b: number): number => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const fa = f(a);
    const fb = f(b);
    const t = fa / (fa - fb);
    extra.push([a, b, t]);
    const id = pos.count + extra.length - 1;
    cache.set(key, id);
    return id;
  };
  const out: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const v = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    const keep = v.map((i) => f(i) >= -CUT_SLACK);
    const n = keep.filter(Boolean).length;
    if (n === 3) out.push(...v);
    else if (n === 0) continue;
    else if (n === 1) {
      const k = keep.indexOf(true);
      const a = v[k];
      const b = v[(k + 1) % 3];
      const c = v[(k + 2) % 3];
      out.push(a, cutVertex(a, b), cutVertex(a, c));
    } else {
      const k = keep.indexOf(false);
      const a = v[k]; // the one inside
      const b = v[(k + 1) % 3];
      const c = v[(k + 2) % 3];
      const ab = cutVertex(b, a);
      const ac = cutVertex(c, a);
      out.push(b, c, ac, b, ac, ab);
    }
  }
  const total = pos.count + extra.length;
  const res = new BufferGeometry();
  names.forEach((name, ai) => {
    const src = attrs[ai];
    const arr = new (src.array.constructor as new (n: number) => Float32Array)(total * src.itemSize);
    arr.set(src.array as ArrayLike<number>, 0);
    extra.forEach(([a, b, t], e) => {
      for (let c = 0; c < src.itemSize; c++) {
        const va = src.array[a * src.itemSize + c]!;
        const vb = src.array[b * src.itemSize + c]!;
        arr[(pos.count + e) * src.itemSize + c] = va + (vb - va) * t;
      }
    });
    res.setAttribute(name, new BufferAttribute(arr, src.itemSize, src.normalized));
  });
  res.setIndex(total > 65535 ? new Uint32BufferAttribute(out, 1) : new Uint16BufferAttribute(out, 1));
  res.computeBoundingBox();
  res.computeBoundingSphere();
  return res;
}
