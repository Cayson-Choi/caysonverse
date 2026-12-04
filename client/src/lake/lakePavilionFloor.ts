import { BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, Vector3, type Object3D } from "three";

/**
 * The lake pavilion's floor (lake_structures.glb `lake_pavilion`, texture roadmap track 2, 2026-12-04): its boards are modelled 6 m
 * long with real 1 cm gaps, lying on the lawn. Seen at a slant, each gap showed a board's long side, whose light-map texels (a 1 cm
 * strip) bleed from their neighbours: bright green lines across the floor by day, orange ones at night. Here those long sides go and a
 * dark underlay inside the boards' thickness (the void under a raised floor) shows in the gaps instead; the tops, the board ends, the
 * benches, posts and roof stay as modelled.
 */
export const LAKE_PAVILION_FLOOR = Object.freeze({
  /** The floor's boards: the pavilion's wood faces no higher than this (m; the floor top is 0.05, the benches start at 0.17). */
  top: 0.06,
  /** How far above the boards' bottom the underlay lies (inside their 5 cm, clear of the lawn under them). */
  lift: 0.012,
  /** The void's colour (sRGB): dark, a touch warm. */
  colour: 0x17120e,
  /** A board's long side: a vertical face at least this long (m; the boards' ends are 0.15 wide). */
  longSide: 1,
  /**
   * How far the underlay reaches past the boards (m): under the 9 cm strip between the last board and the floor's stone rim (the rim is
   * 8 cm wide and 7 cm high round the boards, so the underlay's edge stays inside it).
   */
  margin: 0.08,
});

/** The floor boards' box (world): the pavilion's wood triangles lying wholly at or below `top`; null if there are none. */
export function lakePavilionFloorBox(root: Object3D): { min: Vector3; max: Vector3 } | null {
  root.updateWorldMatrix(true, true);
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  const v = [new Vector3(), new Vector3(), new Vector3()];
  let found = false;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !/^lake_pavilion/.test(mesh.name)) return;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!mat || !/M_lake_wood$/.test(mat.name)) return;
    const pos = mesh.geometry.getAttribute("position");
    const idx = mesh.geometry.index;
    const n = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < n; t += 3) {
      for (let k = 0; k < 3; k++) v[k]!.fromBufferAttribute(pos, idx ? idx.getX(t + k) : t + k).applyMatrix4(mesh.matrixWorld);
      if (v.some((p) => p.y > LAKE_PAVILION_FLOOR.top)) continue;
      for (const p of v) {
        min.min(p);
        max.max(p);
      }
      found = true;
    }
  });
  return found ? { min, max } : null;
}

/** One material for every clone (never disposed: a few bytes). */
let underlayMaterial: MeshBasicMaterial | null = null;

/**
 * Add the underlay under the lake pavilion's floor boards (see the module) to `root`; returns it (null: no pavilion floor). Its geometry
 * is the caller's to dispose (prepareLakeStructures puts it in `own`).
 */
export function underlayLakePavilion(root: Object3D): Mesh | null {
  const box = lakePavilionFloorBox(root);
  if (!box) return null;
  const y = box.min.y + LAKE_PAVILION_FLOOR.lift;
  const e = LAKE_PAVILION_FLOOR.margin;
  const corners = [
    new Vector3(box.min.x - e, y, box.min.z - e),
    new Vector3(box.min.x - e, y, box.max.z + e),
    new Vector3(box.max.x + e, y, box.max.z + e),
    new Vector3(box.max.x + e, y, box.min.z - e),
  ].map((p) => root.worldToLocal(p));
  const g = new BufferGeometry();
  // two triangles facing up (counter-clockwise seen from above)
  g.setAttribute("position", new Float32BufferAttribute([0, 1, 2, 0, 2, 3].flatMap((i) => corners[i]!.toArray()), 3));
  g.setAttribute("normal", new Float32BufferAttribute(new Array(18).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.computeBoundingSphere();
  underlayMaterial ??= new MeshBasicMaterial({ name: "M_lake_pavilion_underlay", color: LAKE_PAVILION_FLOOR.colour });
  const m = new Mesh(g, underlayMaterial);
  m.name = "lake_pavilion_underlay";
  m.castShadow = false;
  m.receiveShadow = false;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  root.add(m);
  return m;
}

/**
 * Drop the floor boards' long sides (see the module) from the pavilion's wood mesh(es): each gets its own copy of the geometry with
 * those triangles left out of its index (the cached glTF's stays as it is). Returns the new geometries (the caller disposes them) and
 * how many triangles went.
 */
export function openLakePavilionGaps(root: Object3D): { geometries: BufferGeometry[]; dropped: number } {
  root.updateWorldMatrix(true, true);
  const geometries: BufferGeometry[] = [];
  let dropped = 0;
  const v = [new Vector3(), new Vector3(), new Vector3()];
  const e1 = new Vector3();
  const e2 = new Vector3();
  const meshes: Mesh[] = [];
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !/^lake_pavilion/.test(mesh.name)) return;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (mat && /M_lake_wood$/.test(mat.name)) meshes.push(mesh);
  });
  for (const mesh of meshes) {
    const src = mesh.geometry;
    const pos = src.getAttribute("position");
    const idx = src.index;
    const n = idx ? idx.count : pos.count;
    const keep: number[] = [];
    let gone = 0;
    for (let t = 0; t + 2 < n; t += 3) {
      const ids = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
      for (let k = 0; k < 3; k++) v[k]!.fromBufferAttribute(pos, ids[k]!).applyMatrix4(mesh.matrixWorld);
      const low = v.every((p) => p.y <= LAKE_PAVILION_FLOOR.top);
      const nrm = e1.subVectors(v[1]!, v[0]!).cross(e2.subVectors(v[2]!, v[0]!));
      const upright = Math.abs(nrm.y) < 0.2 * nrm.length();
      const span = Math.max(Math.abs(v[0]!.x - v[1]!.x), Math.abs(v[0]!.x - v[2]!.x), Math.abs(v[1]!.x - v[2]!.x), Math.abs(v[0]!.z - v[1]!.z), Math.abs(v[0]!.z - v[2]!.z), Math.abs(v[1]!.z - v[2]!.z));
      if (low && upright && span >= LAKE_PAVILION_FLOOR.longSide) gone++;
      else keep.push(...ids);
    }
    if (!gone) continue;
    const g = src.clone();
    g.setIndex(keep);
    mesh.geometry = g;
    geometries.push(g);
    dropped += gone;
  }
  return { geometries, dropped };
}
