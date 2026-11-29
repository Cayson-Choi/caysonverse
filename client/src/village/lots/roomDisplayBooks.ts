import { BoxGeometry, BufferAttribute, Matrix4, Vector3, type BufferGeometry, type Mesh, type Object3D } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * The classroom's face-out picture books (sweep 2026-11-28: on the reading shelf under the side windows the red, teal and navy books
 * stood upright on their bottom edges with nothing holding them, their covers turned to the side, like cards balanced on edge).
 * Each book is turned to show its cover to the room and leant back on a small oak book stand — a foot, a front lip the book's lower
 * edge rests against, a back rest and a kick leg, like a real display stand on a school reading shelf. The book keeps its own
 * triangles (moved, not redrawn); the stands are merged into the room's oak mesh: no draw added, 48 triangles a stand.
 */

/** A face-out book in its room's frame: the box its triangles lie in (x0, x1, y0, y1, z0, z1, m). */
export interface DisplayBook {
  box: readonly [number, number, number, number, number, number];
  /** Where its stand stands (room frame x, z): the foot's front edge. */
  at: readonly [number, number];
}

/** The reading shelf (14.95..15.35 x, top 0.86): three books, each 0.22 wide, 0.27 tall, 12 mm thick (school_room_kit.reading_corner). */
export const DISPLAY_BOOKS: Readonly<Record<string, { books: readonly DisplayBook[]; top: number; oak: string }>> = {
  lot_school_class: {
    top: 0.86,
    oak: "LM_school_oak",
    books: [3.7, 4.7, 5.8].map((zc) => ({ box: [14.97, 15.23, 0.855, 1.14, zc - 0.125, zc - 0.085] as const, at: [15.07, zc] as const })),
  },
};

/** How far a book leans back on its stand (rad). */
export const BOOK_LEAN = (15 * Math.PI) / 180;

const v = new Vector3();

/** Room-frame position of a mesh's vertex (its world position less the room's origin). */
function roomPoint(mesh: Mesh, i: number, origin: { x: number; z: number }, out: Vector3): Vector3 {
  out.fromBufferAttribute(mesh.geometry.getAttribute("position") as BufferAttribute, i).applyMatrix4(mesh.matrixWorld);
  out.x -= origin.x;
  out.z -= origin.z;
  return out;
}

/** The stand's boxes (room frame) for a book standing at `at` (front edge of the foot), leaning `lean` back, on a shelf top `top`. */
export function standBoxes(at: readonly [number, number], top: number, lean = BOOK_LEAN): Matrix4[] {
  const [fx, cz] = at;
  const boxes: Matrix4[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, rotZ = 0) =>
    boxes.push(new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationZ(rotZ)).multiply(new Matrix4().makeScale(w, h, d)));
  // the foot: a 12 cm x 14 cm oak plate, 8 mm thick
  box(0.12, 0.008, 0.14, fx + 0.06, top + 0.004, cz);
  // the front lip the book's lower edge rests against
  box(0.012, 0.026, 0.16, fx + 0.006, top + 0.013, cz);
  // the back rest: a slat behind the book at its lean, 18 cm up the slope
  const bx = fx + 0.012 + 0.012 + 0.005;
  const rest = 0.18;
  box(0.008, rest, 0.07, bx + Math.sin(lean) * rest * 0.5 + 0.004, top + 0.008 + Math.cos(lean) * rest * 0.5, cz, -lean);
  // the kick leg from the rest's top down to the foot's back
  const tx = bx + Math.sin(lean) * rest + 0.004, ty = top + 0.008 + Math.cos(lean) * rest;
  const kx = fx + 0.115, ky = top + 0.008;
  const len = Math.hypot(tx - kx, ty - ky);
  box(0.01, len, 0.03, (tx + kx) / 2, (ty + ky) / 2, cz, Math.atan2(kx - tx, ty - ky));
  return boxes;
}

/** The most an integer type holds (a normalized attribute's 1.0). */
function typeMax(a: ArrayLike<number>): number {
  if (a instanceof Uint8Array || a instanceof Uint8ClampedArray) return 255;
  if (a instanceof Int8Array) return 127;
  if (a instanceof Uint16Array) return 65535;
  if (a instanceof Int16Array) return 32767;
  return 1;
}

/** An attribute of `n` items like `like` (its array type and normalisation), filled from float values. */
function attributeLike(like: BufferAttribute, n: number, value: (i: number, k: number) => number): BufferAttribute {
  const Ctor = (like.array as unknown as { constructor: new (n: number) => Float32Array }).constructor;
  const a = new Ctor(n * like.itemSize);
  const max = like.normalized ? typeMax(like.array) : 1;
  for (let i = 0; i < n; i++) for (let k = 0; k < like.itemSize; k++) a[i * like.itemSize + k] = max === 1 ? value(i, k) : Math.round(Math.max(-1, Math.min(1, value(i, k))) * max);
  return new BufferAttribute(a, like.itemSize, like.normalized);
}

/** The stands as one geometry in the oak mesh's local frame, with its attributes (colour from `colour`). */
function standGeometry(list: Matrix4[], toLocal: Matrix4, like: BufferGeometry, colour: number[]): BufferGeometry {
  const parts = list.map((m) => {
    const b = new BoxGeometry(1, 1, 1);
    b.applyMatrix4(m);
    b.applyMatrix4(toLocal);
    const n = b.getAttribute("position").count;
    const out = new BoxGeometry(1, 1, 1);
    for (const name of Object.keys(out.attributes)) out.deleteAttribute(name);
    out.setIndex(b.getIndex());
    for (const [name, la] of Object.entries(like.attributes)) {
      const l = la as BufferAttribute;
      const own = b.getAttribute(name) as BufferAttribute | undefined;
      // (the oak set's metre tiling: a box's 0..1 face UVs read as a few centimetres of grain)
      if (name === "color") out.setAttribute(name, attributeLike(l, n, (_i, k) => colour[k] ?? 1));
      else if (own) out.setAttribute(name, attributeLike(l, n, (i, k) => own.getComponent(i, k) * (name === "uv" ? 0.15 : 1)));
      else out.setAttribute(name, attributeLike(l, n, () => 0));
    }
    b.dispose();
    return out;
  });
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return g;
}

/**
 * Turn a room's face-out books to the room and stand each on its stand. `origin`: the room frame's origin in the model's frame.
 * Returns how many books were moved (0: the room has none, or its model changed and nothing matched).
 */
export function standDisplayBooks(scene: Object3D, unit: string, origin: { x: number; z: number }): number {
  const spec = DISPLAY_BOOKS[unit];
  if (!spec) return 0;
  scene.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  scene.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh && !(m as { isInstancedMesh?: boolean }).isInstancedMesh && m.geometry.getAttribute("position")) meshes.push(m);
  });
  let moved = 0;
  const stands: Matrix4[] = [];
  for (const book of spec.books) {
    const [x0, x1, y0, y1, z0, z1] = book.box;
    const inside = (p: Vector3) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && p.z >= z0 && p.z <= z1;
    // the book's vertices (every triangle wholly inside its box), mesh by mesh
    const hits: Array<{ mesh: Mesh; verts: number[] }> = [];
    let lo = new Vector3(Infinity, Infinity, Infinity);
    let hi = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const mesh of meshes) {
      const g = mesh.geometry;
      const idx = g.getIndex();
      const n = idx ? idx.count : g.getAttribute("position").count;
      const set = new Set<number>();
      for (let t = 0; t + 2 < n; t += 3) {
        const ids = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
        if (ids.every((i) => inside(roomPoint(mesh, i, origin, v)))) for (const i of ids) set.add(i);
      }
      if (!set.size) continue;
      for (const i of set) {
        roomPoint(mesh, i, origin, v);
        lo = lo.min(v);
        hi = hi.max(v);
      }
      hits.push({ mesh, verts: [...set] });
    }
    if (!hits.length) continue;
    // about the book's bottom middle: turned a quarter (its front cover, +z, to the room, -x), leant back, set on the stand's lip
    const pivot = new Vector3((lo.x + hi.x) / 2, lo.y, (lo.z + hi.z) / 2);
    const thick = hi.z - lo.z;
    const place = new Matrix4()
      .makeTranslation(book.at[0] + 0.012 + thick / 2 + Math.sin(BOOK_LEAN) * 0.004, spec.top + 0.008, book.at[1])
      .multiply(new Matrix4().makeRotationZ(-BOOK_LEAN))
      .multiply(new Matrix4().makeRotationY(-Math.PI / 2))
      .multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    for (const { mesh, verts } of hits) {
      const g = mesh.geometry;
      const pos = g.getAttribute("position") as BufferAttribute;
      const nor = g.getAttribute("normal") as BufferAttribute | undefined;
      // room frame ↔ the mesh's local frame
      const toRoom = new Matrix4().makeTranslation(-origin.x, 0, -origin.z).multiply(mesh.matrixWorld);
      const full = new Matrix4().copy(toRoom).invert().multiply(place).multiply(toRoom);
      const nfull = new Matrix4().extractRotation(full);
      const n = new Vector3();
      for (const i of verts) {
        v.fromBufferAttribute(pos, i).applyMatrix4(full);
        pos.setXYZ(i, v.x, v.y, v.z);
        if (nor) {
          n.fromBufferAttribute(nor, i).applyMatrix4(nfull).normalize();
          nor.setXYZ(i, n.x, n.y, n.z);
        }
      }
      pos.needsUpdate = true;
      if (nor) nor.needsUpdate = true;
      g.computeBoundingBox();
      g.computeBoundingSphere();
    }
    stands.push(...standBoxes(book.at, spec.top));
    moved++;
  }
  if (!moved) return 0;
  // the stands into the room's oak mesh (its colour: the shelf top's)
  const oak = meshes.find((m) => !Array.isArray(m.material) && m.material.name === spec.oak && !m.geometry.getAttribute("uv1"));
  if (oak) {
    const g = oak.geometry;
    const col = g.getAttribute("color");
    let colour = [0.75, 0.55, 0.35, 1];
    if (col) {
      // the vertex of the oak nearest the shelf's top middle
      let best = Infinity;
      const b0 = spec.books[0]!.box;
      for (let i = 0; i < col.count; i++) {
        roomPoint(oak, i, origin, v);
        const d = Math.hypot(v.x - (b0[0] + b0[1]) / 2, v.y - spec.top, v.z - b0[4]);
        if (d < best) {
          best = d;
          colour = [0, 1, 2, 3].slice(0, col.itemSize).map((k) => col.getComponent(i, k));
        }
      }
    }
    const toLocal = new Matrix4().makeTranslation(-origin.x, 0, -origin.z).multiply(oak.matrixWorld).invert();
    const add = standGeometry(stands, toLocal, g, colour);
    const merged = add ? mergeGeometries([g, add], false) : null;
    if (merged) {
      oak.geometry = merged;
      g.dispose();
    }
    add?.dispose();
  }
  return moved;
}
