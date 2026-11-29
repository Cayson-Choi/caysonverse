import { Box3, Matrix4, Vector3, type BufferGeometry, type InstancedMesh, type Mesh, type Object3D } from "three";
import { VILLAGE_LOTS, lotDoorPoint } from "@caysonverse/shared/village/villageLots";
import { setLotDoor, type LotNodes } from "./lotsPrep";

/**
 * The swing doors' clearance check (owner 2026-11-17: "자동문이 주위의 물체와 겹치잖아 제발 좀 꼼꼼하게 확인해"), DEV only: every rigged
 * leaf is swept from shut to fully open in 5% steps, and at each step every edge of the leaf's mesh is tested against every triangle of
 * the rest of its lot (shells, detail, goods; the instanced ones per instance) within 3 m of the door. A touch along the hinge line (3 cm)
 * and on the floor (y < 3 cm) is the leaf's own fitting and does not count; anything else is listed with the step it first happens at.
 * The leaves are put back where they were.
 */
export interface DoorHit {
  door: string;
  leaf: string;
  amount: number;
  against: string;
  at: [number, number, number];
  /** How far (m, on the ground) from the hinge's axis the touch is. */
  fromHinge: number;
  /** The triangle it touched and the leaf's edge (DEV, for the report). */
  tri: number[];
  edge: number[];
  /** The touched face looks toward the door's pad (the street): the overlap can be seen. False: a back face, culled from outside. */
  seen: boolean;
}

const EPS = 1e-7;
/** The hinge's knuckle (m round its axis): the leaf's stile and the frame's rebate meet there by design. */
export const HINGE_KNUCKLE = 0.03;
const e1 = new Vector3();
const e2 = new Vector3();
const h = new Vector3();
const s = new Vector3();
const q = new Vector3();

/** Segment p0→p1 against triangle (a, b, c): the hit point, or null (Möller–Trumbore, both faces). */
function segTri(p0: Vector3, p1: Vector3, a: Vector3, b: Vector3, c: Vector3, out: Vector3): boolean {
  const dir = q.subVectors(p1, p0);
  e1.subVectors(b, a);
  e2.subVectors(c, a);
  h.crossVectors(dir, e2);
  const det = e1.dot(h);
  if (Math.abs(det) < EPS) return false;
  const inv = 1 / det;
  s.subVectors(p0, a);
  const u = s.dot(h) * inv;
  if (u < 0 || u > 1) return false;
  const qq = s.clone().cross(e1);
  const v = dir.dot(qq) * inv;
  if (v < 0 || u + v > 1) return false;
  const t = e2.dot(qq) * inv;
  if (t < 0 || t > 1) return false;
  out.copy(dir).multiplyScalar(t).add(p0);
  return true;
}

function worldTriangles(o: Mesh, near: Box3, into: { tris: Float32Array[]; names: string[] }): void {
  const g = o.geometry as BufferGeometry;
  const pos = g.getAttribute("position");
  if (!pos) return;
  const idx = g.index;
  const inst = (o as InstancedMesh).isInstancedMesh ? (o as InstancedMesh) : null;
  const mats: Matrix4[] = [];
  if (inst) {
    const m = new Matrix4();
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, m);
      mats.push(m.clone().premultiply(o.matrixWorld));
    }
  } else mats.push(o.matrixWorld);
  const n = idx ? idx.count : pos.count;
  const va = new Vector3();
  const vb = new Vector3();
  const vc = new Vector3();
  const tb = new Box3();
  for (const mw of mats) {
    const out: number[] = [];
    for (let i = 0; i < n; i += 3) {
      const ia = idx ? idx.getX(i) : i;
      const ib = idx ? idx.getX(i + 1) : i + 1;
      const ic = idx ? idx.getX(i + 2) : i + 2;
      va.fromBufferAttribute(pos, ia).applyMatrix4(mw);
      vb.fromBufferAttribute(pos, ib).applyMatrix4(mw);
      vc.fromBufferAttribute(pos, ic).applyMatrix4(mw);
      tb.makeEmpty().expandByPoint(va).expandByPoint(vb).expandByPoint(vc);
      if (!tb.intersectsBox(near)) continue;
      out.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z);
    }
    if (out.length) {
      into.tris.push(new Float32Array(out));
      into.names.push(o.name || o.parent?.name || "?");
    }
  }
}

function leafEdges(leaf: Object3D): Array<[Vector3, Vector3]> {
  const edges: Array<[Vector3, Vector3]> = [];
  leaf.updateWorldMatrix(true, true);
  leaf.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const pos = m.geometry.getAttribute("position");
    const idx = m.geometry.index;
    const n = idx ? idx.count : pos.count;
    const v = [new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < n; i += 3) {
      for (let k = 0; k < 3; k++) v[k]!.fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(m.matrixWorld);
      edges.push([v[0]!.clone(), v[1]!.clone()], [v[1]!.clone(), v[2]!.clone()], [v[2]!.clone(), v[0]!.clone()]);
    }
  });
  return edges;
}

export function doorSwingClearance(nodes: LotNodes): { checked: number; steps: number; hits: DoorHit[]; perDoor: Record<string, number> } {
  const hits: DoorHit[] = [];
  const perDoor: Record<string, number> = {};
  let checked = 0;
  const STEPS = 20;
  nodes.root.updateMatrixWorld(true);
  for (const rig of nodes.doors) {
    if (rig.leaves.every((l) => !l.swing)) continue;
    const lot = VILLAGE_LOTS.find((l) => l.id === rig.lot)!;
    const d = lot.doors.find((x) => x.id === rig.id)!;
    const dp = lotDoorPoint(lot, d);
    const c = dp.centre;
    const pad = dp.pad;
    const near = new Box3(new Vector3(c.x - 3, -0.1, c.z - 3), new Vector3(c.x + 3, 4.5, c.z + 3));
    // everything of the lot but the leaves (the same lot: its detail group, the merged shells that cross the box)
    const leafSet = new Set<Object3D>();
    for (const l of rig.leaves) l.node.traverse((o) => leafSet.add(o));
    const env = { tris: [] as Float32Array[], names: [] as string[] };
    nodes.root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh || leafSet.has(o) || o.renderOrder === 3) return;
      worldTriangles(m, near, env);
    });
    perDoor[rig.id] = 0;
    for (const leaf of rig.leaves) {
      if (!leaf.swing) continue;
      checked++;
      // the hinge: the leaf node's own origin (its pivot), vertical
      const hinge = new Vector3().setFromMatrixPosition(leaf.node.matrixWorld);
      for (let k = 1; k <= STEPS; k++) {
        const amount = k / STEPS;
        setLotDoor({ ...rig, leaves: [leaf] }, amount);
        leaf.node.updateMatrixWorld(true);
        const edges = leafEdges(leaf.node);
        const at = new Vector3();
        let found: DoorHit | null = null;
        outer: for (const [p0, p1] of edges) {
          for (let t = 0; t < env.tris.length; t++) {
            const arr = env.tris[t]!;
            for (let i = 0; i < arr.length; i += 9) {
              const a = new Vector3(arr[i], arr[i + 1], arr[i + 2]);
              const b = new Vector3(arr[i + 3], arr[i + 4], arr[i + 5]);
              const cc = new Vector3(arr[i + 6], arr[i + 7], arr[i + 8]);
              if (!segTri(p0, p1, a, b, cc, at)) continue;
              if (at.y < 0.03) continue; // the floor and the threshold under the leaf
              const fromHinge = Math.hypot(at.x - hinge.x, at.z - hinge.z);
              const nrm = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(cc, a));
              const seen = nrm.dot(new Vector3(pad.x - at.x, 1.4 - at.y, pad.z - at.z)) > 0;
              if (fromHinge < HINGE_KNUCKLE) continue; // the hinge's own knuckle
              found = { door: rig.id, leaf: leaf.node.name, amount, against: env.names[t]!, at: [+at.x.toFixed(3), +at.y.toFixed(3), +at.z.toFixed(3)], fromHinge: +fromHinge.toFixed(3), tri: Array.from(arr.slice(i, i + 9), (v) => +v.toFixed(3)), edge: [...p0.toArray(), ...p1.toArray()].map((v) => +v.toFixed(3)), seen };
              break outer;
            }
          }
        }
        if (found) {
          hits.push(found);
          perDoor[rig.id]!++;
        }
      }
      setLotDoor({ ...rig, leaves: [leaf] }, 0);
    }
  }
  return { checked, steps: STEPS, hits, perDoor };
}

/**
 * Triangle (a, b, c) against the axis-aligned box [min, max] (separating axes: the box's 3, the triangle's normal, the 9 edge crosses).
 * True when they overlap or touch.
 */
export function triBoxOverlap(a: Vector3, b: Vector3, c: Vector3, min: Vector3, max: Vector3): boolean {
  const ctr = new Vector3().addVectors(min, max).multiplyScalar(0.5);
  const he = new Vector3().subVectors(max, min).multiplyScalar(0.5);
  const v = [a.clone().sub(ctr), b.clone().sub(ctr), c.clone().sub(ctr)];
  const f = [new Vector3().subVectors(v[1]!, v[0]!), new Vector3().subVectors(v[2]!, v[1]!), new Vector3().subVectors(v[0]!, v[2]!)];
  const sep = (ax: Vector3): boolean => {
    if (ax.lengthSq() < 1e-14) return false;
    const p = v.map((x) => x.dot(ax));
    const r = he.x * Math.abs(ax.x) + he.y * Math.abs(ax.y) + he.z * Math.abs(ax.z);
    return Math.min(...p) > r || Math.max(...p) < -r;
  };
  const units = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
  for (const u of units) for (const e of f) if (sep(new Vector3().crossVectors(u, e))) return false;
  for (const u of units) if (sep(u)) return false;
  return !sep(new Vector3().crossVectors(f[0]!, f[1]!));
}

/** How far from its hinge axis (m) a leaf's fittings count as its hinge stile's ("hingeIron" clearance). */
export const HINGE_IRON = 0.3;

/** The margins (m) the clearance is reported in: the largest one the leaf keeps all the way round. */
export const CLEARANCE_STEPS = [0, 0.002, 0.005, 0.01, 0.015, 0.02, 0.03, 0.05] as const;

/**
 * How far each swing leaf's OAK (the leaf itself: its box in its own hinge frame, the brass knuckles on the hinge axis left out) keeps
 * off the rest of its building, swept shut → open in 5% steps (owner 2026-11-29 "도서관 문이 열릴 때 벽에 5cm쯤 닿아요"): the box grown
 * sideways by each margin of CLEARANCE_STEPS (not up or down: the floor and the threshold run under every leaf by design) is tested
 * against every triangle of the lot within 3 m; `clearance` is the largest margin with no triangle inside at any step (−1: touching).
 * `part` "hingeIron": the leaf's fittings at its hinge stile instead (its metal within HINGE_IRON of the hinge axis, the knuckles on the
 * axis itself left out as above): the church's strap hinges' roots (owner 2026-11-29 "교회 정문이 열릴 때 쇠 경첩 장식이 벽에 살짝 닿아요").
 * DEV only; the leaves are put back.
 */
export function doorLeafClearance(nodes: LotNodes, only?: string, part: "oak" | "hingeIron" = "oak"): Array<{ door: string; leaf: string; clearance: number; worstAt: number | null }> {
  const out: Array<{ door: string; leaf: string; clearance: number; worstAt: number | null }> = [];
  nodes.root.updateMatrixWorld(true);
  for (const rig of nodes.doors) {
    if (only && rig.id !== only) continue;
    if (rig.leaves.every((l) => !l.swing)) continue;
    const lot = VILLAGE_LOTS.find((l) => l.id === rig.lot)!;
    const d = lot.doors.find((x) => x.id === rig.id)!;
    const c = lotDoorPoint(lot, d).centre;
    const near = new Box3(new Vector3(c.x - 3, -0.1, c.z - 3), new Vector3(c.x + 3, 4.5, c.z + 3));
    const leafSet = new Set<Object3D>();
    for (const l of rig.leaves) l.node.traverse((o) => leafSet.add(o));
    const env = { tris: [] as Float32Array[], names: [] as string[] };
    nodes.root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh || leafSet.has(o) || o.renderOrder === 3) return;
      worldTriangles(m, near, env);
    });
    for (const leaf of rig.leaves) {
      if (!leaf.swing) continue;
      // the leaf's oak box in its pivot's frame (the pivot turns about y only: the box turns with it rigidly)
      leaf.node.updateMatrixWorld(true);
      const invPivot = new Matrix4().copy(leaf.node.matrixWorld).invert();
      const box = new Box3();
      const v = new Vector3();
      leaf.node.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh || !(part === "oak" ? /__oak$/ : /__metal$/).test(m.name)) return;
        const pos = m.geometry.getAttribute("position");
        const toPivot = new Matrix4().multiplyMatrices(invPivot, m.matrixWorld);
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(toPivot);
          if (part === "hingeIron") {
            const r = Math.hypot(v.x, v.z);
            if (r < HINGE_KNUCKLE || r > HINGE_IRON) continue;
          }
          box.expandByPoint(v);
        }
      });
      if (box.isEmpty()) continue;
      let best: number = CLEARANCE_STEPS[CLEARANCE_STEPS.length - 1];
      let failed = false;
      let worstAt: number | null = null;
      const a = new Vector3();
      const b = new Vector3();
      const cc = new Vector3();
      for (let k = 0; k <= 20; k++) {
        const amount = k / 20;
        setLotDoor({ ...rig, leaves: [leaf] }, amount);
        leaf.node.updateMatrixWorld(true);
        const inv = new Matrix4().copy(leaf.node.matrixWorld).invert();
        // the largest margin still clear at this step
        let ok = -1;
        for (let si = 0; si < CLEARANCE_STEPS.length; si++) {
          const g = CLEARANCE_STEPS[si]!;
          const min = new Vector3(box.min.x - g, box.min.y + 0.003, box.min.z - g);
          const max = new Vector3(box.max.x + g, box.max.y - 0.003, box.max.z + g);
          let hit = false;
          scan: for (const arr of env.tris)
            for (let i = 0; i < arr.length; i += 9) {
              a.set(arr[i]!, arr[i + 1]!, arr[i + 2]!).applyMatrix4(inv);
              b.set(arr[i + 3]!, arr[i + 4]!, arr[i + 5]!).applyMatrix4(inv);
              cc.set(arr[i + 6]!, arr[i + 7]!, arr[i + 8]!).applyMatrix4(inv);
              if (triBoxOverlap(a, b, cc, min, max)) {
                hit = true;
                break scan;
              }
            }
          if (hit) break;
          ok = si;
        }
        const m = ok < 0 ? -1 : CLEARANCE_STEPS[ok]!;
        if (ok < 0) failed = true;
        if (m < best || (ok < 0 && worstAt === null)) {
          best = m;
          worstAt = amount;
        }
      }
      setLotDoor({ ...rig, leaves: [leaf] }, 0);
      out.push({ door: rig.id, leaf: leaf.node.name, clearance: failed ? -1 : best, worstAt });
    }
  }
  return out;
}
