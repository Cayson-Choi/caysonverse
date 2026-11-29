import { describe, expect, it } from "vitest";
import { DECLUTTER, NAMETAG_CAP, NAMETAG_FADE_END } from "./constants";
import {
  declutter,
  roundRobinIndices,
  selectNametags,
  type NametagCandidate,
  type TagOffset,
  type TagRect,
} from "./nametagSelect";

const cand = (i: number, o: Partial<NametagCandidate> = {}): NametagCandidate => ({
  id: `p${String(i).padStart(3, "0")}`,
  dist: 1 + i * 0.2,
  onScreen: true,
  speaking: false,
  pinned: false,
  ...o,
});

describe("selectNametags", () => {
  it("uses the spec cap of 15", () => {
    expect(NAMETAG_CAP).toBe(15);
  });

  it("100 on-screen students → exactly the 15 nearest", () => {
    const s = selectNametags(Array.from({ length: 100 }, (_, i) => cand(i)), "nearby");
    expect(s.size).toBe(15);
    expect(s.has("p000")).toBe(true);
    expect(s.has("p015")).toBe(false);
  });

  it("adds far speakers and teachers on top of the nearest 15", () => {
    const c = Array.from({ length: 100 }, (_, i) => cand(i));
    c[90] = cand(90, { speaking: true });
    c[95] = cand(95, { pinned: true });
    const s = selectNametags(c, "nearby");
    expect(s.size).toBe(17);
    expect(s.has("p090") && s.has("p095")).toBe(true);
  });

  it("a speaker or teacher who is already among the nearest 15 does not take an extra slot", () => {
    const c = Array.from({ length: 40 }, (_, i) => cand(i));
    c[2] = cand(2, { speaking: true });
    c[3] = cand(3, { pinned: true });
    expect(selectNametags(c, "nearby").size).toBe(15);
  });

  it("never shows off-screen or ≥ 30 m candidates, even speakers", () => {
    const c = [
      cand(0, { id: "near" }),
      cand(1, { id: "offscreen-speaker", onScreen: false, speaking: true }),
      cand(2, { id: "offscreen-teacher", onScreen: false, pinned: true }),
      cand(3, { id: "far-speaker", dist: NAMETAG_FADE_END, speaking: true }),
      cand(4, { id: "farther-teacher", dist: NAMETAG_FADE_END + 20, pinned: true }),
      cand(5, { id: "just-in-range", dist: NAMETAG_FADE_END - 0.01, speaking: true }),
    ];
    for (const mode of ["nearby", "all"] as const) {
      const s = selectNametags(c, mode);
      expect([...s].sort()).toEqual(["just-in-range", "near"]);
    }
  });

  it("mode 'all' keeps every eligible; mode 'off' shows none", () => {
    const c = Array.from({ length: 100 }, (_, i) => cand(i, { dist: 1 + i * 0.25 }));
    const all = selectNametags(c, "all");
    // dist = 1 + 0.25 i < 30  ⇔  i < 116 → all 100 are in range.
    expect(all.size).toBe(100);
    const withFar = [...c, cand(200, { dist: 45 }), cand(201, { onScreen: false })];
    expect(selectNametags(withFar, "all").size).toBe(100);
    expect(selectNametags(withFar, "off").size).toBe(0);
    // Even a speaker or the teacher is hidden in "off".
    expect(
      selectNametags([cand(0, { speaking: true }), cand(1, { pinned: true })], "off").size,
    ).toBe(0);
  });

  it("breaks distance ties by id, so the choice is stable whatever the input order", () => {
    const tied = Array.from({ length: 20 }, (_, i) => cand(i, { dist: 5 }));
    const a = selectNametags(tied, "nearby");
    const b = selectNametags([...tied].reverse(), "nearby");
    expect([...a].sort()).toEqual([...b].sort());
    expect(a.has("p014") && !a.has("p015")).toBe(true);
  });

  it("honours a custom cap and an empty candidate list", () => {
    const c = Array.from({ length: 10 }, (_, i) => cand(i));
    expect(selectNametags(c, "nearby", 3).size).toBe(3);
    expect(selectNametags([], "nearby").size).toBe(0);
  });
});

describe("declutter", () => {
  const a: TagRect = { id: "a", x: 100, y: 100, w: 80, h: 20, dist: 5 };
  const b: TagRect = { ...a, id: "b", x: 110, dist: 6 };
  const c: TagRect = { ...a, id: "c", x: 105, dist: 7 };
  const lifts = (m: Map<string, TagOffset>) => new Map([...m].map(([id, o]) => [id, o.lift]));
  /** Boxes after the moves, to check that nothing overlaps and the gaps. */
  const placedOf = (rs: TagRect[], m: Map<string, TagOffset>) =>
    rs.map((r) => ({ ...r, x: r.x + m.get(r.id)!.shift, y: r.y - m.get(r.id)!.lift }));
  const gapBetween = (p: TagRect, q: TagRect) =>
    Math.max(Math.abs(p.x - q.x) - (p.w + q.w) / 2, Math.abs(p.y - q.y) - (p.h + q.h) / 2);

  it("separate tags stay put; the farther of two overlapping lifts by h + gap; a third stacks above both", () => {
    const l = lifts(declutter([c, b, a]));
    expect(l.get("a")).toBe(0);
    expect(l.get("b")).toBe(22);
    expect(l.get("c")).toBe(44);
  });

  it("tags that do not overlap are never moved", () => {
    const apartX: TagRect = { ...a, id: "x", x: 300 }; // 200 px to the right
    const apartY: TagRect = { ...a, id: "y", y: 160 }; // 60 px lower
    const m = declutter([a, apartX, apartY]);
    for (const id of ["a", "x", "y"]) expect(m.get(id)).toEqual({ lift: 0, shift: 0 });
  });

  it("the nearer tag keeps its place whatever order the rects arrive in", () => {
    const forward = declutter([a, b]);
    const backward = declutter([b, a]);
    expect(forward.get("a")).toEqual({ lift: 0, shift: 0 });
    expect(backward.get("a")).toEqual({ lift: 0, shift: 0 });
    expect(backward.get("b")!.lift).toBe(22);
  });

  it("a lifted tag clears its neighbour by the gap, and touching tags count as overlapping", () => {
    expect(declutter([a, b], 3, 2).get("b")!.lift).toBe(22);
    expect(declutter([a, b], 3, 6).get("b")!.lift).toBe(26);
    // exactly adjacent (no gap) still counts as touching: one of the two moves (the upper one, a, by the gap)
    const flush: TagRect = { ...a, id: "f", y: 120, dist: 6 };
    const m = declutter([a, flush], 3, 2);
    expect(m.get("f")).toEqual({ lift: 0, shift: 0 });
    expect(m.get("a")!.lift).toBeCloseTo(2, 9);
  });

  // owner 2026-11-30: "특정 각도에서 보면 안내원 이름표가 위로 많이 올라가 있는 경우가 있다" — the guide's tag rested a few px above the
  // player's (he stood a little behind), overlapped it by a few px, and stepped up a WHOLE tag height + gap: far above his hat.
  it("a tag that rests partly above the other lifts only by the overlap + gap, ending touching it", () => {
    const near: TagRect = { id: "self", x: 195, y: 399, w: 46, h: 19, dist: 9 };
    const guide: TagRect = { id: "guide", x: 182, y: 345, w: 49, h: 19, dist: 10 }; // its bottom 14 px into the other's top...
    guide.y = near.y - 19 + 6; // ...rests 13 px higher: 6 px of overlap
    const m = declutter([near, guide]);
    expect(m.get("self")).toEqual({ lift: 0, shift: 0 });
    expect(m.get("guide")!.lift).toBeCloseTo(6 + DECLUTTER.gapPx, 9); // the old full step was 21
    const [p, q] = placedOf([near, guide], m);
    expect(gapBetween(p, q)).toBeCloseTo(DECLUTTER.gapPx, 9);
  });

  it("the same holds the other way round: the PLAYER's own tag is the farther one", () => {
    const guide: TagRect = { id: "guide", x: 210, y: 405, w: 49, h: 19, dist: 9 };
    const self: TagRect = { id: "self", x: 195, y: 405 - 19 + 9, w: 46, h: 19, dist: 10 };
    const m = declutter([self, guide]);
    expect(m.get("guide")).toEqual({ lift: 0, shift: 0 });
    expect(m.get("self")!.lift).toBeCloseTo(9 + DECLUTTER.gapPx, 9); // rests 10 px higher: 9 px of overlap
  });

  it("a farther tag resting LOWER than the nearer one does not climb through it: the upper (nearer) one moves up a little", () => {
    const low: TagRect = { ...a, id: "low", y: a.y + 12, dist: 6 }; // farther, but 12 px lower on screen
    const m = declutter([a, low]);
    expect(m.get("low")).toEqual({ lift: 0, shift: 0 });
    expect(m.get("a")!.lift).toBeCloseTo(8 + DECLUTTER.gapPx, 9); // not 12 + 20 + 2
  });

  it("never moves a tag more than one tag height + gap to clear one other tag, even standing in exactly the same spot", () => {
    for (let dy = -30; dy <= 30; dy += 3) {
      for (let dx = -60; dx <= 60; dx += 7) {
        const r: TagRect = { ...a, id: "r", x: a.x + dx, y: a.y + dy, dist: 6 };
        const all = declutter([a, r]);
        const moved = [...all.values()].filter((o) => o.lift > 0 || o.shift !== 0);
        expect(moved.length).toBeLessThanOrEqual(1); // one of the two moves, the other stays
        for (const o of all.values()) {
          expect(o.lift).toBeLessThanOrEqual(a.h + DECLUTTER.gapPx + 1e-9);
          expect(Math.abs(o.shift)).toBeLessThanOrEqual(DECLUTTER.maxShiftFrac * r.w + 1e-9);
        }
        const [p, q] = placedOf([a, r], all);
        expect(gapBetween(p, q)).toBeGreaterThanOrEqual(DECLUTTER.gapPx - 1e-9); // clear...
        if (moved.length) expect(gapBetween(p, q)).toBeCloseTo(DECLUTTER.gapPx, 9); // ...and touching
      }
    }
  });

  it("only overlapping the other's edge, a tag steps a little sideways instead of up (and stays over its head)", () => {
    const edge: TagRect = { ...a, id: "e", x: a.x + 72, dist: 6 }; // 8 px overlap of 80-wide tags
    const m = declutter([a, edge]).get("e")!;
    expect(m.lift).toBe(0);
    expect(m.shift).toBeCloseTo(8 + DECLUTTER.gapPx, 9); // to the right, away from the other
    const left: TagRect = { ...a, id: "l", x: a.x - 70, dist: 6 };
    expect(declutter([a, left]).get("l")!.shift).toBeCloseTo(-(10 + DECLUTTER.gapPx), 9);
    // a big horizontal overlap with a small vertical one goes up, not far sideways
    const above: TagRect = { ...a, id: "u", x: a.x + 20, y: a.y - 16, dist: 6 };
    const u = declutter([a, above]).get("u")!;
    expect(u.shift).toBe(0);
    expect(u.lift).toBeCloseTo(4 + DECLUTTER.gapPx, 9);
    // with sideways moves off, it lifts
    expect(declutter([a, edge], 3, 2, 0).get("e")).toEqual({ lift: 22, shift: 0 });
  });

  it("a sideways step that would land on a third tag lifts instead", () => {
    const blocker: TagRect = { ...a, id: "k", x: a.x + 160, dist: 5.5 };
    const edge: TagRect = { ...a, id: "e", x: a.x + 72, dist: 6 };
    const m = declutter([a, blocker, edge]);
    const rs = placedOf([a, blocker, edge], m);
    for (let i = 0; i < rs.length; i++)
      for (let j = i + 1; j < rs.length; j++) expect(gapBetween(rs[i], rs[j])).toBeGreaterThanOrEqual(DECLUTTER.gapPx - 1e-9);
    expect(m.get("e")!.lift).toBeGreaterThan(0);
  });

  it("gives up after maxSteps moves (bounded work)", () => {
    const pile: TagRect[] = Array.from({ length: 12 }, (_, i) => ({
      id: `t${String(i).padStart(2, "0")}`,
      x: 100,
      y: 100,
      w: 80,
      h: 20,
      dist: 5 + i,
    }));
    const l = lifts(declutter(pile));
    const maxLift = DECLUTTER.maxSteps * (20 + DECLUTTER.gapPx);
    for (const lift of l.values()) expect(lift).toBeLessThanOrEqual(maxLift);
    expect(l.get("t00")).toBe(0);
    expect(l.get("t03")).toBe(maxLift);
    expect(l.get("t11")).toBe(maxLift);
    expect(lifts(declutter(pile, 1)).get("t11")).toBe(22);
    expect(lifts(declutter(pile, 0)).get("t11")).toBe(0);
  });

  it("handles an empty list", () => {
    expect(declutter([]).size).toBe(0);
  });
});

describe("roundRobinIndices", () => {
  it("visits every label and wraps", () => {
    const out: number[] = [];
    expect(roundRobinIndices(out, 8, 10, 8)).toBe(8);
    expect(out.slice(0, 8)).toEqual([8, 9, 0, 1, 2, 3, 4, 5]);
    expect(roundRobinIndices(out, 0, 0, 8)).toBe(0);
  });

  it("covers all labels over successive frames, each exactly once per lap", () => {
    const out: number[] = [];
    const total = 20;
    const seen = new Array<number>(total).fill(0);
    let cursor = 0;
    for (let frame = 0; frame < 5; frame++) {
      const n = roundRobinIndices(out, cursor, total, 8);
      for (let i = 0; i < n; i++) seen[out[i]]++;
      cursor = (cursor + n) % total;
    }
    // 5 frames × 8 = 40 visits = exactly two laps of 20.
    expect(seen.every((v) => v === 2)).toBe(true);
  });

  it("with fewer labels than the budget, visits each one once and writes only total", () => {
    const out: number[] = [99, 99, 99, 99, 99, 99, 99, 99];
    expect(roundRobinIndices(out, 2, 3, 8)).toBe(3);
    expect(out.slice(0, 3)).toEqual([2, 0, 1]);
    expect(out[3]).toBe(99); // beyond n is left alone
  });

  it("a stale cursor beyond the label count (a label left) still lands in range", () => {
    const out: number[] = [];
    expect(roundRobinIndices(out, 27, 10, 3)).toBe(3);
    expect(out.slice(0, 3)).toEqual([7, 8, 9]);
  });

  it("does nothing for a zero budget", () => {
    expect(roundRobinIndices([], 0, 10, 0)).toBe(0);
  });
});
