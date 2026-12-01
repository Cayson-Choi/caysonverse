/**
 * A ride's built meshes in a form that can cross from the rides' worker (rideBuildWorker.ts) to the page: the attributes' arrays
 * (transferred, not copied), the material's key, the placement. `packMeshes` in the worker, `unpackMeshes` on the page.
 */
import { BufferAttribute, BufferGeometry, Mesh, type Material, type TypedArray } from "three";
import { buildDropTower, type Build as DropBuild, type K as DropKey } from "./dropTowerBuild";
import { buildMoonBoat, moonLeatherPixels, type BoatBuild, type LeatherPixels, type MatKey, type V3 } from "./moonBoatBuild";

interface PackedAttr {
  array: TypedArray;
  itemSize: number;
  normalized: boolean;
}
export interface PackedMesh {
  key: string;
  attrs: Record<string, PackedAttr>;
  index: PackedAttr | null;
  matrix: number[];
  castShadow: boolean;
  receiveShadow: boolean;
}

/** Stand-ins for the materials while building: the key is all the packing needs. */
function keyMats<K extends string>(): Record<K, Material> {
  const made = new Map<string, Material>();
  return new Proxy({} as Record<K, Material>, {
    get: (_, key) => {
      const k = String(key);
      let m = made.get(k);
      if (!m) made.set(k, (m = { name: k } as Material));
      return m;
    },
  });
}

const pack = (a: BufferAttribute): PackedAttr => ({ array: a.array, itemSize: a.itemSize, normalized: a.normalized });
export function packMeshes(list: readonly Mesh[]): PackedMesh[] {
  return list.map((m) => {
    m.updateMatrix();
    const g = m.geometry;
    const attrs: Record<string, PackedAttr> = {};
    for (const [n, a] of Object.entries(g.attributes)) attrs[n] = pack(a as BufferAttribute);
    return { key: (m.material as Material).name, attrs, index: g.index ? pack(g.index) : null, matrix: m.matrix.toArray(), castShadow: m.castShadow, receiveShadow: m.receiveShadow };
  });
}
export function unpackMeshes(list: readonly PackedMesh[], mats: Record<string, Material>): Mesh[] {
  return list.map((p) => {
    const g = new BufferGeometry();
    for (const [n, a] of Object.entries(p.attrs)) g.setAttribute(n, new BufferAttribute(a.array, a.itemSize, a.normalized));
    if (p.index) g.setIndex(new BufferAttribute(p.index.array, 1));
    const m = new Mesh(g, mats[p.key]);
    m.matrix.fromArray(p.matrix);
    m.matrix.decompose(m.position, m.quaternion, m.scale);
    m.castShadow = p.castShadow;
    m.receiveShadow = p.receiveShadow;
    return m;
  });
}

export interface PackedMoon {
  boat: PackedMesh[];
  frame: PackedMesh[];
  boatBulbs: V3[];
  frameBulbs: V3[];
  stars: BoatBuild["stars"];
  leather: LeatherPixels;
}
export interface PackedDrop {
  tower: PackedMesh[];
  car: PackedMesh[];
  harness: PackedMesh[];
  towerBulbs: V3[];
  carBulbs: V3[];
}
export interface RideBuilds {
  moon: PackedMoon;
  drop: PackedDrop;
}

export function packMoon(): PackedMoon {
  const b = buildMoonBoat(keyMats<MatKey>());
  return { boat: packMeshes(b.boat), frame: packMeshes(b.frame), boatBulbs: b.boatBulbs, frameBulbs: b.frameBulbs, stars: b.stars, leather: moonLeatherPixels() };
}
export function packDrop(): PackedDrop {
  const b = buildDropTower(keyMats<DropKey>());
  return { tower: packMeshes(b.tower), car: packMeshes(b.car), harness: packMeshes(b.harness), towerBulbs: b.towerBulbs, carBulbs: b.carBulbs };
}
export const buildRides = (): RideBuilds => ({ moon: packMoon(), drop: packDrop() });

export function rideTransfers(r: RideBuilds): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>([r.moon.leather.col.buffer, r.moon.leather.nrm.buffer]);
  for (const m of [...r.moon.boat, ...r.moon.frame, ...r.drop.tower, ...r.drop.car, ...r.drop.harness])
    for (const a of [...Object.values(m.attrs), ...(m.index ? [m.index] : [])]) out.add(a.array.buffer as ArrayBuffer);
  return [...out];
}

export const moonBoatFrom = (p: PackedMoon, mats: Record<MatKey, Material>): BoatBuild => ({ ...p, boat: unpackMeshes(p.boat, mats), frame: unpackMeshes(p.frame, mats) });
export const dropTowerFrom = (p: PackedDrop, mats: Record<DropKey, Material>): DropBuild => ({ ...p, tower: unpackMeshes(p.tower, mats), car: unpackMeshes(p.car, mats), harness: unpackMeshes(p.harness, mats) });
