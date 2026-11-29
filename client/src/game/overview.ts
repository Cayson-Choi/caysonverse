/**
 * Overview (top-down whole-map) camera math — pure, no three.js, no state
 * (design 20). The overview mode lifts the camera straight up and looks down so
 * the ENTIRE map fits in one frame (maze + lounge + lecture hall), with drag pan
 * and wheel/pinch zoom. These helpers are the tested core; the mutable pan/zoom
 * state lives in viewState and the three.js camera work in CameraRig.
 *
 * Framing derivation (three.js `fov` is the VERTICAL field of view):
 *   - screen-VERTICAL maps to world Z (the top-down up-vector is -Z ⇒ north up),
 *     visible half-extent on the ground = h·tan(fov/2);
 *   - screen-HORIZONTAL maps to world X, visible half-extent = h·tan(fov/2)·aspect.
 * To fit a `mapW × mapD` map with a small margin we take the higher of the two
 * required heights — so nothing is hardcoded and any aspect fits the whole map.
 */

/** Clamp helper (module-local; keeps this file dependency-free). */
function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Extra fraction of the map kept as empty margin around the framed overview (~5%). */
export const OV_FIT_MARGIN = 1.05;

/** Lowest the overview camera may zoom to (m) — close enough to read one corridor. */
export const OV_MIN_HEIGHT = 15;

/**
 * The closest the map zooms in (owner review 2026-11-29, "like a car navigation"): the screen's SHORTER side still spans about this
 * many metres of ground, so a building and what is around it stay in view (15 m showed a strip of pavement).
 */
export const OV_MIN_SPAN_M = 55;

/**
 * The lowest camera height (m) for a viewport: its shorter side spans OV_MIN_SPAN_M (vertical span 2·h·tan(fov/2), horizontal that
 * times `aspect`), never below OV_MIN_HEIGHT nor above the whole-map fit `fitHeight` (a small map is shown whole).
 */
export function overviewMinHeight(fovRad: number, aspect: number, fitHeight: number): number {
  const t = Math.tan(fovRad / 2);
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const h = t > 0 ? OV_MIN_SPAN_M / (2 * t * Math.min(1, a)) : OV_MIN_HEIGHT;
  const floor = Math.max(OV_MIN_HEIGHT, h);
  return fitHeight > 0 ? Math.min(floor, fitHeight) : floor;
}

/** Highest zoom-out, as a multiple of the whole-map fit height: the whole map (zoom step 0, overviewZoom.ts), what the map opens on. */
export const OV_MAX_HEIGHT_FACTOR = 1;

/** An axis-aligned world rectangle (WORLD_BOUNDS shape). */
export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * Camera height (m) at which a `mapW × mapD` map fully fits under a `fovRad`
 * vertical FOV at viewport `aspect` (w/h), with `OV_FIT_MARGIN` breathing room.
 * The MAX of the depth-bound and width-bound heights fits BOTH axes.
 */
export function overviewFitHeight(
  mapW: number,
  mapD: number,
  fovRad: number,
  aspect: number,
  margin = OV_FIT_MARGIN,
): number {
  const t = Math.tan(fovRad / 2);
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const hForDepth = ((mapD / 2) * margin) / t; // fit world Z in the screen vertical
  const hForWidth = ((mapW / 2) * margin) / (t * safeAspect); // fit world X in the screen horizontal
  return Math.max(hForDepth, hForWidth);
}

/** A map opened on one place (the guide's "지도에서 보기") starts at this share of the whole-map fit height: zoomed in on it. */
export const OV_FOCUS_HEIGHT = 0.4;

/** The far plane is kept at least this multiple of the overview camera height (see overviewFar). */
export const OV_FAR_FACTOR = 1.6;

/**
 * The camera's far plane (m) while the overview blend is `ovT` (0 = normal view, 1 = the
 * map). On a tall phone the whole-map fit is width-limited and puts the camera over 200 m
 * up (209 m at 375×812), past the normal far plane, which would clip the entire map away;
 * so the far plane rises toward `OV_FAR_FACTOR × ovHeight` with the blend. Never below
 * `baseFar`, continuous in `ovT`, and exactly `baseFar` at ovT = 0 (so leaving the map
 * restores the normal view bit for bit). `ovHeight` is 0 until the first overview frame.
 */
export function overviewFar(baseFar: number, ovHeight: number, ovT: number): number {
  if (!(ovT > 0)) return baseFar;
  const t = ovT > 1 ? 1 : ovT;
  const target = Math.max(baseFar, ovHeight * OV_FAR_FACTOR);
  return baseFar + (target - baseFar) * t;
}

/**
 * Clamp the overview camera height into [minHeight, fitHeight·OV_MAX_HEIGHT_FACTOR] (`minHeight`: overviewMinHeight for the
 * viewport, OV_MIN_HEIGHT when not given).
 * `fitHeight` is the current whole-map fit (aspect-dependent), so the ceiling
 * tracks the viewport and the user can never zoom so far the map is a speck nor
 * so close they lose the overview purpose.
 */
export function clampOverviewHeight(height: number, fitHeight: number, minHeight = OV_MIN_HEIGHT): number {
  const ceil = fitHeight * OV_MAX_HEIGHT_FACTOR;
  return clamp(height, Math.min(minHeight, ceil), ceil);
}

/**
 * Keep the pan CENTRE inside the world rectangle (design 20 — the centre never
 * leaves the map). Independent per axis; returns a fresh `{x, z}`.
 */
export function clampOverviewCenter(x: number, z: number, bounds: Bounds): { x: number; z: number } {
  return { x: clamp(x, bounds.minX, bounds.maxX), z: clamp(z, bounds.minZ, bounds.maxZ) };
}

/**
 * Convert a pointer drag (pixels) into a world-space pan of the overview centre,
 * grab-style (the world follows the finger, so the centre moves OPPOSITE the
 * drag). Scaled by the on-ground metres-per-pixel at this camera `height`, so the
 * same drag pans further when zoomed out. Screen X → world X (east +), screen Y
 * down → world Z (south +), matching the -Z-up top-down basis.
 */
export function overviewPanDelta(
  dxPx: number,
  dyPx: number,
  height: number,
  fovRad: number,
  viewportHpx: number,
): { dx: number; dz: number } {
  const worldPerPx = viewportHpx > 0 ? (2 * height * Math.tan(fovRad / 2)) / viewportHpx : 0;
  return { dx: -dxPx * worldPerPx, dz: -dyPx * worldPerPx };
}

/**
 * The overview centre after a zoom from height `h0` to `h1` about a screen point (`px`, `py` in the canvas's `vw` x `vh` px): the
 * ground under that point stays under it, as a map app zooms about the cursor or between the fingers. Screen X → world X, screen Y
 * down → world Z (the -Z-up top-down basis, like overviewPanDelta). Clamp the result with clampOverviewCenter.
 */
export function zoomAboutPoint(
  cx: number,
  cz: number,
  h0: number,
  h1: number,
  px: number,
  py: number,
  vw: number,
  vh: number,
  fovRad: number,
): { x: number; z: number } {
  if (!(vh > 0)) return { x: cx, z: cz };
  const k = (2 * Math.tan(fovRad / 2)) / vh; // metres per px per metre of height
  const d = (h0 - h1) * k;
  return { x: cx + (px - vw / 2) * d, z: cz + (py - vh / 2) * d };
}
