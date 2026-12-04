/**
 * The park's library sets over a visit (code reviews 2026-12-04): a failed load stays settled for the whole visit (a new load on every
 * render suspended the whole park on every render), the visit holds its sets against the lot banks, and its end lets them go — freeing
 * the ones the park brought in or a bank held, keeping the ones others keep loaded without holding them and the castle walls' kept ones.
 * The gate's warm holds nothing and runs once an approach; one keep timer, from the park area's last unmount.
 */
import type { WebGLRenderer } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The library's cache, as pbrLibrary keeps it: one load per set and tier, a failed one dropped (the next ask fetches it again). */
const lib = vi.hoisted(() => ({ fail: new Set<string>(), cache: new Map<string, Promise<unknown>>(), fetches: [] as string[], released: [] as string[] }));
vi.mock("../village/pbr/pbrLibrary", async (importOriginal) => {
  const real = await importOriginal<typeof import("../village/pbr/pbrLibrary")>();
  return {
    ...real,
    getPbrSet: (id: string, tier: string) => {
      const key = `${id}@${tier}`;
      let p = lib.cache.get(key);
      if (!p) {
        lib.fetches.push(key);
        const fail = lib.fail.has(id);
        p = Promise.resolve().then(() => {
          if (fail) throw new Error(`${id}: 404`);
          return { id, tier, info: { tileMeters: 1 }, map: {}, normalMap: {}, orm: {} };
        });
        p.catch(() => lib.cache.delete(key));
        lib.cache.set(key, p);
      }
      return p;
    },
    pbrSetCached: (id: string, tier: string) => lib.cache.has(`${id}@${tier}`),
    releasePbrSet: async (id: string, tier: string) => {
      lib.released.push(`${id}@${tier}`);
      lib.cache.delete(`${id}@${tier}`);
    },
  };
});

import { holdPbrSet, letGoPbrSet, pbrSetHolders } from "../village/lots/lotTextures";
import {
  PARK_SURFACE_KEEP_MS,
  PARK_SURFACE_SET_IDS,
  endParkSurfaceVisit,
  holdParkSet,
  holdParkSurfaces,
  keepPbrSet,
  loadParkSurfaceSets,
  parkSurfacesOutOfRange,
  unkeepPbrSet,
  warmParkSurfaceSets,
} from "./parkSurfaces";

const gl = {} as WebGLRenderer;
const at = (id: string) => `${id}@1k`;
/** A set the village loaded without holding it (its exterior dress). */
function seed(id: string): void {
  lib.cache.set(at(id), Promise.resolve({ id, tier: "1k", info: { tileMeters: 1 }, map: {}, normalMap: {}, orm: {} }));
}
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
const visitHolds = () => PARK_SURFACE_SET_IDS.map((id) => pbrSetHolders(id, "1k"));

beforeEach(() => {
  vi.useFakeTimers();
  endParkSurfaceVisit();
  parkSurfacesOutOfRange();
  lib.fail.clear();
  lib.cache.clear();
  lib.fetches.length = 0;
  lib.released.length = 0;
});
afterEach(() => {
  endParkSurfaceVisit();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("park surface sets over a visit", () => {
  it("a failed set: the null result stays settled for the visit (no new load, no new suspend on a render), the next visit tries again", async () => {
    lib.fail.add("roof_clay_tile");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const p = loadParkSurfaceSets("1k", gl); // ParkWorld's first render, before its area commits
    const area = holdParkSurfaces(); // ParkArea's effect
    expect(await p).toBeNull();
    expect(p.status).toBe("fulfilled"); // React's `use` reads it at once
    const fetches = lib.fetches.length;
    for (let render = 0; render < 5; render++) expect(loadParkSurfaceSets("1k", gl)).toBe(p);
    expect(lib.fetches.length).toBe(fetches);
    // the area remounts within the keep time (a boundary's retry): still the same visit
    area();
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS - 1);
    const again = holdParkSurfaces();
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS + 1);
    expect(loadParkSurfaceSets("1k", gl)).toBe(p);
    again();
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS - 1);
    expect(pbrSetHolders("stucco_white", "1k")).toBe(1);
    vi.advanceTimersByTime(1);
    expect(pbrSetHolders("stucco_white", "1k")).toBe(0); // the visit is over
    // the next visit: a new load, which now succeeds
    lib.fail.clear();
    const q = loadParkSurfaceSets("1k", gl);
    expect(q).not.toBe(p);
    expect(Object.keys((await q)!).sort()).toEqual([...PARK_SURFACE_SET_IDS].sort());
  });

  it("the visit holds its sets against the banks; its end frees those it brought in or a bank held, never a set others keep loaded or a kept one", async () => {
    seed("stone_ashlar"); // the village's exterior dress: loaded, not held
    await keepPbrSet("roof_slate", "1k", gl); // the village's castle wall keeps its slate
    void holdPbrSet("wood_oak", "1k", gl); // a lot bank's near set
    await loadParkSurfaceSets("1k", gl);
    await holdParkSet("granite_flamed", "1k", gl); // the fountain: the same visit's hold, not a second one
    await holdParkSet("cast_iron", "1k", gl); // the lamps
    for (const id of PARK_SURFACE_SET_IDS) expect(pbrSetHolders(id, "1k")).toBe(id === "wood_oak" || id === "roof_slate" ? 2 : 1);
    expect(pbrSetHolders("cast_iron", "1k")).toBe(1);
    // going in, the village unmounts: its bank lets go, the wall too; the park still holds the sets
    letGoPbrSet("wood_oak", "1k");
    unkeepPbrSet("roof_slate", "1k");
    expect(lib.released).toEqual([]);
    endParkSurfaceVisit();
    const freed = ["stucco_white", "granite_flamed", "wood_oak", "roof_clay_tile", "cast_iron"].map(at);
    expect([...lib.released].sort()).toEqual(freed.sort());
    expect(lib.cache.has(at("stone_ashlar"))).toBe(true);
    expect(lib.cache.has(at("roof_slate"))).toBe(true); // the wall's: it reads it again on the way back
    for (const id of [...PARK_SURFACE_SET_IDS, "cast_iron"]) expect(pbrSetHolders(id, "1k")).toBe(0);
  });
});

describe("the gate's warm (review item 1: no holds, once an approach)", () => {
  it("fills the cache without holding, and runs again only after the player has left the range", async () => {
    warmParkSurfaceSets("1k", gl);
    await settle();
    expect([...lib.fetches].sort()).toEqual(PARK_SURFACE_SET_IDS.map(at).sort());
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 0)); // a player who never goes in holds nothing
    // a bank frees one of them while the player lingers by the gate: no new warm (once an approach)
    lib.cache.delete(at("roof_clay_tile"));
    for (let frame = 0; frame < 5; frame++) warmParkSurfaceSets("1k", gl);
    expect(lib.fetches.length).toBe(PARK_SURFACE_SET_IDS.length);
    // out of range and back: warmed again
    parkSurfacesOutOfRange();
    warmParkSurfaceSets("1k", gl);
    expect(lib.fetches.at(-1)).toBe(at("roof_clay_tile"));
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 0));
  });

  it("leaving the park onto the gate pad: the visit's end frees what it brought, and the next frames' warm takes nothing back", async () => {
    warmParkSurfaceSets("1k", gl);
    const area = holdParkSurfaces(); // the gate is pressed
    await loadParkSurfaceSets("1k", gl);
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 1));
    area(); // out at the gate
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS);
    expect([...lib.released].sort()).toEqual(PARK_SURFACE_SET_IDS.map(at).sort()); // all brought by the warm
    const fetches = lib.fetches.length;
    for (let frame = 0; frame < 5; frame++) warmParkSurfaceSets("1k", gl); // standing on the pad, within range
    expect(lib.fetches.length).toBe(fetches);
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 0));
  });

  it("a park render that never commits (turned back while it loaded, a failed boundary): its holds go after the keep time", async () => {
    void loadParkSurfaceSets("1k", gl); // rendered, never mounted
    await settle();
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 1));
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS - 1);
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 1));
    vi.advanceTimersByTime(1);
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 0));
    expect(lib.released.length).toBe(PARK_SURFACE_SET_IDS.length);
  });
});

describe("a failed warm (review item 2)", () => {
  it("the visit's first render fetches the failed set again: no flat shops for the visit", async () => {
    lib.fail.add("roof_clay_tile");
    warmParkSurfaceSets("1k", gl);
    await settle();
    expect(lib.cache.has(at("roof_clay_tile"))).toBe(false); // the failure left the cache
    lib.fail.clear();
    const p = loadParkSurfaceSets("1k", gl);
    const area = holdParkSurfaces();
    const sets = await p;
    expect(sets).not.toBeNull();
    expect(lib.fetches.filter((k) => k === at("roof_clay_tile")).length).toBe(2);
    expect(lib.fetches.length).toBe(PARK_SURFACE_SET_IDS.length + 1); // the others came from the warm
    area();
  });
});

describe("village users who come later (review item 3)", () => {
  it("a set the park brought in is not freed under the village wall that keeps it before the visit ends", async () => {
    warmParkSurfaceSets("1k", gl); // the park brings roof_slate and stone_ashlar in first
    await settle();
    await keepPbrSet("roof_slate", "1k", gl); // then the village wall's poll finds its ground and keeps them
    await keepPbrSet("stone_ashlar", "1k", gl);
    const area = holdParkSurfaces();
    await loadParkSurfaceSets("1k", gl);
    unkeepPbrSet("roof_slate", "1k"); // the village unmounts
    unkeepPbrSet("stone_ashlar", "1k");
    area(); // out of the park
    await keepPbrSet("roof_slate", "1k", gl); // the village wall back within the keep time
    await keepPbrSet("stone_ashlar", "1k", gl);
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS);
    expect(lib.released).not.toContain(at("roof_slate"));
    expect(lib.released).not.toContain(at("stone_ashlar"));
    expect(lib.released).toContain(at("roof_clay_tile"));
    expect(pbrSetHolders("roof_slate", "1k")).toBe(1);
    unkeepPbrSet("roof_slate", "1k"); // the wall's own going never frees
    unkeepPbrSet("stone_ashlar", "1k");
    expect(lib.cache.has(at("roof_slate"))).toBe(true);
    expect(pbrSetHolders("roof_slate", "1k")).toBe(0);
  });
});

describe("one keep timer (review item 4)", () => {
  it("out at t0, in at t0+1 s, out at t0+2.9 s: the visit lasts past t0+3 s and ends 3 s after the last way out", async () => {
    const first = holdParkSurfaces();
    await loadParkSurfaceSets("1k", gl);
    first(); // t0
    vi.advanceTimersByTime(1000);
    const second = holdParkSurfaces(); // t0+1
    vi.advanceTimersByTime(1900);
    second(); // t0+2.9
    vi.advanceTimersByTime(100); // t0+3
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 1));
    expect(lib.released).toEqual([]);
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS - 101); // t0+5.899
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 1));
    vi.advanceTimersByTime(1); // t0+5.9
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 0));
  });

  it("a release called twice counts once", async () => {
    const a = holdParkSurfaces();
    const b = holdParkSurfaces();
    await loadParkSurfaceSets("1k", gl);
    a();
    a();
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS * 2);
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 1)); // b still holds the area
    b();
    vi.advanceTimersByTime(PARK_SURFACE_KEEP_MS);
    expect(visitHolds()).toEqual(PARK_SURFACE_SET_IDS.map(() => 0));
  });
});
