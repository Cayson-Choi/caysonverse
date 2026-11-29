/**
 * The play camera's zoom steps (owner 2026-11-29: "여기에도 + - 지도 표시가 있으면 좋겠어" — the map's nav-style + / − stack on the
 * normal third-person screen too). Pure, no three.js, no state.
 *
 * The play zoom is the third-person follow distance (orbit.distance), clamped to the wheel / pinch band (cameraControls.ts
 * ZOOM_BAND: CAMERA.minDistance 3.2 m .. CAMERA.maxDistance 18 m). The buttons move it in PLAY_ZOOM_STEPS even steps in log
 * distance (each press the same look of "closer" / "farther", about 1.33x apart), step 0 the closest, the last step the farthest.
 * The wheel and a pinch move the distance freely between them; `playZoomLevel` reads any distance back as a fractional step, so
 * the stack's indicator and the buttons' limits follow every way of zooming. + never goes past the closest step into first
 * person (the wheel's one-notch-past-the-end does; the buttons stop and dim there).
 */

import { ZOOM_BAND } from "./cameraControls";

/** How many steps the band is split into (7 levels: 3.2, 4.3, 5.7, 7.6, 10.1, 13.5, 18 m). */
export const PLAY_ZOOM_STEPS = 6;
/** A level this close to a whole step counts as on it (the buttons' limits; a wheel notch rarely lands exactly on a step). */
export const PLAY_STEP_EPS = 0.02;

export interface DistBand {
  min: number;
  max: number;
}

/** The follow distance (m) of a step (0 = the closest, PLAY_ZOOM_STEPS = the farthest), clamped. Fractional steps are fine. */
export function playStepDistance(step: number, band: DistBand = ZOOM_BAND): number {
  const s = Math.min(PLAY_ZOOM_STEPS, Math.max(0, step));
  if (!(band.max > band.min) || !(band.min > 0)) return band.min;
  return band.min * Math.pow(band.max / band.min, s / PLAY_ZOOM_STEPS);
}

/** Any follow distance read back as a fractional step, clamped into [0, PLAY_ZOOM_STEPS]. */
export function playZoomLevel(distance: number, band: DistBand = ZOOM_BAND): number {
  if (!(band.max > band.min) || !(band.min > 0) || !(distance > 0)) return 0;
  const l = (PLAY_ZOOM_STEPS * Math.log(distance / band.min)) / Math.log(band.max / band.min);
  return Math.min(PLAY_ZOOM_STEPS, Math.max(0, l));
}

/** The step + (closer) goes to from a level: the next whole step in (between steps: the nearer one past it). */
export function playStepCloser(level: number): number {
  return Math.max(0, Math.ceil(level - PLAY_STEP_EPS) - 1);
}
/** The step − (farther) goes to. */
export function playStepFarther(level: number): number {
  return Math.min(PLAY_ZOOM_STEPS, Math.floor(level + PLAY_STEP_EPS) + 1);
}
/** + is spent at the closest step, − at the farthest. */
export const canPlayCloser = (level: number): boolean => level > PLAY_STEP_EPS;
export const canPlayFarther = (level: number): boolean => level < PLAY_ZOOM_STEPS - PLAY_STEP_EPS;

/**
 * The indicator's knob: where it sits on the track as a share from the top (0 = the top, by the + button: the closest; 1 = the
 * bottom, by the −: the farthest), so the knob slides toward the button that was pressed.
 */
export function playKnobShare(level: number): number {
  return Math.min(1, Math.max(0, level / PLAY_ZOOM_STEPS));
}
