import { describe, expect, it } from "vitest";
import { CAMERA } from "./constants";
import { ZOOM_BAND } from "./cameraControls";
import {
  PLAY_ZOOM_STEPS,
  canPlayCloser,
  canPlayFarther,
  playKnobShare,
  playStepCloser,
  playStepDistance,
  playStepFarther,
  playZoomLevel,
} from "./playZoom";

describe("the play camera's zoom steps (owner 2026-11-29: + / − on the play screen too)", () => {
  it("runs over the wheel / pinch band, closest at step 0, evenly in log distance", () => {
    expect(ZOOM_BAND.min).toBe(CAMERA.minDistance);
    expect(ZOOM_BAND.max).toBe(CAMERA.maxDistance);
    expect(playStepDistance(0)).toBeCloseTo(CAMERA.minDistance, 9);
    expect(playStepDistance(PLAY_ZOOM_STEPS)).toBeCloseTo(CAMERA.maxDistance, 9);
    const ratios: number[] = [];
    for (let s = 0; s < PLAY_ZOOM_STEPS; s++) ratios.push(playStepDistance(s + 1) / playStepDistance(s));
    for (const r of ratios) expect(r).toBeCloseTo(ratios[0]!, 9);
    expect(ratios[0]!).toBeGreaterThan(1.2);
    expect(ratios[0]!).toBeLessThan(1.5);
  });

  it("clamps steps and distances into the band", () => {
    expect(playStepDistance(-3)).toBeCloseTo(CAMERA.minDistance, 9);
    expect(playStepDistance(99)).toBeCloseTo(CAMERA.maxDistance, 9);
    expect(playZoomLevel(1)).toBe(0);
    expect(playZoomLevel(100)).toBe(PLAY_ZOOM_STEPS);
    expect(playZoomLevel(0)).toBe(0);
    expect(playZoomLevel(Number.NaN)).toBe(0);
  });

  it("reads every step's distance back as that step, and the first-visit 6 m between steps 2 and 3", () => {
    for (let s = 0; s <= PLAY_ZOOM_STEPS; s++) expect(playZoomLevel(playStepDistance(s))).toBeCloseTo(s, 9);
    const l = playZoomLevel(CAMERA.distance);
    expect(l).toBeGreaterThan(2);
    expect(l).toBeLessThan(3);
  });

  it("+ goes one whole step closer, − one farther; from between steps to the nearer one past it", () => {
    expect(playStepCloser(3)).toBe(2);
    expect(playStepFarther(3)).toBe(4);
    expect(playStepCloser(2.4)).toBe(2);
    expect(playStepFarther(2.4)).toBe(3);
    // a hair off a step counts as on it
    expect(playStepCloser(3.01)).toBe(2);
    expect(playStepFarther(2.99)).toBe(4);
    expect(playStepCloser(0)).toBe(0);
    expect(playStepFarther(PLAY_ZOOM_STEPS)).toBe(PLAY_ZOOM_STEPS);
  });

  it("dims + at the closest step and − at the farthest", () => {
    expect(canPlayCloser(0)).toBe(false);
    expect(canPlayCloser(0.01)).toBe(false);
    expect(canPlayCloser(0.5)).toBe(true);
    expect(canPlayFarther(PLAY_ZOOM_STEPS)).toBe(false);
    expect(canPlayFarther(PLAY_ZOOM_STEPS - 0.01)).toBe(false);
    expect(canPlayFarther(PLAY_ZOOM_STEPS - 0.5)).toBe(true);
  });

  it("the indicator's knob: top (by +) at the closest, bottom (by −) at the farthest", () => {
    expect(playKnobShare(0)).toBe(0);
    expect(playKnobShare(PLAY_ZOOM_STEPS)).toBe(1);
    expect(playKnobShare(PLAY_ZOOM_STEPS / 2)).toBeCloseTo(0.5, 9);
    expect(playKnobShare(-1)).toBe(0);
    expect(playKnobShare(99)).toBe(1);
  });
});
