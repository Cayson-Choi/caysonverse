import { describe, expect, it } from "vitest";
import { DEFAULT_MIN_STEP, MAP_LABEL_LOD, byLabelPriority, labelLod, labelShown } from "./mapLabelLod";
import { MAP_PLACES } from "./villagePlaces";

const IMPORTANT = ["광장", "추모관", "성당", "교회", "절", "도서관", "학교", "카페", "버스정류장", "케이슨 낚시터", "케이슨랜드"];

describe("the map's names by zoom (owner 2026-11-29: 제일 작게 보일 때는 중요한 건물 일부만, 확대할수록 더)", () => {
  it("the whole map (step 0) names exactly the important places", () => {
    const at0 = MAP_LABEL_LOD.filter((l) => l.minStep === 0).map((l) => l.name);
    expect([...at0].sort()).toEqual([...IMPORTANT].sort());
    expect(MAP_LABEL_LOD.filter((l) => l.important).every((l) => l.minStep === 0)).toBe(true);
  });
  it("every map place is in the table, under its own name", () => {
    for (const m of MAP_PLACES) {
      const row = MAP_LABEL_LOD.find((l) => l.id === m.id);
      expect(row, m.id).toBeDefined();
      expect(row!.name).toBe(m.name);
    }
  });
  it("the houses come in one step in; at step 1 every place is named", () => {
    for (let k = 1; k <= 10; k++) {
      expect(labelShown(`house_${k}`, 0)).toBe(false);
      expect(labelShown(`house_${k}`, 1)).toBe(true);
      expect(labelShown(`house_${k}`, 0.99)).toBe(true); // a glide a hair short
    }
    expect(labelShown("plaza", 0)).toBe(true);
    for (const m of MAP_PLACES) expect(labelShown(m.id, 1), m.id).toBe(true);
  });
  it("priorities: the important places before every other, each priority once", () => {
    const imp = MAP_LABEL_LOD.filter((l) => l.important).map((l) => l.priority);
    const rest = MAP_LABEL_LOD.filter((l) => !l.important).map((l) => l.priority);
    expect(Math.max(...imp)).toBeLessThan(Math.min(...rest));
    const all = MAP_LABEL_LOD.map((l) => l.priority);
    expect(new Set(all).size).toBe(all.length);
    const sorted = byLabelPriority(MAP_PLACES).map((m) => m.id);
    expect(sorted[0]).toBe("plaza");
    expect(sorted.slice(0, IMPORTANT.length).every((id) => labelLod(id).important)).toBe(true);
  });
  it("a place missing from the table shows one step in, last", () => {
    expect(labelLod("new_place")).toMatchObject({ minStep: DEFAULT_MIN_STEP, important: false });
    expect(labelShown("new_place", 0)).toBe(false);
    expect(byLabelPriority([{ id: "new_place" }, { id: "house_3" }, { id: "cafe" }]).map((p) => p.id)).toEqual(["cafe", "house_3", "new_place"]);
  });
});
