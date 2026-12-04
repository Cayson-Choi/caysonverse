/**
 * The exterior dress's library sets (code review 12-04 #2): held while the dress is on, against the lot banks; let go a while after it
 * comes off (a graphics switch frees the old tier's maps; a remount at the same tier finds them still in), freeing the ones the dress
 * brought in or someone held, never one others keep loaded without holding it, also when the dress comes back before its let-go.
 */
import type { WebGLRenderer } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lib = vi.hoisted(() => ({ fail: new Set<string>(), cached: new Set<string>(), released: [] as string[] }));
vi.mock("./pbr/pbrLibrary", async (importOriginal) => {
  const real = await importOriginal<typeof import("./pbr/pbrLibrary")>();
  return {
    ...real,
    getPbrSet: (id: string, tier: string) => {
      if (lib.fail.has(id)) return Promise.reject(new Error(`${id}: 404`));
      lib.cached.add(`${id}@${tier}`);
      return Promise.resolve({ id, tier, info: { tileMeters: 1 }, map: {}, normalMap: {}, orm: {} });
    },
    pbrSetCached: (id: string, tier: string) => lib.cached.has(`${id}@${tier}`),
    // as the library's: a set not in the cache (never loaded, failed, freed) is nothing to free
    releasePbrSet: async (id: string, tier: string) => {
      if (lib.cached.delete(`${id}@${tier}`)) lib.released.push(`${id}@${tier}`);
    },
  };
});

import { DRESS_KEEP_MS, holdDressSets as hold, type DressSets } from "./dressSets";
import { holdPbrSet, letGoPbrSet, pbrSetHolders } from "./lots/lotTextures";

const gl = {} as WebGLRenderer;
const IDS = ["wood_oak", "roof_giwa", "gravel"];
/** Every dress hold of a test, let go after it (the holder counts are the module's). */
const made: DressSets[] = [];
const holdDressSets = (...a: Parameters<typeof hold>): DressSets => {
  const d = hold(...a);
  made.push(d);
  return d;
};

beforeEach(() => {
  lib.fail.clear();
  lib.cached.clear();
  lib.released.length = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  for (const d of made.splice(0)) d.letGo();
  vi.advanceTimersByTime(DRESS_KEEP_MS);
  vi.useRealTimers();
});

describe("the exterior dress's library sets", () => {
  it("held while the dress is on: a lot's bank letting go never frees one under it", async () => {
    void holdPbrSet("wood_oak", "2k", gl); // a lot bank's near set, first
    const d = holdDressSets(IDS, "2k", gl);
    expect([...(await d.loaded).keys()].sort()).toEqual([...IDS].sort());
    expect(pbrSetHolders("wood_oak", "2k")).toBe(2);
    letGoPbrSet("wood_oak", "2k"); // the bank lets go
    expect(lib.released).toEqual([]);
    d.letGo();
    vi.advanceTimersByTime(DRESS_KEEP_MS);
    for (const id of IDS) expect(pbrSetHolders(id, "2k")).toBe(0);
    expect([...lib.released].sort()).toEqual(IDS.map((id) => `${id}@2k`).sort());
  });

  it("a graphics switch: the old tier's sets are freed a while after the dress came off, the new tier's are held", async () => {
    const high = holdDressSets(IDS, "2k", gl);
    await high.loaded;
    // the switch: the effect's cleanup, then its run at the new tier
    high.letGo();
    high.letGo(); // once only
    const low = holdDressSets(IDS, "1k", gl);
    await low.loaded;
    vi.advanceTimersByTime(DRESS_KEEP_MS - 1);
    expect(lib.released).toEqual([]);
    vi.advanceTimersByTime(1);
    expect([...lib.released].sort()).toEqual(IDS.map((id) => `${id}@2k`).sort());
    for (const id of IDS) expect(pbrSetHolders(id, "1k")).toBe(1);
  });

  it("a remount at the same tier (a new village clone, React's dev double effect) finds its sets still in", async () => {
    const a = holdDressSets(IDS, "1k", gl);
    await a.loaded;
    a.letGo();
    const b = holdDressSets(IDS, "1k", gl);
    await b.loaded;
    vi.advanceTimersByTime(DRESS_KEEP_MS);
    expect(lib.released).toEqual([]);
    for (const id of IDS) expect(pbrSetHolders(id, "1k")).toBe(1);
  });

  it("a set others keep loaded without holding it (the creek's gravel) stays; a failed set is left out and let go", async () => {
    lib.cached.add("gravel@1k"); // the creek loaded it, no hold
    lib.fail.add("roof_giwa");
    const d = holdDressSets(IDS, "1k", gl);
    expect([...(await d.loaded).keys()].sort()).toEqual(["gravel", "wood_oak"]);
    d.letGo();
    vi.advanceTimersByTime(DRESS_KEEP_MS);
    expect(lib.released).toEqual(["wood_oak@1k"]);
    expect(lib.cached.has("gravel@1k")).toBe(true);
    for (const id of IDS) expect(pbrSetHolders(id, "1k")).toBe(0);
  });

  it("a remount at the same tier while the last dress's let-go is pending keeps that dress's free: the creek's gravel stays (re-review 12-04)", async () => {
    lib.cached.add("gravel@1k"); // the creek loaded it, no hold
    const a = holdDressSets(IDS, "1k", gl); // brings wood_oak and roof_giwa in
    await a.loaded;
    a.letGo();
    vi.advanceTimersByTime(1000);
    const b = holdDressSets(IDS, "1k", gl); // mid to low, a reconnect's new village: A's hold still counts
    await b.loaded;
    vi.advanceTimersByTime(1000);
    b.letGo();
    vi.advanceTimersByTime(DRESS_KEEP_MS - 2000); // A's let-go
    expect(lib.released).toEqual([]);
    for (const id of IDS) expect(pbrSetHolders(id, "1k")).toBe(1);
    vi.advanceTimersByTime(2000); // B's, the last
    for (const id of IDS) expect(pbrSetHolders(id, "1k")).toBe(0);
    expect(lib.cached.has("gravel@1k")).toBe(true);
    expect([...lib.released].sort()).toEqual(["roof_giwa@1k", "wood_oak@1k"]); // the ones the dress brought in still go
    // and two dresses on at once (neither let go yet when the second holds) decide the same way
    const c = holdDressSets(IDS, "1k", gl);
    const d = holdDressSets(IDS, "1k", gl);
    await Promise.all([c.loaded, d.loaded]);
    c.letGo();
    d.letGo();
    vi.advanceTimersByTime(DRESS_KEEP_MS);
    expect(lib.cached.has("gravel@1k")).toBe(true);
    expect(lib.released.filter((k) => k === "gravel@1k")).toEqual([]);
  });
});
