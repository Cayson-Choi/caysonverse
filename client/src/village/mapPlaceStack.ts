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

/** The space kept between two chips (px). A phone's chips take a press a little taller than they look (mapPlaces.css). */
export interface ChipGap {
  x: number;
  y: number;
}
export const CHIP_GAP_FINE: ChipGap = { x: 4, y: 2 };
export const CHIP_GAP_COARSE: ChipGap = { x: 2, y: 2 };

export type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
export const clashes = (r: Box, d: Box, g: ChipGap) => r.left < d.right + g.x && r.right > d.left - g.x && r.top < d.bottom + g.y && r.bottom > d.top - g.y;

/**
 * From which zoom (screen px per metre of ground) each name shows, so that names fixed on their places never overlap. `chips` in order of
 * importance: ground point and size in px. Two names stop overlapping at one zoom (the smaller of the zooms at which they part sideways
 * or up and down); a name waits for that zoom against every more important name that is showing by then. Once shown it stays while
 * zooming in.
 */
export function revealScales(chips: ReadonlyArray<{ x: number; z: number; w: number; h: number }>, g: ChipGap): number[] {
  const out: number[] = [];
  chips.forEach((c, i) => {
    let min = 0;
    for (let j = 0; j < i; j++) {
      const d = chips[j]!;
      const apart = Math.min(((c.w + d.w) / 2 + g.x) / Math.max(1e-6, Math.abs(c.x - d.x)), ((c.h + d.h) / 2 + g.y) / Math.max(1e-6, Math.abs(c.z - d.z)));
      if (apart > out[j]!) min = Math.max(min, apart);
    }
    out.push(min);
  });
  return out;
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

/**
 * The same four sides, with the places' names (`chips`) in mind: of the sides on the screen and clear of the HUD, the one covering the
 * least of the names (the first of equals: above, below, right, left). None: meTagSpot's own way out.
 */
export function meTagAmong(cx: number, cy: number, r: number, w: number, h: number, hud: readonly Box[], chips: readonly Box[], vw: number, vh: number): { x: number; y: number } {
  const g = ME_TAG_GAP;
  let best: { x: number; y: number } | null = null;
  let least = Infinity;
  for (const [ox, oy] of [[0, -(r + g + h / 2)], [0, r + g + h / 2], [r + g + w / 2, 0], [-(r + g + w / 2), 0]] as const) {
    const x = cx + ox;
    const y = cy + oy;
    const b = { left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
    if (b.left < 4 || b.right > vw - 4 || b.top < 4 || b.bottom > vh - 4) continue;
    if (hud.some((d) => clashes(b, d, { x: 2, y: 2 }))) continue;
    let over = 0;
    for (const c of chips) over += Math.max(0, Math.min(b.right, c.right) - Math.max(b.left, c.left)) * Math.max(0, Math.min(b.bottom, c.bottom) - Math.max(b.top, c.top));
    if (over < least - 1) {
      least = over;
      best = { x, y };
    }
  }
  return best ?? meTagSpot(cx, cy, r, w, h, hud, vw, vh);
}
