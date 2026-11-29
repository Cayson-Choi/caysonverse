import { describe, it, expect } from "vitest";
import {
  OV_MIN_HEIGHT,
  OV_MAX_HEIGHT_FACTOR,
  OV_FIT_MARGIN,
  OV_FAR_FACTOR,
  overviewFar,
  overviewFitHeight,
  clampOverviewHeight,
  clampOverviewCenter,
  overviewPanDelta,
  overviewMinHeight,
  zoomAboutPoint,
  OV_MIN_SPAN_M,
} from "./overview";
import { worldDirection } from "./input";

// A wide test map (96 m x 52 m): the rules below (fit height, far plane) are about the map's shape, not about one scene.
// (The village's own camera far plane is far larger than the overview needs: VILLAGE_CAMERA_PLANES.)
const BOUNDS = { minX: -66, maxX: 30, minZ: -34, maxZ: 18 };
const MAP_W = BOUNDS.maxX - BOUNDS.minX;
const MAP_D = BOUNDS.maxZ - BOUNDS.minZ;
const FOV = (55 * Math.PI) / 180; // the camera vertical fov

describe("overview — fit height (whole map in frame, no hardcode)", () => {
  it("lands high enough that the map (with margin) fits at a landscape aspect", () => {
    const aspect = 1280 / 800; // 1.6
    const h = overviewFitHeight(MAP_W, MAP_D, FOV, aspect);
    // Visible half-extents on the ground at this height:
    const t = Math.tan(FOV / 2);
    const halfZ = h * t; // screen-vertical → world Z
    const halfX = h * t * aspect; // screen-horizontal → world X
    // Both map half-dims (with 5% margin) must fit.
    expect(halfZ).toBeGreaterThanOrEqual((MAP_D / 2) * OV_FIT_MARGIN - 1e-6);
    expect(halfX).toBeGreaterThanOrEqual((MAP_W / 2) * OV_FIT_MARGIN - 1e-6);
  });

  it("is width-bound on the wide map and grows as the viewport narrows", () => {
    const wide = overviewFitHeight(MAP_W, MAP_D, FOV, 1.6);
    const narrow = overviewFitHeight(MAP_W, MAP_D, FOV, 0.5); // portrait phone
    // The map is wider than deep (96 m vs current depth), and a narrower
    // viewport must back FURTHER away to still fit that width.
    expect(narrow).toBeGreaterThan(wide);
  });

  it("fits at a square aspect too (whole map, both axes)", () => {
    const h = overviewFitHeight(MAP_W, MAP_D, FOV, 1);
    const t = Math.tan(FOV / 2);
    expect(h * t).toBeGreaterThanOrEqual((MAP_D / 2) * OV_FIT_MARGIN - 1e-6);
    expect(h * t * 1).toBeGreaterThanOrEqual((MAP_W / 2) * OV_FIT_MARGIN - 1e-6);
  });
});

describe("overview — zoom (height) clamp", () => {
  it("clamps to the floor (never dive below OV_MIN_HEIGHT)", () => {
    const fit = 60;
    expect(clampOverviewHeight(5, fit)).toBe(OV_MIN_HEIGHT);
    expect(clampOverviewHeight(OV_MIN_HEIGHT - 100, fit)).toBe(OV_MIN_HEIGHT);
  });

  it("with the viewport's closest zoom: never below it, and a map smaller than it is shown whole", () => {
    expect(clampOverviewHeight(20, 191, 52.8)).toBe(52.8);
    expect(clampOverviewHeight(100, 191, 52.8)).toBe(100);
    expect(clampOverviewHeight(20, 40, 52.8)).toBe(40); // the floor never passes the ceiling
  });

  it("clamps to the ceiling (fit × factor: the whole map)", () => {
    const fit = 60;
    const ceil = fit * OV_MAX_HEIGHT_FACTOR;
    expect(clampOverviewHeight(fit * 5, fit)).toBeCloseTo(ceil, 6);
  });

  it("passes a mid-range height through untouched", () => {
    expect(clampOverviewHeight(40, 60)).toBe(40);
  });
});

describe("overview — the closest zoom (owner review 2026-11-29: a building and its surroundings, like a car navigation)", () => {
  const span = (h: number, aspect: number) => 2 * h * Math.tan(FOV / 2) * Math.min(1, aspect); // the shorter side's ground span
  it("the screen's shorter side spans OV_MIN_SPAN_M at the closest zoom, on a PC, a tall phone and a phone on its side", () => {
    for (const aspect of [1280 / 800, 390 / 844, 844 / 390]) {
      const h = overviewMinHeight(FOV, aspect, 10000);
      expect(span(h, aspect)).toBeCloseTo(OV_MIN_SPAN_M, 6);
    }
    expect(OV_MIN_SPAN_M).toBeGreaterThanOrEqual(50);
    expect(OV_MIN_SPAN_M).toBeLessThanOrEqual(60);
  });
  it("never below OV_MIN_HEIGHT, never above the whole-map fit", () => {
    expect(overviewMinHeight(FOV, 1.6, 30)).toBe(30);
    expect(overviewMinHeight(FOV, 1.6, 10000)).toBeGreaterThanOrEqual(OV_MIN_HEIGHT);
  });
});

describe("overview — zoom about a point (the cursor, between the fingers)", () => {
  const groundAt = (cx: number, cz: number, h: number, px: number, py: number, vw: number, vh: number) => {
    const mpp = (2 * h * Math.tan(FOV / 2)) / vh;
    return { x: cx + (px - vw / 2) * mpp, z: cz + (py - vh / 2) * mpp };
  };
  it("the ground under the point stays under it", () => {
    for (const [px, py] of [
      [100, 200],
      [1200, 50],
      [640, 400],
    ]) {
      const before = groundAt(5, -3, 150, px, py, 1280, 800);
      const c = zoomAboutPoint(5, -3, 150, 90, px, py, 1280, 800, FOV);
      const after = groundAt(c.x, c.z, 90, px, py, 1280, 800);
      expect(after.x).toBeCloseTo(before.x, 6);
      expect(after.z).toBeCloseTo(before.z, 6);
    }
  });
  it("about the screen's centre the centre does not move (the + / − buttons)", () => {
    expect(zoomAboutPoint(5, -3, 150, 90, 640, 400, 1280, 800, FOV)).toEqual({ x: 5, z: -3 });
  });
});

describe("overview — pan centre clamp (centre stays inside world bounds)", () => {
  it("clamps the centre to the world rectangle on every side", () => {
    expect(clampOverviewCenter(-999, 0, BOUNDS)).toEqual({ x: BOUNDS.minX, z: 0 });
    expect(clampOverviewCenter(999, 0, BOUNDS)).toEqual({ x: BOUNDS.maxX, z: 0 });
    expect(clampOverviewCenter(-18, -999, BOUNDS)).toEqual({ x: -18, z: BOUNDS.minZ });
    expect(clampOverviewCenter(-18, 999, BOUNDS)).toEqual({ x: -18, z: BOUNDS.maxZ });
  });

  it("passes an in-bounds centre through", () => {
    expect(clampOverviewCenter(-18, 0, BOUNDS)).toEqual({ x: -18, z: 0 });
  });
});

describe("overview — pan delta (pixels → world, height-scaled, grab-style)", () => {
  it("scales with height: the same drag pans further when zoomed out", () => {
    const near = overviewPanDelta(100, 0, 20, FOV, 800);
    const far = overviewPanDelta(100, 0, 60, FOV, 800);
    expect(Math.abs(far.dx)).toBeGreaterThan(Math.abs(near.dx));
    // 3× the height ⇒ 3× the world pan for the same pixel drag.
    expect(Math.abs(far.dx) / Math.abs(near.dx)).toBeCloseTo(3, 5);
  });

  it("is grab-style: dragging right moves the centre toward -X (world slides right)", () => {
    const p = overviewPanDelta(100, 0, 60, FOV, 800);
    expect(p.dx).toBeLessThan(0);
    expect(p.dz).toBeCloseTo(0, 6);
  });

  it("maps a full-viewport vertical drag to the on-ground world height at that camera height", () => {
    // A drag spanning the whole viewport height should pan by the full visible
    // world depth (2·h·tan(fov/2)).
    const h = 50;
    const p = overviewPanDelta(0, 800, h, FOV, 800);
    const worldSpan = 2 * h * Math.tan(FOV / 2);
    expect(Math.abs(p.dz)).toBeCloseTo(worldSpan, 5);
  });
});

describe("overview — far plane rides with the blend (a tall phone puts the camera past 200 m)", () => {
  const BASE_FAR = 200; // CAMERA_FAR
  const PHONE_ASPECT = 375 / 812;

  it("is exactly the normal far plane at ovT = 0, whatever the height (leaving the map restores the view)", () => {
    expect(overviewFar(BASE_FAR, 209.6, 0)).toBe(BASE_FAR);
    expect(overviewFar(BASE_FAR, 0, 0)).toBe(BASE_FAR);
    expect(overviewFar(BASE_FAR, 1e6, -0.5)).toBe(BASE_FAR);
    expect(overviewFar(BASE_FAR, 209.6, Number.NaN)).toBe(BASE_FAR);
  });

  it("stays at the normal far plane before the first overview frame (ovHeight 0) and for a low camera", () => {
    expect(overviewFar(BASE_FAR, 0, 1)).toBe(BASE_FAR);
    expect(overviewFar(BASE_FAR, 60, 1)).toBe(BASE_FAR); // 60 × 1.6 = 96 < 200
  });

  it("reaches OV_FAR_FACTOR x the camera height at the full map, and never goes down while the blend rises", () => {
    const h = 209.6;
    expect(overviewFar(BASE_FAR, h, 1)).toBeCloseTo(h * OV_FAR_FACTOR, 9);
    expect(overviewFar(BASE_FAR, h, 2)).toBeCloseTo(h * OV_FAR_FACTOR, 9); // clamped at 1
    let prev = overviewFar(BASE_FAR, h, 0);
    for (let i = 1; i <= 20; i++) {
      const f = overviewFar(BASE_FAR, h, i / 20);
      expect(f).toBeGreaterThanOrEqual(prev);
      prev = f;
    }
  });

  it("covers the whole map from the highest allowed camera, at any screen shape (the blank-map bug at 375×812)", () => {
    // Worst case: the highest zoom-out, the pan centre at one corner of the map, looking at the far corner.
    for (const aspect of [0.3, PHONE_ASPECT, 1, 1.6, 2.4]) {
      const ovHeight = overviewFitHeight(MAP_W, MAP_D, FOV, aspect) * OV_MAX_HEIGHT_FACTOR;
      const farthestCorner = Math.sqrt(ovHeight ** 2 + MAP_W ** 2 + MAP_D ** 2);
      expect(overviewFar(BASE_FAR, ovHeight, 1)).toBeGreaterThanOrEqual(farthestCorner);
    }
    // And the bug itself: at 375×812 the fit height is past the old far plane.
    expect(overviewFitHeight(MAP_W, MAP_D, FOV, PHONE_ASPECT)).toBeGreaterThan(BASE_FAR);
  });
});

describe("overview — screen-relative movement uses a fixed yaw of 0 (W = north/-Z)", () => {
  it("W drives -Z, S drives +Z, D drives +X, A drives -X (screen basis, yaw 0)", () => {
    const near = (v: { x: number; z: number }, x: number, z: number) => {
      expect(v.x).toBeCloseTo(x, 9);
      expect(v.z).toBeCloseTo(z, 9);
    };
    near(worldDirection({ forward: 1, right: 0 }, 0), 0, -1); // W north
    near(worldDirection({ forward: -1, right: 0 }, 0), 0, 1); // S south
    near(worldDirection({ forward: 0, right: 1 }, 0), 1, 0); // D east
    near(worldDirection({ forward: 0, right: -1 }, 0), -1, 0); // A west
  });
});
