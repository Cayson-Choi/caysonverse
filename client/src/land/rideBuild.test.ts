import { MeshBasicMaterial, type Material, type Mesh } from "three";
import { describe, expect, it, vi } from "vitest";
import { buildDropTower, type K } from "./dropTowerBuild";
import { buildMoonBoat, moonLeatherPixels, type MatKey } from "./moonBoatBuild";
import { RIDE_KEEP_MS, RIDE_WORKER_CAP_MS, holdRideBuilds, rideBuildsStarted, rideJob, startRideBuilds } from "./rideBuild";
import { buildRides, dropTowerFrom, moonBoatFrom, rideTransfers, type RideBuilds } from "./rideBuildPack";

const mats = new Proxy({} as Record<string, Material>, { get: (t, k: string) => (t[k] ??= new MeshBasicMaterial({ name: k })) });
const same = (a: Mesh[], b: Mesh[]) => {
  expect(a.length).toBe(b.length);
  a.forEach((m, i) => {
    const n = b[i]!;
    expect(m.material).toBe(n.material);
    expect(Object.keys(m.geometry.attributes).sort()).toEqual(Object.keys(n.geometry.attributes).sort());
    for (const [k, v] of Object.entries(m.geometry.attributes)) expect(Buffer.compare(Buffer.from(v.array.buffer, v.array.byteOffset, v.array.byteLength), Buffer.from(n.geometry.attributes[k]!.array.buffer, n.geometry.attributes[k]!.array.byteOffset, n.geometry.attributes[k]!.array.byteLength)), k).toBe(0);
    expect(m.geometry.index?.array ?? null).toEqual(n.geometry.index?.array ?? null);
    m.updateMatrix();
    n.updateMatrix();
    expect(m.matrix.elements).toEqual(n.matrix.elements);
    expect([m.castShadow, m.receiveShadow]).toEqual([n.castShadow, n.receiveShadow]);
  });
};
/** a worker whose messages cross as the browser's do: structured clone with the transfers */
const fake = (reply: (w: Worker) => void) => {
  const w = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage: () => reply(w as unknown as Worker) };
  return w as unknown as Worker & { terminate: ReturnType<typeof vi.fn> };
};

describe("the rides built off the page", () => {
  it("come back exactly as they are built on the page", async () => {
    const w = fake((w) => {
      const r = buildRides();
      w.onmessage!({ data: structuredClone(r, { transfer: rideTransfers(r) }) } as MessageEvent<RideBuilds>);
    });
    const job = rideJob(() => w);
    await job.promise;
    expect(w.terminate).toHaveBeenCalled();
    const m = moonBoatFrom(job.done!.moon, mats as Record<MatKey, Material>);
    const m0 = buildMoonBoat(mats as Record<MatKey, Material>);
    same(m.boat, m0.boat);
    same(m.frame, m0.frame);
    expect([m.boatBulbs, m.frameBulbs, m.stars]).toEqual([m0.boatBulbs, m0.frameBulbs, m0.stars]);
    const d = dropTowerFrom(job.done!.drop, mats as Record<K, Material>);
    const d0 = buildDropTower(mats as Record<K, Material>);
    same(d.tower, d0.tower);
    same(d.car, d0.car);
    same(d.harness, d0.harness);
    expect([d.towerBulbs, d.carBulbs]).toEqual([d0.towerBulbs, d0.carBulbs]);
    const px = moonLeatherPixels();
    expect(Buffer.compare(Buffer.from(job.done!.moon.leather.col.buffer), Buffer.from(px.col.buffer))).toBe(0);
    expect(Buffer.compare(Buffer.from(job.done!.moon.leather.nrm.buffer), Buffer.from(px.nrm.buffer))).toBe(0);
  }, 30000);
  it("stay while a park is mounted, through a remount, and go a while after the last one", async () => {
    vi.useFakeTimers();
    startRideBuilds(); // (no Worker here: built on the page)
    const first = holdRideBuilds();
    first();
    const second = holdRideBuilds();
    vi.advanceTimersByTime(RIDE_KEEP_MS * 2);
    expect(rideBuildsStarted()).toBe(true);
    second();
    second();
    expect(rideBuildsStarted()).toBe(true);
    vi.advanceTimersByTime(RIDE_KEEP_MS + 1);
    expect(rideBuildsStarted()).toBe(false);
    vi.useRealTimers();
  }, 30000);
  it("are built on the page when there is no worker, it fails, or it never answers", async () => {
    expect(rideJob(null).done).not.toBeNull();
    const bad = rideJob(() => fake((w) => w.onerror!(new Event("error") as ErrorEvent)));
    await bad.promise;
    expect(bad.done).not.toBeNull();
    const none = rideJob(() => {
      throw new Error("no worker");
    });
    await none.promise;
    expect(none.done).not.toBeNull();
    vi.useFakeTimers();
    const mute = rideJob(() => fake(() => {}));
    expect(mute.done).toBeNull();
    vi.advanceTimersByTime(RIDE_WORKER_CAP_MS + 1);
    await mute.promise;
    vi.useRealTimers();
    expect(mute.done).not.toBeNull();
  }, 60000);
});
