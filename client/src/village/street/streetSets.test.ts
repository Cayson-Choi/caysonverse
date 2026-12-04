/**
 * The street's two library sets (holdStreetSets, code review 12-05 #3 and #7): held while the village is up, the entry's reveal held
 * until both are on their materials (or failed); let go STREET_KEEP_MS after the village goes (a remount in that time keeps them);
 * freed only when this hold brought them in or a bank holds them too, never a set others keep loaded without holding it; a load that
 * ends after the session never lands on the materials.
 */
import { Texture, MeshStandardMaterial, type WebGLRenderer } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Deferred = { resolve(): void; reject(e: Error): void };
const lib = vi.hoisted(() => ({ cached: new Set<string>(), released: [] as string[], calls: [] as string[], pending: new Map<string, Deferred>() }));
vi.mock("../pbr/pbrLibrary", async (importOriginal) => {
  const real = await importOriginal<typeof import("../pbr/pbrLibrary")>();
  return {
    ...real,
    // each load waits for the test to end it (`finish`)
    getPbrSet: (id: string, tier: string) => {
      const key = `${id}@${tier}`;
      lib.calls.push(key);
      lib.cached.add(key);
      return new Promise((resolve, reject) => {
        lib.pending.set(key, {
          resolve: () => {
            const tex = (name: string) => Object.assign(new Texture(), { name: `${id}_${name}` });
            resolve({ id, tier, info: real.pbrSetInfo(id), map: tex("map"), normalMap: tex("normal"), orm: tex("orm") });
          },
          reject,
        });
      });
    },
    pbrSetCached: (id: string, tier: string) => lib.cached.has(`${id}@${tier}`),
    releasePbrSet: async (id: string, tier: string) => {
      if (lib.cached.delete(`${id}@${tier}`)) lib.released.push(`${id}@${tier}`);
    },
  };
});

import { STREET_FABRIC, STREET_KEEP_MS, STREET_LOAD_LABEL, STREET_SET_TIER, STREET_STEEL, bindStreetSet, holdStreetSets, streetSetReady } from "./streetSurfaces";
import { holdPbrSet, letGoPbrSet, pbrSetHolders } from "../lots/lotTextures";
import { loadTracker } from "../../game/loadTracker";

const gl = {} as WebGLRenderer;
const key = (id: string) => `${id}@${STREET_SET_TIER}`;
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
const finish = async (id: string, fail = false) => {
  const d = lib.pending.get(key(id))!;
  lib.pending.delete(key(id));
  if (fail) d.reject(new Error(`${id}: 404`));
  else d.resolve();
  await flush();
};
const revealHeld = () => loadTracker.urls().includes(`(${STREET_LOAD_LABEL})`);
const onScan = (m: MeshStandardMaterial) => m.normalMap?.name.startsWith("street_standin") === false;

const made: MeshStandardMaterial[] = [];
function bound(id: typeof STREET_STEEL | typeof STREET_FABRIC): MeshStandardMaterial {
  const m = bindStreetSet(new MeshStandardMaterial(), id);
  made.push(m);
  return m;
}

beforeEach(() => {
  lib.cached.clear();
  lib.released.length = 0;
  lib.calls.length = 0;
  lib.pending.clear();
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  for (const id of [...lib.pending.keys()]) lib.pending.get(id)!.resolve();
  await flush();
  vi.advanceTimersByTime(STREET_KEEP_MS);
  for (const m of made.splice(0)) m.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const id of [STREET_STEEL, STREET_FABRIC]) expect(pbrSetHolders(id, STREET_SET_TIER), id).toBe(0);
  expect(revealHeld()).toBe(false);
});

describe("the street sets' hold", () => {
  it("holds the entry's reveal until both sets are on their materials", async () => {
    const steel = bound(STREET_STEEL);
    const cloth = bound(STREET_FABRIC);
    const letGo = holdStreetSets(gl);
    expect(revealHeld()).toBe(true);
    await finish(STREET_FABRIC);
    expect(onScan(cloth)).toBe(true);
    expect(revealHeld()).toBe(true);
    await finish(STREET_STEEL);
    expect(onScan(steel)).toBe(true);
    expect(revealHeld()).toBe(false);
    letGo();
  });

  it("a failed load lets the reveal go too, its materials stay on their stand-ins", async () => {
    const steel = bound(STREET_STEEL);
    const cloth = bound(STREET_FABRIC);
    const letGo = holdStreetSets(gl);
    await finish(STREET_STEEL, true);
    expect(revealHeld()).toBe(true);
    await finish(STREET_FABRIC);
    expect(revealHeld()).toBe(false);
    expect(onScan(steel)).toBe(false);
    expect(streetSetReady(STREET_STEEL)).toBe(false);
    expect(onScan(cloth)).toBe(true);
    letGo();
  });

  it("keeps the sets STREET_KEEP_MS after the village goes: a remount in that time loads nothing again", async () => {
    const cloth = bound(STREET_FABRIC);
    const first = holdStreetSets(gl);
    await finish(STREET_STEEL);
    await finish(STREET_FABRIC);
    first();
    first(); // once only
    vi.advanceTimersByTime(STREET_KEEP_MS - 1);
    expect(streetSetReady(STREET_FABRIC)).toBe(true);
    // React's dev double effect, a remount: the same session
    const second = holdStreetSets(gl);
    expect(lib.calls).toEqual([key(STREET_STEEL), key(STREET_FABRIC)]);
    expect(revealHeld()).toBe(false);
    vi.advanceTimersByTime(STREET_KEEP_MS);
    expect(onScan(cloth)).toBe(true);
    expect(lib.released).toEqual([]);
    second();
    vi.advanceTimersByTime(STREET_KEEP_MS - 1);
    expect(lib.released).toEqual([]);
    vi.advanceTimersByTime(1);
    // gone: the materials back on their stand-ins, the sets this hold brought in freed
    expect(onScan(cloth)).toBe(false);
    expect(streetSetReady(STREET_FABRIC)).toBe(false);
    expect([...lib.released].sort()).toEqual([key(STREET_FABRIC), key(STREET_STEEL)].sort());
  });

  it("frees a set others keep loaded only when they hold it (a bank), never one they keep without holding", async () => {
    // fabric: loaded before by someone who does not hold it; steel: loaded and held by a lot bank
    lib.cached.add(key(STREET_FABRIC));
    void holdPbrSet(STREET_STEEL, STREET_SET_TIER, gl);
    await finish(STREET_STEEL);
    const letGo = holdStreetSets(gl);
    await finish(STREET_STEEL);
    await finish(STREET_FABRIC);
    letGo();
    vi.advanceTimersByTime(STREET_KEEP_MS);
    // the bank still holds steel; fabric's unheld owner keeps it
    expect(lib.released).toEqual([]);
    expect(pbrSetHolders(STREET_STEEL, STREET_SET_TIER)).toBe(1);
    letGoPbrSet(STREET_STEEL, STREET_SET_TIER);
    expect(lib.released).toEqual([key(STREET_STEEL)]);
    expect(lib.cached.has(key(STREET_FABRIC))).toBe(true);
  });

  it("a load that ends after the village went never lands on the materials; the reveal's hold went with the session", async () => {
    const cloth = bound(STREET_FABRIC);
    const letGo = holdStreetSets(gl);
    letGo();
    vi.advanceTimersByTime(STREET_KEEP_MS);
    expect(revealHeld()).toBe(false);
    await finish(STREET_FABRIC);
    await finish(STREET_STEEL);
    expect(onScan(cloth)).toBe(false);
    expect(streetSetReady(STREET_FABRIC)).toBe(false);
    // a new session loads them again, and holds the reveal again
    const again = holdStreetSets(gl);
    expect(revealHeld()).toBe(true);
    await finish(STREET_FABRIC);
    await finish(STREET_STEEL);
    expect(onScan(cloth)).toBe(true);
    again();
  });
});
