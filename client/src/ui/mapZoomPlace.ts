/**
 * Where the map's + / scale / − stack (MapZoomControls) sits: on the left edge, as near the middle of the screen as it can be,
 * clear of every HUD control there (the top-left column, a left-handed player's 👁 🗺 ☰ and jump / action buttons). Where the left
 * edge has no room tall enough (a phone on its side), the stack moves right, past the controls in the way; where the left half has
 * none (the park's ride card opened on a small phone), it takes the column nearest the right edge. Pure: the caller measures the controls.
 */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The space kept between the stack and any other control, and from the screen's edges (px). */
export const ZOOM_STACK_GAP = 8;

export function placeZoomStack(
  obstacles: readonly Rect[],
  vw: number,
  vh: number,
  w: number,
  h: number,
  inset: { left: number; top: number; bottom: number } = { left: 0, top: 0, bottom: 0 },
): { x: number; y: number } {
  const g = ZOOM_STACK_GAP;
  const top = inset.top + g;
  const bottom = vh - inset.bottom - g;
  const want = (vh - h) / 2;
  // the columns to try: the left edge, then just right of each control that reaches into the left part of the screen
  const xs = [inset.left + g, ...obstacles.filter((o) => o.left < vw / 2).map((o) => o.right + g)].sort((a, b) => a - b);
  const right = [vw - inset.left - g - w, ...obstacles.filter((o) => o.right > vw / 2).map((o) => o.left - g - w)].sort((a, b) => b - a);
  for (const x of [...xs.filter((x) => x + w <= vw / 2), ...right.filter((x) => x >= inset.left + g && x + w <= vw - g)]) {
    const inCol = obstacles.filter((o) => o.left < x + w + g && o.right > x - g).sort((a, b) => a.top - b.top);
    // the free bands down this column, and the spot in one nearest the middle
    let best: number | null = null;
    let from = top;
    const consider = (a: number, b: number) => {
      if (b - a < h) return;
      const y = Math.min(b - h, Math.max(a, want));
      if (best === null || Math.abs(y - want) < Math.abs(best - want)) best = y;
    };
    for (const o of inCol) {
      consider(from, Math.min(bottom, o.top - g));
      from = Math.max(from, o.bottom + g);
    }
    consider(from, bottom);
    if (best !== null) return { x, y: best };
  }
  return { x: inset.left + g, y: Math.max(top, want) };
}
