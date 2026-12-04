import { BufferAttribute, BufferGeometry, Vector3 } from "three";

/**
 * Smooth normals for a ground mesh (the lawns' live sun, blade relief and slope projections read them: lawn.ts).
 *
 * Each corner takes the area-weighted normals of every face that meets at its position, welded by position to the centimetre (across the
 * light map's uv seams and the export's split corners), every face turned up. `smoothing` rounds of averaging each welded point with its
 * neighbours then soften a coarse hill's polygons: the village's west hill is triangles of several metres whose exported normals are
 * split at most of its edges (the live sun drew every facet) and whose plain vertex normals still show each triangle's light as a
 * patch; two rounds spread a corner's normal over its ring, so the light changes smoothly across the slope.
 */
export function groundNormals(g: BufferGeometry, smoothing = 0): Float32Array {
  const pos = g.attributes.position!;
  const idx = g.index;
  const tris = Math.floor((idx ? idx.count : pos.count) / 3);
  // weld: one id per position (centimetres)
  const ids = new Int32Array(pos.count);
  const byKey = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 100)},${Math.round(pos.getY(i) * 100)},${Math.round(pos.getZ(i) * 100)}`;
    let id = byKey.get(k);
    if (id === undefined) byKey.set(k, (id = byKey.size));
    ids[i] = id;
  }
  const n = byKey.size;
  const acc = new Float64Array(n * 3);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const edges: number[] = [];
  for (let t = 0; t < tris; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1).sub(a);
    c.fromBufferAttribute(pos, i2).sub(a);
    const f = b.cross(c);
    if (f.y < 0) f.negate();
    const w0 = ids[i0]!;
    const w1 = ids[i1]!;
    const w2 = ids[i2]!;
    for (const w of [w0, w1, w2]) {
      acc[w * 3] += f.x;
      acc[w * 3 + 1] += f.y;
      acc[w * 3 + 2] += f.z;
    }
    if (smoothing > 0) edges.push(w0, w1, w1, w2, w2, w0);
  }
  const cur = new Float64Array(n * 3);
  const unit = (src: Float64Array, dst: Float64Array) => {
    for (let i = 0; i < n; i++) {
      const x = src[i * 3]!;
      const y = src[i * 3 + 1]!;
      const z = src[i * 3 + 2]!;
      const l = Math.hypot(x, y, z);
      if (l > 0) {
        dst[i * 3] = x / l;
        dst[i * 3 + 1] = y / l;
        dst[i * 3 + 2] = z / l;
      } else {
        dst[i * 3] = 0;
        dst[i * 3 + 1] = 1;
        dst[i * 3 + 2] = 0;
      }
    }
  };
  unit(acc, cur);
  if (smoothing > 0) {
    // each welded point's neighbours (an edge counted from both of its faces weighs twice: the mesh's interior pulls more than a rim)
    for (let r = 0; r < smoothing; r++) {
      const next = cur.slice();
      for (let e = 0; e < edges.length; e += 2) {
        const p = edges[e]!;
        const q = edges[e + 1]!;
        next[p * 3] += cur[q * 3]!;
        next[p * 3 + 1] += cur[q * 3 + 1]!;
        next[p * 3 + 2] += cur[q * 3 + 2]!;
        next[q * 3] += cur[p * 3]!;
        next[q * 3 + 1] += cur[p * 3 + 1]!;
        next[q * 3 + 2] += cur[p * 3 + 2]!;
      }
      unit(next, cur);
    }
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const w = ids[i]!;
    out[i * 3] = cur[w * 3]!;
    out[i * 3 + 1] = cur[w * 3 + 1]!;
    out[i * 3 + 2] = cur[w * 3 + 2]!;
  }
  return out;
}

/**
 * The welded normals made for a source geometry, by smoothing (review 2026-12-04: every prepareVillage welded the village's lawn cells again,
 * a quality switch or each return from the hall). The source geometries are the loader's, never edited; they go with their model.
 */
const madeNormals = new WeakMap<BufferGeometry, Map<number, BufferAttribute>>();

/**
 * A copy of a ground mesh's geometry (attributes shared) with `groundNormals` as its normal: the source model stays as loaded. Disposing the
 * copy frees the shared buffers' GPU side too; three uploads them again if the source is ever drawn. The normal is made once per source and
 * smoothing and shared by every copy (as the other attributes are).
 */
export function withGroundNormals(g: BufferGeometry, smoothing = 0): BufferGeometry {
  const copy = new BufferGeometry();
  copy.name = g.name;
  for (const [name, attr] of Object.entries(g.attributes)) if (name !== "normal") copy.setAttribute(name, attr);
  if (g.index) copy.setIndex(g.index);
  for (const gr of g.groups) copy.addGroup(gr.start, gr.count, gr.materialIndex);
  copy.boundingBox = g.boundingBox?.clone() ?? null;
  copy.boundingSphere = g.boundingSphere?.clone() ?? null;
  copy.userData = { ...g.userData };
  let bySmoothing = madeNormals.get(g);
  if (!bySmoothing) madeNormals.set(g, (bySmoothing = new Map()));
  let normal = bySmoothing.get(smoothing);
  if (!normal) {
    normal = new BufferAttribute(groundNormals(g, smoothing), 3);
    bySmoothing.set(smoothing, normal);
  }
  copy.setAttribute("normal", normal);
  return copy;
}
