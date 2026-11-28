// 케이슨랜드's paved pads and the star plaza joined as one paving (owner 2026-11-29: "이어지는 부분을 좀 봐봐 뭔가 부드럽게
// 이어지지 않잖아" — the same as the village's lanes, ground/pathJunctions.ts): where a shop's front walk leaves the promenade,
// where the promenade and the avenue run into the plaza and where the gravel approach meets the avenue and the apron, the inside
// corners are rounded with a kerb radius and the wedge paved with the pad's own stone, and the granite kerb runs on round them
// unbroken (it stopped short of the plaza's ring in whole 2 m pieces, and ran straight across the gravel approach's mouth).

import { BufferGeometry, Float32BufferAttribute } from "three";
import { circleOutline, joinPaths, type Junctions, type KerbKind, type P2, type Region } from "../village/ground/pathJunctions";

/** A paved rectangle on the ground: centre x, z, size along x, z, material key ("p" paving, "g" gravel), the short ends left open (no kerb: "w" x-, "e" x+). */
export type PadRect = readonly [number, number, number, number, string, string?];

/** The kerb: 14 cm wide, 8 cm over the lawn, its top edges chamfered (profile: [outward offset, y], from the paving's edge out). */
export const PARK_KERB_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, 0.072],
  [0.012, 0.08],
  [0.128, 0.08],
  [0.14, 0.072],
  [0.14, 0],
];
/** The kerb radius at the inside corners: a shop's narrow walk, the wide promenade and avenue. */
export const PARK_WALK_FILLET = 1.0;
export const PARK_PAD_FILLET = 2.0;
/** How far (m) a pad whose end only touches another's side runs on under it, so the two overlap (a corner where their edges cross). */
const TUCK = 0.05;

/** The pads and the plaza as regions (the pad index is the region id "pad<i>"). A side that only touches another pad tucks under it. */
export function parkRegions(pads: readonly PadRect[], plaza: { x: number; z: number; radius: number }): Region[] {
  const rect = (p: PadRect) => ({ x0: p[0] - p[2] / 2, x1: p[0] + p[2] / 2, z0: p[1] - p[3] / 2, z1: p[1] + p[3] / 2 });
  const rs = pads.map(rect);
  const touches = (i: number, side: "x0" | "x1" | "z0" | "z1"): boolean =>
    rs.some((o, j) => {
      if (j === i) return false;
      const a = rs[i];
      if (side === "x0" || side === "x1") {
        const at = a[side];
        const other = side === "x0" ? o.x1 : o.x0;
        return Math.abs(at - other) < 1e-3 && a.z0 >= o.z0 - 1e-3 && a.z1 <= o.z1 + 1e-3;
      }
      const at = a[side];
      const other = side === "z0" ? o.z1 : o.z0;
      return Math.abs(at - other) < 1e-3 && a.x0 >= o.x0 - 1e-3 && a.x1 <= o.x1 + 1e-3;
    });
  const out: Region[] = pads.map((p, i) => {
    const r = rs[i];
    const x0 = r.x0 - (touches(i, "x0") ? TUCK : 0);
    const x1 = r.x1 + (touches(i, "x1") ? TUCK : 0);
    const z0 = r.z0 - (touches(i, "z0") ? TUCK : 0);
    const z1 = r.z1 + (touches(i, "z1") ? TUCK : 0);
    // counter-clockwise in x, z: south side (z0) west to east, east side, north side, west side
    const outline: P2[] = [
      { x: x0, z: z0 },
      { x: x1, z: z0 },
      { x: x1, z: z1 },
      { x: x0, z: z1 },
    ];
    const paved = p[4] === "p";
    const open = p[5] ?? "";
    const kind = (k: number): KerbKind => (!paved ? "none" : (k === 1 && open.includes("e")) || (k === 3 && open.includes("w")) ? "none" : "kerb");
    return { id: `pad${i}`, outline, kind, fillet: Math.min(p[2], p[3]) <= 3 ? PARK_WALK_FILLET : PARK_PAD_FILLET };
  });
  out.push({ id: "plaza", outline: circleOutline(plaza.x, plaza.z, plaza.radius, 256), kind: "kerb", fillet: Infinity });
  return out;
}

/** The pads and the plaza joined (cached per pad list). */
export function parkJunctions(pads: readonly PadRect[], plaza: { x: number; z: number; radius: number }): Junctions {
  return joinPaths(parkRegions(pads, plaza));
}

/** Which pad a fillet's wedge is paved as: a paved one (the larger of two), never the plaza's disc or the gravel. */
export function fillOwner(pads: readonly PadRect[], regions: readonly [string, string]): number | null {
  const idx = regions.filter((id) => id.startsWith("pad")).map((id) => Number(id.slice(3))).filter((i) => pads[i]?.[4] === "p");
  if (!idx.length) return null;
  return idx.sort((a, b) => pads[b][2] * pads[b][3] - pads[a][2] * pads[a][3])[0];
}

/**
 * A pad's surface in world x, z (y 0: the mesh is lifted to the paving's height): its rectangle and the fillet wedges paved as it,
 * on the rectangle's own uv (a plane's: u west to east, v south to north over the pad), so the stone runs on into the wedge.
 */
export function padGeometry(p: PadRect, fans: ReadonlyArray<readonly P2[]>): BufferGeometry {
  const [cx, cz, w, d] = p;
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const vert = (q: P2): number => {
    pos.push(q.x, 0, q.z);
    uv.push((q.x - cx + w / 2) / w, (cz - q.z + d / 2) / d);
    nrm.push(0, 1, 0);
    return pos.length / 3 - 1;
  };
  const tri = (a: number, b: number, c: number): void => {
    // wound to face up
    const ax = pos[a * 3], az = pos[a * 3 + 2];
    const bx = pos[b * 3], bz = pos[b * 3 + 2];
    const cxx = pos[c * 3], czz = pos[c * 3 + 2];
    if ((bz - az) * (cxx - ax) - (bx - ax) * (czz - az) >= 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  };
  const c = [
    vert({ x: cx - w / 2, z: cz - d / 2 }),
    vert({ x: cx + w / 2, z: cz - d / 2 }),
    vert({ x: cx + w / 2, z: cz + d / 2 }),
    vert({ x: cx - w / 2, z: cz + d / 2 }),
  ];
  tri(c[0], c[1], c[2]);
  tri(c[0], c[2], c[3]);
  for (const fan of fans) {
    const ids = fan.map(vert);
    for (let k = 1; k + 1 < ids.length; k++) tri(ids[0], ids[k], ids[k + 1]);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new Float32BufferAttribute(nrm, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** The kerb runs swept with the park's profile (vertex-coloured granite), mitred at corners, the open ends capped. */
export function parkKerbGeometry(j: Junctions, colour: readonly [number, number, number] = [0.62, 0.6, 0.55]): BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const prof = PARK_KERB_PROFILE;
  // the profile's vertex normals (outward, up)
  const sn = prof.slice(1).map((q, k) => {
    const dx = q[0] - prof[k][0];
    const dy = q[1] - prof[k][1];
    const l = Math.hypot(dx, dy) || 1;
    return { o: -dy / l, y: dx / l };
  });
  const vn = prof.map((_, k) => {
    const a = sn[Math.max(0, k - 1)];
    const b = sn[Math.min(sn.length - 1, k)];
    const l = Math.hypot(a.o + b.o, a.y + b.y) || 1;
    return { o: (a.o + b.o) / l, y: (a.y + b.y) / l };
  });
  const add = (x: number, y: number, z: number, nx: number, ny: number, nz: number): number => {
    pos.push(x, y, z);
    nrm.push(nx, ny, nz);
    col.push(colour[0], colour[1], colour[2]);
    return pos.length / 3 - 1;
  };
  const tri = (a: number, b: number, c: number): void => {
    // wound so the face's normal agrees with its vertices'
    const p = (i: number) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const [A, B, C] = [p(a), p(b), p(c)];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const n = [0, 1, 2].map((k) => nrm[a * 3 + k] + nrm[b * 3 + k] + nrm[c * 3 + k]);
    if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  };
  for (const run of j.kerbs) {
    const line = run.pts;
    const n = line.length;
    if (n < 2) continue;
    const at = (i: number): P2 => line[((i % n) + n) % n];
    const segN = (i: number): P2 => {
      const a = at(i);
      const c = at(i + 1);
      const l = Math.hypot(c.x - a.x, c.z - a.z) || 1;
      return { x: (c.z - a.z) / l, z: -(c.x - a.x) / l };
    };
    const off = line.map((_p, i) => {
      const n0 = !run.closed && i === 0 ? segN(0) : segN(i - 1);
      const n1 = !run.closed && i === n - 1 ? segN(n - 2) : segN(i);
      let x = n0.x + n1.x;
      let z = n0.z + n1.z;
      const l = Math.hypot(x, z) || 1;
      x /= l;
      z /= l;
      const k = 1 / Math.max(0.5, x * n1.x + z * n1.z);
      return { x, z, k };
    });
    const rows: number[][] = [];
    const count = run.closed ? n + 1 : n;
    for (let ii = 0; ii < count; ii++) {
      const i = ii % n;
      const p = line[i];
      const o = off[i];
      rows.push(prof.map(([d, y], k) => add(p.x + o.x * d * o.k, y, p.z + o.z * d * o.k, o.x * vn[k].o, vn[k].y, o.z * vn[k].o)));
    }
    for (let i = 0; i + 1 < rows.length; i++)
      for (let k = 0; k + 1 < prof.length; k++) {
        tri(rows[i][k], rows[i + 1][k], rows[i][k + 1]);
        tri(rows[i + 1][k], rows[i + 1][k + 1], rows[i][k + 1]);
      }
    if (run.closed) continue;
    for (const [i, sgn] of [[0, -1], [n - 1, 1]] as const) {
      const t = sgn < 0 ? { x: line[1].x - line[0].x, z: line[1].z - line[0].z } : { x: line[n - 1].x - line[n - 2].x, z: line[n - 1].z - line[n - 2].z };
      const tl = Math.hypot(t.x, t.z) || 1;
      const p = line[i];
      const o = off[i];
      const ids = prof.map(([d, y]) => add(p.x + o.x * d * o.k, y, p.z + o.z * d * o.k, (t.x / tl) * sgn, 0, (t.z / tl) * sgn));
      for (let k = 1; k + 1 < ids.length; k++) tri(ids[0], ids[k], ids[k + 1]);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new Float32BufferAttribute(nrm, 3));
  g.setAttribute("color", new Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
