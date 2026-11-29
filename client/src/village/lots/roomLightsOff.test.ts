import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ROOM_LIGHTS_OFF } from "./LotRoom";
import { ROOM_PENDANT_PARTS } from "./roomPendants";

const LOTS_DIR = resolve(__dirname, "..", "..", "..", "public", "models", "village", "lots");
const nodesOf = (file: string): string[] => {
  const b = readFileSync(resolve(LOTS_DIR, file));
  const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { nodes: Array<{ name?: string }> };
  return json.nodes.map((n) => n.name ?? "");
};

describe("the 대웅전's 연등 are unlit paper lanterns (owner 2026-11-29: 등에 불은 다 끄도록)", () => {
  it("drops the lanterns' glow cores and nothing else of the hall", () => {
    const off = ROOM_LIGHTS_OFF.lot_temple_hall!;
    const hits = nodesOf("lot_temple_hall.glb").filter((n) => off.test(n));
    expect(hits).toEqual(["lotnight__lot_temple_hall_lanterns"]);
  });

  it("leaves the other rooms' night lamps lit", () => {
    expect(Object.keys(ROOM_LIGHTS_OFF)).toEqual(["lot_temple_hall"]);
  });

  it("the lanterns still fade out of the camera's way (their copies), with no glow material left to tag", () => {
    const parts = ROOM_PENDANT_PARTS.lot_temple_hall!;
    expect(parts.instances?.test("kind_deung_pink")).toBe(true);
    expect(parts.materials.size).toBe(0);
  });
});

describe("the 연등 take little of the hall's lamps (no burned-white paper, no bloom halo)", () => {
  it("the temple's pendants take a small share; every other room's all of it", async () => {
    const { PENDANT_LAMP_SHARE, pendantFades } = await import("./roomPendants");
    expect(PENDANT_LAMP_SHARE.lot_temple_hall).toBeLessThan(0.3);
    expect(PENDANT_LAMP_SHARE.lot_school_class).toBeUndefined();
    expect(pendantFades().lamp.value).toBe(1);
  });
});
