import { Color, Group, InstancedMesh, Matrix4, Object3D, Quaternion, Raycaster, Vector3, type BufferGeometry, type Camera, type Material, type Mesh } from "three";
import { FLAME_BASE_LIFT, FLAME_CARD, makeCandleLook } from "../hallCandleLook";

/**
 * Lit candles in a lot room (owner 2026-11-29, 성당: "성당에 초가 불이 켜져있도록 해"). The B2 kit's flame cards (`M_fire`, the
 * additive `lotroom_fire` shader) are a few centimetres of faint additive colour: on the sunlit limestone they vanished and the
 * candles read as unlit. The memorial hall's candle look (hallCandleLook: a teardrop flame with a white core, a soft warm halo,
 * the wax lit through) takes their place — one instanced card set for every flame of the room (3 draws, no light of its own:
 * the room's flickering fire lamp, `fire__<unit>_light`, already carries the candles' light on the walls).
 *
 * The flames stand where the kit's cards stood: their vertices (of the `fire__` meshes and of the `M_fire` parts of the
 * instanced chandeliers) are clustered per candle, the base of each cluster is the wax top, its height the flame's size.
 * The cards turn about their upright to face the camera every frame; the halo faces it fully.
 */

/** Rooms whose candles are drawn this way. */
export const LIT_CANDLE_ROOMS: ReadonlySet<string> = new Set(["lot_chapel_nave"]);

export interface CandleSpot {
  /** The flame's base (the wax top), in the room root's frame. */
  x: number;
  y: number;
  z: number;
  /** The kit's card height (m): ~0.03 a votive, ~0.04–0.05 an altar candle. */
  h: number;
}

/** Points closer than this (horizontally, m) and this (vertically) are one flame's card. */
const CLUSTER_R = 0.03;
const CLUSTER_DY = 0.08;

/** The kit's flame cards' vertices, clustered: one spot per candle (sorted, for stable instance order). */
export function clusterFlames(points: ReadonlyArray<readonly [number, number, number]>): CandleSpot[] {
  const cl: Array<{ sx: number; sz: number; n: number; y0: number; y1: number }> = [];
  for (const [x, y, z] of points) {
    const c = cl.find((c) => Math.hypot(c.sx / c.n - x, c.sz / c.n - z) < CLUSTER_R && Math.abs(c.y0 - y) < CLUSTER_DY);
    if (c) {
      c.sx += x;
      c.sz += z;
      c.n += 1;
      c.y0 = Math.min(c.y0, y);
      c.y1 = Math.max(c.y1, y);
    } else cl.push({ sx: x, sz: z, n: 1, y0: y, y1: y });
  }
  // a card is a few vertices at least (single stray points: the kit's glow rings round a lamp, not a flame)
  return cl
    .filter((c) => c.n >= 4)
    .map((c) => ({ x: c.sx / c.n, y: c.y0, z: c.sz / c.n, h: c.y1 - c.y0 }))
    .sort((a, b) => a.x - b.x || a.z - b.z || a.y - b.y);
}

const isMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true;

/** The vertices (room root frame) of every part of `root` drawn with `fire` (whole meshes or their groups; instances too). */
export function flamePoints(root: Object3D, fire: Material): Array<[number, number, number]> {
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  const out: Array<[number, number, number]> = [];
  const v = new Vector3();
  const m = new Matrix4();
  const im = new Matrix4();
  root.traverse((o) => {
    if (!isMesh(o)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (!mats.includes(fire)) return;
    const g = o.geometry as BufferGeometry;
    const P = g.getAttribute("position");
    if (!P) return;
    const idx = g.getIndex();
    const ranges = g.groups.length
      ? g.groups.filter((gr) => mats[gr.materialIndex ?? 0] === fire)
      : [{ start: 0, count: idx ? idx.count : P.count }];
    const verts = new Set<number>();
    for (const r of ranges) for (let k = r.start; k < r.start + r.count; k++) verts.add(idx ? idx.getX(k) : k);
    const inst = (o as InstancedMesh).isInstancedMesh ? (o as InstancedMesh) : null;
    for (let i = 0; i < (inst ? inst.count : 1); i++) {
      m.multiplyMatrices(toRoot, o.matrixWorld);
      if (inst) {
        inst.getMatrixAt(i, im);
        m.multiply(im);
      }
      for (const vi of verts) {
        v.fromBufferAttribute(P, vi).applyMatrix4(m);
        out.push([v.x, v.y, v.z]);
      }
    }
  });
  return out;
}

export interface LotCandles {
  group: Group;
  spots: CandleSpot[];
  /** Each frame: the flame's time and the cards turned to the camera. */
  update(t: number, camera: Camera): void;
  dispose(): void;
}

/** The flame's size against the kit's card (a votive's 3 cm card -> the hall's votive flame; an altar candle's a little more). */
export function flameScale(h: number): number {
  return Math.max(0.8, Math.min(1.35, h / 0.03));
}

/** How far above a flame's base something solid means the candle is buried (the 성당's votive tray under Mary's later plinth). */
const BURIED_ABOVE = 0.1;

/** Spots with something solid just above them (a candle inside a later piece: no flame to see). */
export function buriedSpots(root: Object3D, fire: Material, spots: readonly CandleSpot[]): Set<number> {
  root.updateMatrixWorld(true);
  const solids: Object3D[] = [];
  root.traverse((o) => {
    if (!isMesh(o) || !o.visible || (o as InstancedMesh).isInstancedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.includes(fire) || mats.every((m) => m.transparent)) return;
    solids.push(o);
  });
  const ray = new Raycaster();
  // looking down onto the candle from well above (a ray from inside a closed piece would meet only its back faces): a surface
  // met less than BURIED_ABOVE over the wax covers it
  const from = 0.4;
  ray.far = from - 0.004;
  const out = new Set<number>();
  spots.forEach((s, i) => {
    ray.set(root.localToWorld(new Vector3(s.x, s.y + from, s.z)), new Vector3(0, -1, 0));
    if (ray.intersectObjects(solids, false).some((h) => h.distance > from - BURIED_ABOVE)) out.add(i);
  });
  return out;
}

/** The lit candles for a room: the kit's flame cards hidden (`fire.visible = false`), the hall's look at their spots. */
export function buildLotCandles(root: Object3D, fire: Material): LotCandles | null {
  const all = clusterFlames(flamePoints(root, fire));
  const buried = buriedSpots(root, fire, all);
  const spots = all.filter((_, i) => !buried.has(i));
  if (!spots.length) return null;
  fire.visible = false;
  const look = makeCandleLook(spots.length);
  const group = new Group();
  group.name = "lotcandles";
  const parts = [look.flame, look.halo, look.wax];
  for (const p of parts) {
    p.count = spots.length;
    p.visible = true;
    p.raycast = () => {};
    group.add(p);
  }
  const white = new Color(1, 1, 1);
  for (let i = 0; i < spots.length; i++) look.halo.setColorAt(i, white);
  if (look.halo.instanceColor) look.halo.instanceColor.needsUpdate = true;
  const cam = new Vector3();
  const q = new Quaternion();
  const yawQ = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const pos = new Vector3();
  const scl = new Vector3();
  const mat = new Matrix4();
  const rootInv = new Matrix4();
  const camQ = new Quaternion();
  const rootQ = new Quaternion();
  return {
    group,
    spots,
    update(t, camera) {
      look.setTime(t);
      // the camera in the room root's frame
      if (group.parent) rootInv.copy(group.parent.matrixWorld).invert();
      else rootInv.identity();
      cam.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(rootInv);
      (group.parent ?? group).getWorldQuaternion(rootQ);
      camQ.copy(rootQ).invert().multiply(camera.getWorldQuaternion(q));
      for (let i = 0; i < spots.length; i++) {
        const s = spots[i]!;
        const k = flameScale(s.h);
        const yaw = Math.atan2(cam.x - s.x, cam.z - s.z);
        yawQ.setFromAxisAngle(up, yaw);
        // the flame: its base on the wick, upright, turned to the camera
        pos.set(s.x, s.y + FLAME_BASE_LIFT + (FLAME_CARD.h * k) / 2, s.z);
        look.flame.setMatrixAt(i, mat.compose(pos, yawQ, scl.setScalar(k)));
        // the wax lit through, just under the flame (a little toward the camera: not inside the candle)
        pos.set(s.x + Math.sin(yaw) * 0.012 * k, s.y - 0.004 * k, s.z + Math.cos(yaw) * 0.012 * k);
        look.wax.setMatrixAt(i, mat.compose(pos, yawQ, scl.setScalar(k)));
        // the halo round the flame, facing the camera, breathing with it
        pos.set(s.x, s.y + FLAME_BASE_LIFT + FLAME_CARD.h * k * 0.45, s.z);
        look.halo.setMatrixAt(i, mat.compose(pos, camQ, scl.setScalar(k * 0.9 * (1 + 0.05 * Math.sin(t * 5.65 + i * 1.7)))));
      }
      for (const p of parts) p.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const o of look.own) o.dispose();
    },
  };
}
