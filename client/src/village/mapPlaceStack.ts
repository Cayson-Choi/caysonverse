/**
 * The stacking of the map's place chips (MapPlaces.tsx). drei's <Html zIndexRange={[near, far]}> sets each label's z-index from its
 * depth between the two numbers; every chip sits at nearly the same depth over a top-down map, so equal ranges tie and the later
 * one in the page wins. The picked place's card ("여기로 가기") therefore used to sit UNDER a neighbouring chip drawn later (QA
 * 2026-11-20, phone: a tap on the button landed on the chip over it and re-picked the neighbour, the walk never started).
 *
 * The picked place takes a range strictly above every other chip (14..19 against <= 13) and still below the HUD (z-index 20+).
 */
export const MAP_CHIP_Z: readonly [number, number] = [13, 0];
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

/**
 * Where the "내 위치" tag (`w` x `h` px) sits: touching its marker's ring (centre `cx, cy`, radius `r` px) — above it, else below, right
 * or left — on the screen and clear of the HUD (`hud`). Never on the marker itself. Owner review 2026-11-29: a tag 80 px from its
 * marker read as nobody's. Under a HUD control it slides out along the marker's row to the nearest clear spot. Returns the tag's
 * centre. Where every spot is blocked it stays above.
 */
export const ME_TAG_GAP = 3;
export function meTagSpot(cx: number, cy: number, r: number, w: number, h: number, hud: readonly Box[], vw: number, vh: number): { x: number; y: number } {
  const g = ME_TAG_GAP;
  const sides: [number, number][] = [
    [0, -(r + g + h / 2)],
    [0, r + g + h / 2],
    [r + g + w / 2, 0],
    [-(r + g + w / 2), 0],
  ];
  // a marker under a HUD control (the map's zoom buttons): the nearest clear spot on its row, just past the control
  for (let k = 8; k <= 120; k += 8) sides.push([r + g + w / 2 + k, 0], [-(r + g + w / 2 + k), 0]);
  for (const [ox, oy] of sides) {
    const x = cx + ox;
    const y = cy + oy;
    const b = { left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
    if (b.left < 4 || b.right > vw - 4 || b.top < 4 || b.bottom > vh - 4) continue;
    if (hud.some((d) => clashes(b, d, { x: 2, y: 2 }))) continue;
    return { x, y };
  }
  return { x: cx, y: cy - (r + g + h / 2) };
}

/** How far (px) a name may sit from its place's point (the chip's nearest edge), before it waits for a closer zoom instead. */
export const NEAR_REACH_PX = 60;

/** The nearby spots' offsets (nearest first), cached per chip size: a map asks for the same few sizes every pass. */
const nearCache = new Map<string, ReadonlyArray<readonly [number, number]>>();
function nearOffsets(w: number, h: number, reach: number): ReadonlyArray<readonly [number, number]> {
  const key = `${Math.round(w)}|${Math.round(h)}|${reach}`;
  let out = nearCache.get(key);
  if (!out) {
    const list: [number, number][] = [];
    const sx = 6;
    const sy = 5;
    const mx = w / 2 + reach;
    const my = h / 2 + reach;
    for (let dx = -Math.floor(mx / sx) * sx; dx <= mx; dx += sx)
      for (let dy = -Math.floor(my / sy) * sy; dy <= my; dy += sy) {
        // the point's distance to the moved chip (0 while the chip still covers it)
        const ox = Math.max(0, Math.abs(dx) - w / 2);
        const oy = Math.max(0, Math.abs(dy) - h / 2);
        if (Math.hypot(ox, oy) <= reach) list.push([dx, dy]);
      }
    // nearest first; a tie goes up before down, then left before right
    list.sort((a, b) => Math.hypot(a[0], a[1] * 1.6) - Math.hypot(b[0], b[1] * 1.6) || a[1] - b[1] || a[0] - b[0]);
    out = list;
    if (nearCache.size > 64) nearCache.clear();
    nearCache.set(key, out);
  }
  return out;
}

/**
 * Before a name waits (phone review 2026-11-29: at the whole-map zoom important names were hidden with free room around them):
 * the nearest spot around its place — above, below, aside or a little diagonal — with its nearest edge at most `reach` px from
 * the place's point (the chip's centre at rest), clear of `taken` and on the screen. null: none within reach.
 */
export function nearSpot(base: Box, taken: readonly Box[], vw: number, vh: number, g: ChipGap, reach = NEAR_REACH_PX): { dx: number; dy: number } | null {
  const w = base.right - base.left;
  const h = base.bottom - base.top;
  for (const [dx, dy] of nearOffsets(w, h, reach)) {
    const r = { left: base.left + dx, right: base.right + dx, top: base.top + dy, bottom: base.bottom + dy };
    if (r.left < 4 || r.right > vw - 4 || r.top < 4 || r.bottom > vh - 4) continue;
    if (!taken.some((d) => clashes(r, d, g))) return { dx, dy };
  }
  return null;
}
