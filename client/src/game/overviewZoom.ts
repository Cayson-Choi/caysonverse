/**
 * The map's zoom steps (owner 2026-11-29: "실제 네비처럼 + - 버튼"). Pure, no three.js, no state.
 *
 * The map's zoom is its camera height (viewState.ovHeight), from the whole-map fit (step 0: the whole village, what the map opens
 * on) down to the viewport's closest zoom (overview.ts overviewMinHeight, the last step). The steps are spaced evenly in log height, about OV_STEP_RATIO apart, so each press of
 * + or − looks like the same zoom. The wheel and a pinch move the height freely between them; `zoomLevel` reads any height back as
 * a fractional step, so the buttons, the scale readout and the labels' level of detail (mapLabelLod.ts) follow every way of zooming.
 */

/** Each step is about this share of the height above it (0.6: a press shows the map about 1.7x as close; with the closest zoom a 55 m view, a phone gets 3 steps past the whole map). */
export const OV_STEP_RATIO = 0.6;
/** A level this close to a whole step counts as on it (the buttons' limits, the labels' steps): the glide ends a hair short. */
export const OV_STEP_EPS = 0.02;

/** How many steps past 0 (the whole map) a map with this fit has: at least 1, the last one exactly the lowest height. */
export function maxZoomStep(fitHeight: number, minHeight: number): number {
  if (!(fitHeight > minHeight) || !(minHeight > 0)) return 1;
  return Math.max(1, Math.round(Math.log(fitHeight / minHeight) / Math.log(1 / OV_STEP_RATIO)));
}

/** The camera height (m) of a step (0 = the fit, maxStep = the lowest), clamped into the steps. Fractional steps are fine. */
export function stepHeight(step: number, fitHeight: number, minHeight: number): number {
  const n = maxZoomStep(fitHeight, minHeight);
  const s = Math.min(n, Math.max(0, step));
  if (!(fitHeight > minHeight)) return Math.max(fitHeight, minHeight);
  return fitHeight * Math.pow(minHeight / fitHeight, s / n);
}

/** Any height read back as a fractional step: 0 at the fit (below 0 a touch past it), maxStep at the lowest height. */
export function zoomLevel(height: number, fitHeight: number, minHeight: number): number {
  if (!(fitHeight > minHeight) || !(height > 0)) return 0;
  const n = maxZoomStep(fitHeight, minHeight);
  return (n * Math.log(fitHeight / height)) / Math.log(fitHeight / minHeight);
}

/** The step + goes to from a level: the next whole step in (a map between steps goes to the nearer one past it). */
export function stepIn(level: number, maxStep: number): number {
  return Math.min(maxStep, Math.floor(level + OV_STEP_EPS) + 1);
}
/** The step − goes to: the next whole step out. */
export function stepOut(level: number): number {
  return Math.max(0, Math.ceil(level - OV_STEP_EPS) - 1);
}
/** + is spent at the closest step, − at the whole map. */
export const canZoomIn = (level: number, maxStep: number): boolean => level < maxStep - OV_STEP_EPS;
export const canZoomOut = (level: number): boolean => level > OV_STEP_EPS;

/** The round distances a scale shows, like a car navigation's (50 cm at the closest zoom .. 5 km). */
export const SCALE_STEPS_M: readonly number[] = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
/** The scale bar's longest length on screen (px): the readout shows the longest round distance that fits in it. */
export const SCALE_BAR_MAX_PX = 44;

/**
 * The scale readout for `metresPerPx` (ground metres per screen px): the longest round distance whose bar is at most
 * SCALE_BAR_MAX_PX long, its text ("20 m", "1 km") and its bar length in px.
 */
export function mapScale(metresPerPx: number, maxPx = SCALE_BAR_MAX_PX): { metres: number; text: string; px: number } {
  const mpp = metresPerPx > 0 && Number.isFinite(metresPerPx) ? metresPerPx : 1;
  let metres = SCALE_STEPS_M[0]!;
  for (const m of SCALE_STEPS_M) if (m / mpp <= maxPx) metres = m;
  return { metres, text: scaleText(metres), px: metres / mpp };
}

/** "50 cm", "20 m", "1 km", "1.5 km". */
export function scaleText(metres: number): string {
  if (metres < 1) return `${Math.round(metres * 100)} cm`;
  if (metres >= 1000) return `${Number((metres / 1000).toFixed(1))} km`;
  return `${Math.round(metres)} m`;
}

/**
 * One frame of the buttons' glide toward `goal` (m), in log height so a glide looks the same at any zoom: about 90% of the way in
 * a quarter second. Returns the new height and whether it arrived (snapped onto the goal).
 */
export function glideHeight(height: number, goal: number, dt: number): { height: number; done: boolean } {
  if (!(height > 0) || !(goal > 0)) return { height: goal, done: true };
  const k = 1 - Math.exp(-Math.max(0, dt) * 9);
  const lh = Math.log(height);
  const lg = Math.log(goal);
  const next = lh + (lg - lh) * k;
  if (Math.abs(lg - next) < 0.004) return { height: goal, done: true };
  return { height: Math.exp(next), done: false };
}

/** The wheel's zoom: a notch (deltaY 100) is about 15% higher or lower, the same feel at any height. */
export function wheelHeight(height: number, deltaY: number): number {
  const d = Math.max(-400, Math.min(400, deltaY));
  return height * Math.exp(d * 0.0014);
}

/** A pinch's zoom: the map follows the fingers (spread twice as wide = half the height). */
export function pinchHeight(height: number, prevSpreadPx: number, currSpreadPx: number): number {
  if (!(prevSpreadPx > 0) || !(currSpreadPx > 0)) return height;
  return height * (prevSpreadPx / currSpreadPx);
}

/** When the map was last pinched (performance.now()): a place's name under a pinching finger does not open its card on the lift. */
export const ovGesture = { pinchAt: 0 };
/** A lift this soon after a pinch is the pinch's, not a tap. */
export const PINCH_TAP_GUARD_MS = 400;

/**
 * Where the + / − buttons centre the map (owner review 2026-11-29: a car navigation keeps the car in view while it zooms): on the
 * player, kept inside the map's bounds; null when the player is outside the map's area (then the screen's centre stays put).
 */
export function zoomFollowCenter(
  px: number,
  pz: number,
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
): { x: number; z: number } | null {
  if (!Number.isFinite(px) || !Number.isFinite(pz) || px < b.minX || px > b.maxX || pz < b.minZ || pz > b.maxZ) return null;
  return { x: px, z: pz };
}

/** One frame of the centre's glide toward `goal`, at the height glide's pace (glideHeight): the two arrive together. */
export function glideCenter(x: number, z: number, goal: { x: number; z: number }, dt: number): { x: number; z: number } {
  const k = 1 - Math.exp(-Math.max(0, dt) * 9);
  return { x: x + (goal.x - x) * k, z: z + (goal.z - z) * k };
}
