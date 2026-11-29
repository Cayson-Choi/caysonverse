import { describe, expect, it } from "vitest";
import { NearLatch, SHOW_FADE_S, SHOW_HOLD_S, clearShare, fadeToward } from "./showFade";

describe("NearLatch: the rooms behind the glass are wanted through a band and a hold (fix 2026-11-30)", () => {
  it("turns on under `enter` and off only over `leave`", () => {
    const l = new NearLatch(55, 71, 0);
    expect(l.update(60, 0)).toBe(false);
    expect(l.update(54.9, 1)).toBe(true);
    // the plaza's spawn (58 m from the café) and its walks about: no longer switches it off
    for (const d of [58, 63, 66, 70.9, 60]) expect(l.update(d, 2)).toBe(true);
    expect(l.update(71.1, 3)).toBe(false);
    expect(l.update(60, 4)).toBe(false);
  });

  it("never switches twice within the hold, whatever the distance does", () => {
    const l = new NearLatch(55, 71);
    expect(l.update(50, 10)).toBe(true);
    // a camera swinging across the whole band and out for a moment
    expect(l.update(80, 10 + SHOW_HOLD_S / 2)).toBe(true);
    expect(l.update(80, 10 + SHOW_HOLD_S + 0.01)).toBe(false);
    expect(l.update(40, 10 + SHOW_HOLD_S + 0.5)).toBe(false);
    expect(l.update(40, 10 + 2 * SHOW_HOLD_S + 0.02)).toBe(true);
  });

  it("an oscillating distance at the boundary switches at most once per hold", () => {
    const l = new NearLatch(55, 63);
    let flips = 0;
    let prev = false;
    for (let f = 0; f < 600; f++) {
      const t = f / 60;
      const on = l.update(59 + 8 * Math.sin(t * 9), t);
      if (on !== prev) flips++;
      prev = on;
    }
    expect(flips).toBeLessThanOrEqual(Math.ceil(10 / SHOW_HOLD_S) + 1);
  });

  it("reset forgets the state and the hold", () => {
    const l = new NearLatch(10, 20);
    l.update(5, 0);
    l.reset();
    expect(l.on).toBe(false);
    expect(l.update(5, 0.1)).toBe(true);
  });
});

describe("fadeToward / clearShare: a pane fades, it never pops", () => {
  it("takes SHOW_FADE_S to swing fully, in small steps at 60 fps", () => {
    let k = 0;
    let frames = 0;
    let biggest = 0;
    while (k < 1 && frames < 1000) {
      const next = fadeToward(k, 1, 1 / 60);
      biggest = Math.max(biggest, Math.abs(clearShare(next) - clearShare(k)));
      k = next;
      frames++;
    }
    expect(frames / 60).toBeCloseTo(SHOW_FADE_S, 1);
    expect(biggest).toBeLessThan(0.05);
    // and back
    while (k > 0) k = fadeToward(k, 0, 1 / 60);
    expect(k).toBe(0);
  });

  it("a long frame (a hitch) does not jump it: dt is clamped", () => {
    expect(fadeToward(0, 1, 2)).toBeCloseTo(0.1 / SHOW_FADE_S, 6);
    expect(fadeToward(0.5, 0.5, 0.016)).toBe(0.5);
    expect(fadeToward(0.2, 1, -1)).toBe(0.2);
  });

  it("clearShare is eased and clamped", () => {
    expect(clearShare(-1)).toBe(0);
    expect(clearShare(0)).toBe(0);
    expect(clearShare(0.5)).toBe(0.5);
    expect(clearShare(1)).toBe(1);
    expect(clearShare(2)).toBe(1);
    expect(clearShare(0.05)).toBeLessThan(0.05);
  });
});

describe("clearGlassMaterial: each drawn building's panes at their own fade", () => {
  it("setShown takes a clear share per box (default 1) and the shader reads it per box", async () => {
    const { clearGlassMaterial } = await import("./clearGlass");
    const g = clearGlassMaterial();
    g.setShown([[0, 0, 1, 1], [2, 2, 3, 3]], [0.25, 0.75]);
    const k = g.material.uniforms.uShownK!.value as number[];
    expect(k.slice(0, 2)).toEqual([0.25, 0.75]);
    expect(g.material.uniforms.uShownCount!.value).toBe(2);
    g.setShown([[0, 0, 1, 1]]);
    expect((g.material.uniforms.uShownK!.value as number[])[0]).toBe(1);
    expect(g.material.fragmentShader).toContain("return uShownK[ i ];");
    g.material.dispose();
  });
});
