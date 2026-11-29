/**
 * The stacking of the map's place chips (MapPlaces.tsx). drei's <Html zIndexRange={[near, far]}> sets each label's z-index from its
 * depth between the two numbers; every chip sits at nearly the same depth over a top-down map, so equal ranges tie and the later
 * one in the page wins. The picked place's card ("여기로 가기") therefore used to sit UNDER a neighbouring chip drawn later (QA
 * 2026-11-20, phone: a tap on the button landed on the chip over it and re-picked the neighbour, the walk never started).
 *
 * The picked place takes a range strictly above every other chip (14..19 against <= 13) and still below the HUD (z-index 20+); the
 * chips stay above 0, where the leader lines are (MapPlaces: a line that passes a chip goes behind it).
 */
export const MAP_CHIP_Z: readonly [number, number] = [13, 1];
export const MAP_PICKED_Z: readonly [number, number] = [19, 14];
/** The zIndexRange of a place's label: the picked one above all the others. */
export const mapPlaceZRange = (picked: boolean): [number, number] => (picked ? [MAP_PICKED_Z[0], MAP_PICKED_Z[1]] : [MAP_CHIP_Z[0], MAP_CHIP_Z[1]]);

/**
 * drei's <Html> writes a label's z-index only when its projected position (or the zoom) changes, so a still map keeps the number it
 * computed under the OLD range when `picked` flips. The picked place's Html is therefore keyed by this: the flip remounts it and the
 * new range is computed at once.
 */
export const mapPlaceKey = (picked: boolean): string => (picked ? "picked" : "idle");

/** The space kept between two chips (px): a phone's chips take a 48 px tall press (mapPlaces.css), so they keep more room apart. */
export interface ChipGap {
  x: number;
  y: number;
}
export const CHIP_GAP_FINE: ChipGap = { x: 4, y: 2 };
export const CHIP_GAP_COARSE: ChipGap = { x: 8, y: 12 };

export type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
export const clashes = (r: Box, d: Box, g: ChipGap) => r.left < d.right + g.x && r.right > d.left - g.x && r.top < d.bottom + g.y && r.bottom > d.top - g.y;

/**
 * Where a place's chip (its resting rect `base`) may sit so it touches none of `taken` (the chips placed before it and the HUD's
 * controls: the chat bar, the buttons) and stays on the screen: where it is, else the nearest of a few small steps up / down / aside —
 * never far from its place (at most about one chip height up or down, half its width aside). null: nowhere near (fix/flows-1129: the
 * 케이슨랜드 chip sat under the PC's chat bar, 8번 집 next to 4번 집 lost its name). `far` tries only the whole-chip steps (MapPlaces
 * tries them last, and only for a chip that rests under the HUD: a chip crowded by other chips never takes a neighbour's place).
 */
export function chipSpot(base: Box, taken: readonly Box[], vw: number, vh: number, g: ChipGap, far = false): { dx: number; dy: number } | null {
  const h = base.bottom - base.top + g.y;
  const w = base.right - base.left;
  // near: where it is or a half step; far (only after the short form found no near room): a whole chip up or down
  const steps: ReadonlyArray<readonly [number, number]> = far
    ? [
        [0, -1.2 * h],
        [0, 1.2 * h],
      ]
    : [
        [0, 0],
        [0, -0.6 * h],
        [0, 0.6 * h],
        [-0.5 * w, 0],
        [0.5 * w, 0],
        [-0.5 * w, -0.6 * h],
        [0.5 * w, -0.6 * h],
        [-0.5 * w, 0.6 * h],
        [0.5 * w, 0.6 * h],
      ];
  for (const [sx, sy] of steps) {
    const dx = Math.round(sx);
    const dy = Math.round(sy);
    const r = { left: base.left + dx, right: base.right + dx, top: base.top + dy, bottom: base.bottom + dy };
    // a step never takes it off the screen (where it rests, it is the map's own business: panning brings it in)
    if ((dx || dy) && (r.left < 4 || r.right > vw - 4 || r.top < 4 || r.bottom > vh - 4)) continue;
    if (!taken.some((d) => clashes(r, d, g))) return { dx, dy };
  }
  return null;
}

/** The space kept between two of a phone's small chips (a far-out map, `is-small`): the 48 px press gives way to a readable name. */
export const CHIP_GAP_SMALL: ChipGap = { x: 4, y: 4 };

/** How far (px) a chip may sit from its place on a leader line: a phone's whole-village map, an ordinary map. */
export const LEADER_MAX_COARSE = 210;
export const LEADER_MAX_FINE = 140;

export interface Point {
  x: number;
  y: number;
}

/** The leader search's offsets, nearest first (by the steps and the reach): cached, a map asks for the same ones every pass. */
const offsetCache = new Map<string, ReadonlyArray<readonly [number, number]>>();
function leaderOffsets(stepX: number, stepY: number, maxR: number): ReadonlyArray<readonly [number, number]> {
  const key = `${stepX}|${stepY}|${maxR}`;
  let out = offsetCache.get(key);
  if (!out) {
    const list: [number, number][] = [];
    const nx = Math.floor(maxR / stepX);
    const ny = Math.floor(maxR / stepY);
    for (let i = -nx; i <= nx; i++)
      for (let j = -ny; j <= ny; j++) {
        const dx = i * stepX;
        const dy = j * stepY;
        if ((dx || dy) && Math.hypot(dx, dy) <= maxR) list.push([dx, dy]);
      }
    // nearest first; a tie goes up before down, then left before right (a name above its place reads first)
    list.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]) || a[1] - b[1] || a[0] - b[0]);
    out = list;
    if (offsetCache.size > 16) offsetCache.clear();
    offsetCache.set(key, out);
  }
  return out;
}

/** A leader line on the screen: from a moved chip's centre to its place's point. */
export interface Seg {
  a: Point;
  b: Point;
}

/** Does the segment a-b pass through the box (shrunk by `inset` px on each side)? (Liang-Barsky clipping) */
export function segHitsBox(a: Point, b: Point, r: Box, inset = 0): boolean {
  const l = r.left + inset;
  const ri = r.right - inset;
  const t = r.top + inset;
  const bo = r.bottom - inset;
  if (l >= ri || t >= bo) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: ReadonlyArray<readonly [number, number]> = [
    [-dx, a.x - l],
    [dx, ri - a.x],
    [-dy, a.y - t],
    [dy, bo - a.y],
  ];
  for (const [pp, q] of edges) {
    if (pp === 0) {
      if (q < 0) return false;
      continue;
    }
    const u = q / pp;
    if (pp < 0) {
      if (u > t1) return false;
      if (u > t0) t0 = u;
    } else {
      if (u < t0) return false;
      if (u < t1) t1 = u;
    }
  }
  return t0 <= t1;
}

/**
 * The last resort before a chip is hidden (owner 2026-11-29: "폰 지도를 끝까지 줄이면 이름 몇 개가 숨겨져요"): the nearest spot within
 * `maxR` px of its place that touches none of `taken` and stays on the screen — MapPlaces draws a thin leader line from it back to
 * the place. First a tidy spot: it covers none of the other places' points (`avoid`: it would read as that place's name) nor the
 * leader lines already drawn (`lines`), and its own line crosses no chip; then one that only keeps the lines clear; then any spot
 * clear of the chips. `stay`: where it rests is tried first (a phone's far-out map places every chip this way). null: nowhere
 * within reach.
 */
export function leaderSpot(
  base: Box,
  taken: readonly Box[],
  vw: number,
  vh: number,
  g: ChipGap,
  maxR: number,
  avoid: readonly Point[] = [],
  lines: readonly Seg[] = [],
  stay = false,
): { dx: number; dy: number } | null {
  const h = base.bottom - base.top;
  const stepY = Math.max(6, Math.round((h + g.y) / 2));
  const offsets = leaderOffsets(12, stepY, maxR);
  const pad = 8;
  const home = { x: (base.left + base.right) / 2, y: (base.top + base.bottom) / 2 };
  // tidiest first: 2 = no other place's point under it, no line through it, its own line past no chip; 1 = the lines only; 0 = any
  for (const tier of [2, 1, 0]) {
    for (let k = stay ? -1 : 0; k < offsets.length; k++) {
      const [dx, dy] = k < 0 ? [0, 0] : offsets[k];
      const r = { left: base.left + dx, right: base.right + dx, top: base.top + dy, bottom: base.bottom + dy };
      if ((dx || dy) && (r.left < 4 || r.right > vw - 4 || r.top < 4 || r.bottom > vh - 4)) continue;
      if (taken.some((d) => clashes(r, d, g))) continue;
      if (tier >= 2 && avoid.some((p) => p.x > r.left - pad && p.x < r.right + pad && p.y > r.top - pad && p.y < r.bottom + pad)) continue;
      if (tier >= 1) {
        if (lines.some((l) => segHitsBox(l.a, l.b, r, -2))) continue;
        // its own line, from the chip to its place: past no other chip (the part under the chip itself is hidden)
        const from = { x: home.x + dx, y: home.y + dy };
        if (taken.some((d) => segHitsBox(from, home, d, 1))) continue;
      }
      return { dx, dy };
    }
  }
  return null;
}

/** Does a chip moved by (dx, dy) still sit on its place's point (no leader line needed)? */
export const onItsPlace = (base: Box, dx: number, dy: number): boolean => {
  const x = (base.left + base.right) / 2;
  const y = (base.top + base.bottom) / 2;
  return x > base.left + dx && x < base.right + dx && y > base.top + dy && y < base.bottom + dy;
};

/**
 * A phone's map is "far out" (its chips go small) below this many screen px per metre of ground, and back to the big chips above
 * the second number (a gap between the two so a chip never flickers between the sizes at one zoom). 375x812 at the whole-village
 * zoom is about 1.2 px/m, an 812x375 phone about 1.9; a PC's map never goes small.
 */
export const SMALL_CHIPS_BELOW = 2.4;
export const BIG_CHIPS_ABOVE = 2.8;
export function smallChips(wasSmall: boolean, pxPerM: number, coarse: boolean): boolean {
  if (!coarse || !Number.isFinite(pxPerM) || pxPerM <= 0) return false;
  return wasSmall ? pxPerM < BIG_CHIPS_ABOVE : pxPerM < SMALL_CHIPS_BELOW;
}
