/**
 * Which name tags are drawn, and how overlapping ones stack (controls-ux Task 14,
 * spec §6) — pure functions, unit-tested without a canvas or a camera.
 *
 *  - selectNametags: the nearest NAMETAG_CAP students on screen, plus everyone who is
 *    speaking, plus the pinned (teacher / AI assistants) — never off-screen or past the
 *    fade-out distance.
 *  - declutter: nearer tags keep their place, farther ones move (up, or a little sideways) just
 *    enough to clear them.
 *  - roundRobinIndices: which labels the wall-occlusion test visits this frame.
 *
 * selectNametags and declutter run at 5 Hz (NAMETAG_SELECT_INTERVAL_MS), so their small
 * allocations are fine; roundRobinIndices runs every frame and writes into a
 * caller-owned buffer.
 */

import { DECLUTTER, NAMETAG_CAP, NAMETAG_FADE_END } from "./constants";

/** "all" = every tag in range, "nearby" = the spec's smart selection, "off" = none ("이름표 보기" in the menu). */
export type NametagMode = "all" | "nearby" | "off";

export interface NametagCandidate {
  id: string;
  /** Straight-line distance (m) from the camera. */
  dist: number;
  onScreen: boolean;
  speaking: boolean;
  /** Always shown while on screen and in range: the teacher and the AI assistants. */
  pinned: boolean;
}

/** Sort key: nearer first, ties broken by id so the choice is stable between runs. */
function byDistance(a: { dist: number; id: string }, b: { dist: number; id: string }): number {
  return a.dist - b.dist || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * The ids whose tags should be drawn: (the `cap` nearest eligible) ∪ (eligible speakers)
 * ∪ (eligible pinned). "Eligible" = on screen and nearer than NAMETAG_FADE_END — a tag
 * that far is already faded to nothing, and an off-screen one cannot be seen, even if
 * its owner is talking. `pinned` is the documented exception to the nearest-`cap` rule
 * (a handful of fixed assistants plus the teacher).
 */
export function selectNametags(
  c: readonly NametagCandidate[],
  mode: NametagMode,
  cap: number = NAMETAG_CAP,
): Set<string> {
  const out = new Set<string>();
  if (mode === "off") return out;
  const eligible = c.filter((x) => x.onScreen && x.dist < NAMETAG_FADE_END);
  if (mode === "all") {
    for (const x of eligible) out.add(x.id);
    return out;
  }
  for (const x of eligible) if (x.speaking || x.pinned) out.add(x.id);
  const byDist = [...eligible].sort(byDistance);
  for (const x of byDist.slice(0, cap)) out.add(x.id);
  return out;
}

/** A tag's on-screen box in CSS pixels; (x, y) is its centre, y grows downward. */
export interface TagRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Camera distance (m): of two level tags the nearer keeps its place. */
  dist: number;
}

/** How far one tag moves out of the way, in screen px: `lift` up (≥ 0), `shift` sideways (+ = right). */
export interface TagOffset {
  lift: number;
  shift: number;
}

/** Overlaps smaller than this (px) are rounding, not an overlap: a tag placed exactly gapPx clear stays clear. */
const OVERLAP_EPS = 1e-6;

/**
 * Move overlapping tags out of each other's way, as little as possible (owner 2026-11-30: "특정 각도에서 보면 안내원 이름표가
 * 위로 많이 올라가 있는 경우가 있다" — a tag that overlapped another by a few px used to step up a WHOLE tag height + gap and
 * float far above its own head). Tags are placed from the lowest on screen up (level ones nearest first); each one that would
 * overlap an already-placed tag moves just enough to clear it by `gapPx`:
 *
 *   - sideways, when its box only overlaps the other's edge — at most `maxShiftFrac` of its width, so the tag still sits over
 *     its own head — and that is no farther than the lift it would otherwise need;
 *   - otherwise up, by exactly the vertical overlap + gap (a tag resting a little higher than the other moves only the rest:
 *     at most one tag height + gap above where it rests, for two tags).
 *
 * Each move is re-checked against every placed tag (one tag may clear one neighbour and land on another, as in a crowd), up
 * to `maxSteps` moves — bounded work: in a crowd some overlap is better than a tower. Returns, per id, the offset in px.
 */
export function declutter(
  rects: readonly TagRect[],
  maxSteps: number = DECLUTTER.maxSteps,
  gapPx: number = DECLUTTER.gapPx,
  maxShiftFrac: number = DECLUTTER.maxShiftFrac,
): Map<string, TagOffset> {
  // Lowest on screen first: a tag only ever moves UP (down would push it into its own head), so of two that overlap the one
  // that already rests higher is the one to move — by the overlap only. That is usually the farther one (seen from above
  // the heads a farther head is higher on screen); level, the farther one moves.
  const order = [...rects].sort((p, q) => q.y - p.y || byDistance(p, q));
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  const out = new Map<string, TagOffset>();
  const hits: { x: number; y: number; w: number; h: number }[] = [];
  const collides = (x: number, y: number, r: TagRect): boolean =>
    placed.some(
      (p) =>
        (p.w + r.w) / 2 + gapPx - Math.abs(p.x - x) > OVERLAP_EPS &&
        (p.h + r.h) / 2 + gapPx - Math.abs(p.y - y) > OVERLAP_EPS,
    );
  for (const r of order) {
    let lift = 0;
    let shift = 0;
    for (let step = 0; step < maxSteps; step++) {
      const x = r.x + shift;
      const y = r.y - lift; // screen y grows downward, so lifting = decreasing y
      hits.length = 0;
      for (const p of placed) {
        if (
          (p.w + r.w) / 2 + gapPx - Math.abs(p.x - x) > OVERLAP_EPS &&
          (p.h + r.h) / 2 + gapPx - Math.abs(p.y - y) > OVERLAP_EPS
        )
          hits.push(p);
      }
      if (hits.length === 0) break;
      // Up: the bottom edge just gapPx above the highest top among the tags it overlaps (never down).
      let upY = y;
      for (const p of hits) upY = Math.min(upY, p.y - (p.h + r.h) / 2 - gapPx);
      const liftNeed = y - upY;
      // Sideways (only while it has not moved sideways yet): clear every overlapped tag to the right, or to the left.
      let side = 0;
      if (shift === 0 && maxShiftFrac > 0) {
        let right = 0;
        let left = 0;
        for (const p of hits) {
          right = Math.max(right, p.x + (p.w + r.w) / 2 + gapPx - x);
          left = Math.min(left, p.x - (p.w + r.w) / 2 - gapPx - x);
        }
        const best = right <= -left ? right : left;
        const alt = best === right ? left : right;
        const limit = maxShiftFrac * r.w;
        for (const s of [best, alt]) {
          if (Math.abs(s) <= limit && Math.abs(s) <= liftNeed && !collides(x + s, y, r)) {
            side = s;
            break;
          }
        }
      }
      if (side !== 0) shift += side;
      else lift += liftNeed;
    }
    placed.push({ x: r.x + shift, y: r.y - lift, w: r.w, h: r.h });
    out.set(r.id, { lift, shift });
  }
  return out;
}

/**
 * The next `count` label indices after `cursor`, wrapping around `total`: written into
 * `out` (caller-owned, so the per-frame call allocates nothing). Returns how many were
 * written — `min(count, total)`, or 0 when there are no labels — so the caller visits
 * `out[0 .. n)` and moves its cursor on by n.
 */
export function roundRobinIndices(
  out: number[],
  cursor: number,
  total: number,
  count: number,
): number {
  if (total <= 0 || count <= 0) return 0;
  const n = count < total ? count : total;
  const start = ((cursor % total) + total) % total;
  for (let i = 0; i < n; i++) out[i] = (start + i) % total;
  return n;
}
