import { describe, expect, it } from "vitest";
import { HOUSE_FLOOR_LIGHT_GAIN, houseLightGainUniform, setHouseFloorLightGain } from "./houseNight";

describe("a too-dim floor's light-map gain (QA 2026-11-28: house 4's upper floor)", () => {
  it("only house 4's upper floor is lifted, warmer at night than by day", () => {
    expect(Object.keys(HOUSE_FLOOR_LIGHT_GAIN)).toEqual(["4_2"]);
    const g = HOUSE_FLOOR_LIGHT_GAIN["4_2"]!;
    for (const k of [0, 1, 2] as const) expect(g.night[k]).toBeGreaterThan(g.day[k]);
    expect(g.night[0]).toBeGreaterThan(g.night[2]); // warm: red lifted most
  });

  it("the floor drawn sets it; a floor left behind on the stairs never resets the next one's", () => {
    const undoDown = setHouseFloorLightGain(4, 1);
    expect(houseLightGainUniform.value).toEqual([1, 1, 1, 1, 1, 1]);
    const undoUp = setHouseFloorLightGain(4, 2);
    expect(houseLightGainUniform.value).toEqual([...HOUSE_FLOOR_LIGHT_GAIN["4_2"]!.day, ...HOUSE_FLOOR_LIGHT_GAIN["4_2"]!.night]);
    undoDown(); // floor 1 unmounts after floor 2 mounted
    expect(houseLightGainUniform.value[3]).toBe(HOUSE_FLOOR_LIGHT_GAIN["4_2"]!.night[0]);
    undoUp();
    expect(houseLightGainUniform.value).toEqual([1, 1, 1, 1, 1, 1]);
  });
});
