/**
 * The creek's footbridge and the café terrace as real timber (texture roadmap track 2, 2026-12-04). village.glb bakes both decks as one
 * flat swatch each (the footbridge's arch a single strip, the terrace a 5.6 x 15 m box) with one wide-plank picture stretched over
 * them, unlit; posts, rails, stringers, the terrace's chairs and long tables in plain swatches. Here, from the taken faces (world
 * space, exteriorFaces.ts takeFaces):
 *  - `footbridgeDeck`: boards across the span (along x) at the pine scan's true 14.5 cm, following the arch exactly, with gaps over a
 *    dark underlay that follows the arch inside the boards' thickness (a tap down a gap lands on the deck, not on the creek's bed a
 *    metre below, where its ring was hidden under the bridge), lit edges at the two ends, end grain on the sides and closed undersides
 *    (seen from the banks);
 *  - `terraceDeck`: boards along the terrace (z) in 1.8-3.6 m lengths with staggered butt joints, gaps over a dark underlay, end grain
 *    at the joints and the ends; the top stays at the model's 3 cm (the chairs and tables stand where they stood);
 *  - `timberMembers`: the posts, rails, stringers, chairs and long tables as modelled, their grain re-run along each part
 *    (timberGeometry `grainMembers`), keeping the model's own two-tone.
 */
import type { BufferGeometry } from "three";
import { boardsGeometry, deckBoards, grainMembers, profileAt, type MemberLook, type V3 } from "./timberGeometry";

/** The faces' corners: every vertex, and the upward faces' corners. */
function corners(faces: BufferGeometry): { all: V3[]; up: V3[] } {
  const pos = faces.getAttribute("position");
  const all: V3[] = [];
  const up: V3[] = [];
  const n = pos ? Math.floor(pos.count / 3) : 0;
  for (let t = 0; t < n; t++) {
    const v = [0, 1, 2].map((k): V3 => [pos.getX(t * 3 + k), pos.getY(t * 3 + k), pos.getZ(t * 3 + k)]);
    all.push(...v);
    const [a, b, c] = v as [V3, V3, V3];
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (ny > 0.5 * Math.hypot(nx, ny, nz)) up.push(...v);
  }
  return { all, up };
}

const bounds = (pts: V3[]) => {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const p of pts)
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, p[a]!);
      max[a] = Math.max(max[a]!, p[a]!);
    }
  return { min, max };
};

/** The footbridge's boards (thickness, gap, m) and how far under their tops the dark underlay runs. */
export const FOOTBRIDGE = Object.freeze({ thickness: 0.04, gap: 0.008, under: 0.025 });

/** The decks' dark underlay: a dark board row of the scan, in a near-black tone (the void under the boards). */
const UNDER_UV = [[0, 0.5], [1, 0.5], [1, 0.56], [0, 0.56]] as const;
const UNDER_TONE: V3 = [0.07, 0.06, 0.05];

/** The footbridge's deck (see the module): its plan and its arch from the taken deck faces' tops. */
export function footbridgeDeck(faces: BufferGeometry): BufferGeometry | null {
  const { up } = corners(faces);
  if (up.length < 3) return null;
  const { min, max } = bounds(up);
  // the arch: the tops' highest y at each z (1 cm keys), sorted
  const byZ = new Map<number, number>();
  for (const p of up) {
    const k = Math.round(p[2] * 100);
    byZ.set(k, Math.max(byZ.get(k) ?? -Infinity, p[1]));
  }
  const prof = [...byZ.entries()].sort((a, b) => a[0] - b[0]).map(([k, y]) => [k / 100, y] as const);
  const boards = deckBoards({
    minX: min[0],
    maxX: max[0],
    minZ: min[2],
    maxZ: max[2],
    grain: "x",
    top: (_x, z) => profileAt(prof, z),
    thickness: FOOTBRIDGE.thickness,
    gap: FOOTBRIDGE.gap,
    spread: 0.07,
    seed: 7,
    outerEdge: 0.85,
    bottom: 0.5,
  });
  const out = boardsGeometry(boards);
  // the underlay: along the arch's own samples, `under` below the tops (inside the boards, seen only down the gaps), 1 cm in from the ends
  const inset = 0.01;
  const z0 = min[2] + inset;
  const z1 = max[2] - inset;
  const x0 = min[0] + inset;
  const x1 = max[0] - inset;
  const line: Array<readonly [number, number]> = [[z0, profileAt(prof, z0)], ...prof.filter(([z]) => z > z0 + 1e-3 && z < z1 - 1e-3), [z1, profileAt(prof, z1)]];
  for (let i = 0; i + 1 < line.length; i++) {
    const [za, ya] = line[i]!;
    const [zb, yb] = line[i + 1]!;
    const a = ya - FOOTBRIDGE.under;
    const b = yb - FOOTBRIDGE.under;
    out.quad([x0, a, za], [x1, a, za], [x1, b, zb], [x0, b, zb], [0, 1, 0], UNDER_UV, UNDER_TONE);
  }
  return out.geometry();
}

/** The terrace's boards (m): the joints' lengths, the gap. */
export const TERRACE = Object.freeze({ joints: { min: 1.8, max: 3.6 }, gap: 0.006 });

/** The café terrace's deck (see the module): its box from the taken faces. */
export function terraceDeck(faces: BufferGeometry): BufferGeometry | null {
  const { all } = corners(faces);
  if (all.length < 3) return null;
  const { min, max } = bounds(all);
  const top = max[1];
  const thickness = Math.max(0.015, top - min[1]);
  const boards = deckBoards({
    minX: min[0],
    maxX: max[0],
    minZ: min[2],
    maxZ: max[2],
    grain: "z",
    top: () => top,
    thickness,
    gap: TERRACE.gap,
    joints: TERRACE.joints,
    spread: 0.08,
    seed: 5,
    outerEdge: 0.85,
  });
  const out = boardsGeometry(boards);
  // the dark under the gaps (a deck's void over its joists)
  const y = min[1] + Math.min(0.008, thickness * 0.3);
  out.quad([min[0], y, min[2]], [max[0], y, min[2]], [max[0], y, max[2]], [min[0], y, max[2]], [0, 1, 0], UNDER_UV, UNDER_TONE);
  return out.geometry();
}

/** Posts, rails, stringers, furniture: grain along each part (see the module). */
export function timberMembers(faces: BufferGeometry, look: MemberLook): BufferGeometry | null {
  const pos = faces.getAttribute("position");
  if (!pos || pos.count < 3) return null;
  return grainMembers(faces, look);
}
