import { BufferGeometry, Float32BufferAttribute, Vector3 } from "three";

const a = new Vector3();
const b = new Vector3();
const c = new Vector3();
const n = new Vector3();

/**
 * A copy of `geometry` (never edited: a loader's cache may own it) without an index, with `uv1` in metres: each triangle projected on
 * the plane its face normal is nearest to (x-y for a face along x, z-y along z, x-z on top). For the street's painted metal: a powder
 * coat's orange peel at its true size on a frame, a pole, a roof, with no hand-made UVs (a seam where two faces' planes differ is
 * a few texels of a millimetre grain: unseen). `scale` turns the positions' units into metres.
 */
export function planarMetreUv1(geometry: BufferGeometry, scale = 1): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const pos = g.getAttribute("position");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i + 2 < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.subVectors(b, a).cross(c.clone().sub(a));
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      const [u, v] = ay >= ax && ay >= az ? [p.x, p.z] : ax >= az ? [p.z, p.y] : [p.x, p.y];
      uv[(i + k) * 2] = u * scale;
      uv[(i + k) * 2 + 1] = v * scale;
    }
  }
  g.setAttribute("uv1", new Float32BufferAttribute(uv, 2));
  return g;
}
