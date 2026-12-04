/**
 * The park's library sets over a visit (code review 2026-12-04): a failed load stays settled for the whole visit (a new load on every
 * render suspended the whole park on every render), the visit holds its sets against the lot banks, and its end lets them go — freeing
 * the ones the park brought in or a bank held, keeping the ones others keep loaded without holding them.
 */
import type { WebGLRenderer } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lib = vi.hoisted(() => ({ fail: new Set<string>(), cached: new Set<string>(), calls: [] as string[], released: [] as string[] }));
vi.mock("../village/pbr/pbrLibrary", async (importOriginal) => {
  const real = await importOriginal<typeof import("../village/pbr/pbrLibrary")>();
  return {
    ...real,
    getPbrSet: (id: string, tier: string) => {
      const key = `${id}@${tier}`;
      lib.calls.push(key);
      if (lib.fail.has(id)) return Promise.reject(new Error(`${id}: 404`));
      lib.cached.add(key);
      return Promise.resolve({ id, tier, info: { tileMeters: 1 }, map: {}, normalMap: {}, orm: {} });
    },
    pbrSetCached: (id: string, tier: string) => lib.cached.has(`${id}@${tier}`),
    releasePbrSet: async (id: string, tier: string) => {
      lib.released.push(`${id}@${tier}`);
      lib.cached.delete(`${id}@${tier}`);
    },
  };
});

import { holdPbrSet, letGoPbrSet, pbrSetHolders } from "../village/lots/lotTextures";
import { PARK_SURFACE_KEEP_MS, PARK_SURFACE_SET_IDS, endParkSurfaceVisit, holdParkSet, holdParkSurfaces, loadParkSurfaceSets, parkSurfacesStarted } from "./parkSurfaces";

const gl = {} as WebGLRenderer;

beforeEach(() => {
  endParkSurfaceVisit();
  lib.fail.clear();
  lib.cached.clear();
  lib.calls.length = 0;
  lib.released.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("park surface sets over a visit", () => {
  it("a failed set: the null result stays settled for the visit (no new load, no new suspend on a render), the next visit tries again", async () => {
    lib.fail.add("roof_clay_tile");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const p = loadParkSurfaceSets("1k", gl);
    expect(await p).toBeNull();
    expect(p.status).toBe("fulfilled"); // React's `use` reads it at once
    const calls = lib.calls.length;
    for (let render = 0; render < 5; render++) expect(loadParkSurfaceSets("1k", gl)).toBe(p);
    expect(lib.calls.length).toBe(calls);
    // the park unmounts; a remount within the keep time (a tier change, a boundary's retry) still finds the visit
    vi.useFakeTimers();
    const first = holdParkSurfaces();
    first();
    const again = holdParkSurfaces();
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS + 1);
    expect(loadParkSurfaceSets("1k", gl)).toBe(p);
    again();
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS - 1);
    expect(parkSurfacesStarted("1k")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(parkSurfacesStarted("1k")).toBe(false);
    vi.useRealTimers();
    // the next visit: a new load, which now succeeds
    lib.fail.clear();
    const q = loadParkSurfaceSets("1k", gl);
    expect(q).not.toBe(p);
    expect(Object.keys((await q)!).sort()).toEqual([...PARK_SURFACE_SET_IDS].sort());
    warn.mockRestore();
  });

  it("the visit holds its sets against the banks; its end frees those it brought in or a bank held, never a set others keep loaded", async () => {
    lib.cached.add("stone_ashlar@1k"); // loaded by the village's castle wall, which does not hold it
    void holdPbrSet("wood_oak", "1k", gl); // a lot bank's near set
    await loadParkSurfaceSets("1k", gl);
    await holdParkSet("granite_flamed", "1k", gl); // the fountain: the same visit's hold, not a second one
    await holdParkSet("cast_iron", "1k", gl); // the lamps
    for (const id of PARK_SURFACE_SET_IDS) expect(pbrSetHolders(id, "1k")).toBe(id === "wood_oak" ? 2 : 1);
    expect(pbrSetHolders("cast_iron", "1k")).toBe(1);
    // going in, the village unmounts: its bank lets go, the park still holds the set
    letGoPbrSet("wood_oak", "1k");
    expect(lib.released).toEqual([]);
    endParkSurfaceVisit();
    const freed = [...PARK_SURFACE_SET_IDS.filter((id) => id !== "stone_ashlar"), "cast_iron"].map((id) => `${id}@1k`);
    expect([...lib.released].sort()).toEqual(freed.sort());
    expect(lib.cached.has("stone_ashlar@1k")).toBe(true);
    for (const id of [...PARK_SURFACE_SET_IDS, "cast_iron"]) expect(pbrSetHolders(id, "1k")).toBe(0);
    expect(parkSurfacesStarted("1k")).toBe(false);
  });
});
