import { describe, expect, it } from "vitest";
import { areaLoadingState, beginAreaLoading, endAreaLoading, loadView, type LoadInputs } from "./areaLoading";

const base: LoadInputs = { target: "park", area: "village", parkReady: false, parkStage: 0, downloaded: 0, villageFrames: 0, vegDressed: false };

describe("areaLoading store", () => {
  it("begins and ends", () => {
    endAreaLoading();
    beginAreaLoading("park");
    expect(areaLoadingState().target).toBe("park");
    endAreaLoading();
    expect(areaLoadingState().target).toBeNull();
  });
});

describe("loadView: park", () => {
  it("climbs the stages and is done only once drawn", () => {
    const door = loadView(base);
    const files = loadView({ ...base, area: "park", downloaded: 0.5 });
    const build = loadView({ ...base, area: "park", parkStage: 1 });
    const almost = loadView({ ...base, area: "park", parkStage: 2 });
    const done = loadView({ ...base, area: "park", parkStage: 2, parkReady: true });
    expect([door, files, build, almost].map((v) => v.done)).toEqual([false, false, false, false]);
    expect(door.progress).toBeLessThan(files.progress);
    expect(files.progress).toBeLessThan(build.progress);
    expect(build.progress).toBeLessThan(almost.progress);
    expect(files.subtitle).toBe("놀이기구를 준비하고 있어요");
    expect(almost.subtitle).toBe("거의 다 됐어요");
    expect(done.done).toBe(true);
    expect(done.progress).toBe(1);
  });
  it("a stale ready flag in the village is not done", () => {
    expect(loadView({ ...base, parkReady: true }).done).toBe(false);
  });
  it("garbage download share is clamped", () => {
    expect(loadView({ ...base, area: "park", downloaded: NaN }).progress).toBeCloseTo(0.1);
    expect(loadView({ ...base, area: "park", downloaded: 9 }).progress).toBeLessThan(0.75);
  });
});

describe("loadView: village", () => {
  it("is done once dressed and drawn", () => {
    const t = { ...base, target: "village" as const };
    expect(loadView({ ...t, area: "park" }).done).toBe(false);
    expect(loadView({ ...t, area: "village", vegDressed: true, villageFrames: 2 }).done).toBe(false);
    expect(loadView({ ...t, area: "village", vegDressed: true, villageFrames: 6 }).done).toBe(true);
    expect(loadView({ ...t, area: "village", vegDressed: false, villageFrames: 60 }).done).toBe(false);
  });
});

describe("loadView: outside (a building's way out, perf/return)", () => {
  const t = { ...base, target: "outside" as const };
  it("says 마을로 나가는 중… and waits for the village model to be on screen", () => {
    const door = loadView({ ...t, area: "hall" });
    expect(door.title).toBe("마을로 나가는 중…");
    expect(door.done).toBe(false);
    // the area is the village again but the model is not drawn yet: never done, however dressed the kept vegetation is
    const files = loadView({ ...t, area: "village", villageDrawn: false, vegDressed: true, villageFrames: 99, downloaded: 0.5 });
    expect(files.done).toBe(false);
    expect(files.stage).toBe("files");
    expect(files.subtitle).toBe("마을 풍경을 불러오고 있어요");
    expect(door.progress).toBeLessThan(files.progress);
    expect(loadView({ ...t, area: "village", villageDrawn: true, vegDressed: true, villageFrames: 2 }).done).toBe(false);
    expect(loadView({ ...t, area: "village", villageDrawn: true, vegDressed: true, villageFrames: 6 }).done).toBe(true);
  });
  it("waits for the lot buildings to stand too (fix/flows-1129: the building you just left never pops in after the screen lifts)", () => {
    const drawn = { ...t, area: "village" as const, villageDrawn: true, vegDressed: true, villageFrames: 60 };
    const wait = loadView({ ...drawn, lotsShown: false });
    expect(wait.done).toBe(false);
    expect(wait.title).toBe("마을로 나가는 중…");
    expect(wait.subtitle).toBe("건물을 세우고 있어요");
    expect(wait.progress).toBeGreaterThan(loadView({ ...drawn, vegDressed: false, lotsShown: false }).progress);
    expect(loadView({ ...drawn, lotsShown: true }).done).toBe(true);
    expect(loadView(drawn).done).toBe(true); // absent = shown (older callers)
    // the park's way back is not a building's way out: it never waits for the lots
    expect(loadView({ ...drawn, target: "village", lotsShown: false }).done).toBe(true);
  });
  it("the park's way back waits for the drawn village too", () => {
    expect(loadView({ ...base, target: "village", area: "village", villageDrawn: false, vegDressed: true, villageFrames: 60 }).done).toBe(false);
  });
});
