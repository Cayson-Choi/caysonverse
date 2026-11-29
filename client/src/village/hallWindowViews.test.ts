import { describe, expect, it } from "vitest";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { Texture } from "three";
import { VILLAGE_LAYOUT } from "@caysonverse/shared/village/villageLayout";
import {
  HALL_VIEW_SPECS,
  NEUTRAL_INVERSE_CAP,
  hallViewReadUrls,
  hallViewNightUrls,
  hallViewUv,
  makeHallViewCard,
  neutralInverse,
  neutralToneMap,
} from "./hallWindowViews";

const spec = (id: string) => HALL_VIEW_SPECS.find((s) => s.id === id)!;
const room = VILLAGE_LAYOUT.memorial.interior.room;
const ext = VILLAGE_LAYOUT.memorial.exterior;

describe("hallWindowViews — the hall's windows show the real village (owner 2026-11-29)", () => {
  it("each opening's view is taken in the hall's REAL building (the room's wall on the building's) and keeps only what is outside that wall", () => {
    const west = spec("west");
    const door = spec("door");
    // the opening's wall lies on the building's wall (outer faces together), its centre line on the building's
    expect(west.village.x - west.interior.x).toBeCloseTo(-west.clipAt - (room.minX - 0.3), 6);
    expect(west.village.z - ext.centre.z).toBeCloseTo(west.interior.z - (room.minZ + room.maxZ) / 2, 6);
    expect(door.village.z - door.interior.z).toBeCloseTo(door.clipAt - (room.maxZ + 0.14), 6);
    expect(door.village.x - ext.doorPad.centre.x).toBeCloseTo(door.interior.x - VILLAGE_LAYOUT.memorial.interior.doorPad.centre.x, 6);
    for (const s of [west, door]) {
      // inside the room, 4 m in from its opening, about where the follow camera stands
      expect(s.interior.x).toBeGreaterThan(room.minX);
      expect(s.interior.x).toBeLessThan(room.maxX);
      expect(s.interior.z).toBeGreaterThan(room.minZ);
      expect(s.interior.z).toBeLessThan(room.maxZ);
      expect(s.interior.y).toBeGreaterThan(1.5);
      expect(s.interior.y).toBeLessThan(VILLAGE_LAYOUT.memorial.interior.ceilingHeight - 1);
    }
    // west: the building's west face (x −10, its trim to −10.08) and beyond
    expect(west.forward).toEqual({ x: -1, z: 0 });
    expect(west.clipAt).toBeGreaterThan(-(ext.centre.x - ext.size.x / 2));
    expect(west.clipAt).toBeLessThan(-(ext.centre.x - ext.size.x / 2) + 0.4);
    // the door: the front (z −52) and beyond, on the door's line
    expect(door.forward).toEqual({ x: 0, z: 1 });
    expect(door.clipAt).toBeGreaterThan(ext.centre.z + ext.size.z / 2 - 0.4);
    expect(door.clipAt).toBeLessThan(ext.centre.z + ext.size.z / 2);
    expect(door.interior.x).toBe(VILLAGE_LAYOUT.memorial.interior.doorPad.centre.x);
    // the room's door and the building's door face the same way
    expect(VILLAGE_LAYOUT.memorial.interior.doorSide).toBe(ext.doorSide);
  });

  it("each card stands outside its wall (past the 0.30 m wall / the door's reveal) and covers every ray through the opening", () => {
    const west = spec("west");
    expect(west.card.x).toBeLessThan(room.minX - 0.3);
    expect(west.card.x).toBeGreaterThan(room.minX - 1.5); // in front of the old garden card (x − 1.5)
    // the window: z −0.6..5.2, y 0.7..3.0 through a 0.30 m wall. A ray from an eye anywhere in the room (up to the 4.5 m ceiling)
    // that clears both faces of the opening meets the card inside its extent.
    let rays = 0;
    for (const ex of [room.minX + 0.4, room.minX + 2, room.maxX - 0.5])
      for (const ez of [room.minZ + 0.3, 2.3, room.maxZ - 0.3])
        for (const ey of [0.3, 1.6, 4.4])
          for (let i = 0; i <= 8; i++)
            for (let j = 0; j <= 8; j++) {
              const oz = -0.6 + (5.8 * i) / 8;
              const oy = 0.7 + (2.3 * j) / 8;
              const at = (x: number) => {
                const k = (ex - x) / (ex - (room.minX - 0.3));
                return { z: ez + (oz - ez) * k, y: ey + (oy - ey) * k };
              };
              const inner = at(room.minX);
              if (inner.z < -0.6 || inner.z > 5.2 || inner.y < 0.7 || inner.y > 3.0) continue; // the reveal blocks it
              const hit = at(west.card.x);
              rays++;
              expect(Math.abs(hit.z - west.card.z)).toBeLessThan(west.card.width / 2);
              expect(Math.abs(hit.y - west.card.y)).toBeLessThan(west.card.height / 2);
            }
    expect(rays).toBeGreaterThan(200);
    const door = spec("door");
    expect(door.card.z).toBeGreaterThan(room.maxZ + 0.14);
    expect(door.card.z).toBeLessThan(room.maxZ + 0.9); // in front of the old bright card
  });

  it("straight out of an opening at the capture point's height is the panorama's centre; down to the lawn is low, the sky high", () => {
    const west = spec("west");
    const eye = { x: west.interior.x + 3, y: west.interior.y, z: west.interior.z };
    const [u, v] = hallViewUv(west, eye, { x: -1, y: 0, z: 0 });
    expect(u).toBeCloseTo(0.5, 6);
    const lat0 = (0 - west.lat[0]) / (west.lat[1] - west.lat[0]);
    expect(v).toBeCloseTo(lat0, 2);
    const [, vDown] = hallViewUv(west, eye, { x: -1, y: -0.6, z: 0 });
    const [, vUp] = hallViewUv(west, eye, { x: -1, y: 0.4, z: 0 });
    expect(vDown).toBeLessThan(lat0);
    expect(vUp).toBeGreaterThan(lat0);
    // to the right when looking out west is north (−z): u grows
    const [uN] = hallViewUv(west, eye, { x: -1, y: 0, z: -0.5 });
    expect(uN).toBeGreaterThan(0.5);
  });

  it("parallax: the ground just outside moves with the eye, the far view hardly at all", () => {
    const west = spec("west");
    // the same ground point 1.5 m outside the window, seen from two eyes 3 m apart: the same panorama spot (the stand-in's ground is exact)
    const ground = { x: west.interior.x - 1.5, y: 0, z: 2.3 };
    const uvFrom = (eye: { x: number; y: number; z: number }) =>
      hallViewUv(west, eye, { x: ground.x - eye.x, y: ground.y - eye.y, z: ground.z - eye.z });
    const a = uvFrom({ x: 296, y: 1.6, z: 0.5 });
    const b = uvFrom({ x: 299, y: 2.4, z: 3.5 });
    expect(a[0]).toBeCloseTo(b[0], 3);
    expect(a[1]).toBeCloseTo(b[1], 3);
    // the same far direction from two eyes 4 m apart: within a few degrees (the ring is 14 m out), the same from the capture spot
    const far = (eye: { x: number; y: number; z: number }) => hallViewUv(west, eye, { x: -1, y: 0.05, z: -0.3 });
    const fa = far({ x: 296, y: 1.6, z: 0.5 });
    const fb = far({ x: 299, y: 1.6, z: 3.5 });
    const degU = (west.lon[1] - west.lon[0]) / (Math.PI / 180);
    expect(Math.abs(fa[0] - fb[0]) * degU).toBeLessThan(12);
    const exact = far(west.interior);
    const expectLon = Math.atan2(0.3, 1) / (Math.PI / 180); // north of west, to the right looking out
    expect((exact[0] - 0.5) * degU).toBeCloseTo(expectLon, 3);
  });

  it("undoes three's Neutral tone curve: the village's shown colours come out of the hall's curve as they were", () => {
    for (const exposure of [0.59, 1, 1.4])
      for (const shown of [
        [0.02, 0.03, 0.05],
        [0.2, 0.35, 0.12],
        [0.5, 0.6, 0.7],
        [0.8, 0.85, 0.9],
        [0.95, 0.97, 0.98],
      ]) {
        const back = neutralToneMap(neutralInverse(shown, exposure), exposure);
        for (let c = 0; c < 3; c++) expect(back[c]!).toBeCloseTo(Math.min(shown[c]!, NEUTRAL_INVERSE_CAP), 4);
      }
  });

  it("the panoramas exist for both tiers, day and night, in a phone-sized budget", () => {
    const dir = join(__dirname, "..", "..", "public");
    for (const tier of ["high", "low"] as const)
      for (const url of [...hallViewReadUrls(tier), ...hallViewNightUrls(tier)]) {
        const file = join(dir, url.split("?")[0]!);
        expect(existsSync(file), file).toBe(true);
        expect(statSync(file).size).toBeLessThan(tier === "high" ? 700_000 : 220_000);
      }
  });

  it("the card faces the room, draws over nothing it should not (no picking) and swaps the night view in", () => {
    const day = new Texture();
    const night = new Texture();
    const card = makeHallViewCard(spec("door"), day, { night: { value: 0 }, exposure: { value: 1 } });
    // the door's card: its +z (normal) toward the room (−z)
    const n = { x: Math.sin(card.mesh.rotation.y), z: Math.cos(card.mesh.rotation.y) };
    expect(n.z).toBeCloseTo(-1, 6);
    const west = makeHallViewCard(spec("west"), day, { night: { value: 0 }, exposure: { value: 1 } });
    expect(Math.sin(west.mesh.rotation.y)).toBeCloseTo(1, 6); // faces +x, into the room
    const m = card.mesh.material as unknown as { uniforms: Record<string, { value: unknown }> };
    expect(m.uniforms.uNight!.value).toBe(day);
    card.setNight(night);
    expect(m.uniforms.uNight!.value).toBe(night);
    card.setNight(null);
    expect(m.uniforms.uNight!.value).toBe(day);
    const hits: unknown[] = [];
    card.mesh.raycast({} as never, hits as never);
    expect(hits).toHaveLength(0);
    card.dispose();
    west.dispose();
  });
});
