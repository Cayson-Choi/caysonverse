/**
 * The park's hand-built rides (the moon boat, the drop tower), built in a worker from the moment the player nears the gate
 * (parkAssets.ts preloadPark) so that the park's door does not wait for them on the main thread: 6 of a phone's 8 blocked seconds
 * (measured 2026-12-01). Without a worker, or if it fails or never answers, they are built on the page: the same result.
 * The park suspends on them with its files (useParkAssets), and lets them go after it unmounts (holdRideBuilds).
 */
import { buildRides, type RideBuilds } from "./rideBuildPack";

export { dropTowerFrom, moonBoatFrom } from "./rideBuildPack";

/** A worker that has not answered after this long (ms) is given up on. */
export const RIDE_WORKER_CAP_MS = 15_000;

export interface RideJob {
  done: RideBuilds | null;
  promise: Promise<void>;
}

/** Start a build (tests pass their own worker). */
export function rideJob(makeWorker: (() => Worker) | null): RideJob {
  const job: RideJob = { done: null, promise: Promise.resolve() };
  const onPage = () => {
    job.done ??= buildRides();
  };
  if (!makeWorker) {
    onPage();
    return job;
  }
  job.promise = new Promise<void>((resolve) => {
    let w: Worker | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (r: RideBuilds | null) => {
      if (job.done) return;
      clearTimeout(timer);
      w?.terminate();
      if (r) job.done = r;
      else onPage();
      resolve();
    };
    try {
      w = makeWorker();
      w.onmessage = (e: MessageEvent<RideBuilds>) => end(e.data);
      w.onerror = () => end(null);
      timer = setTimeout(() => end(null), RIDE_WORKER_CAP_MS);
      w.postMessage(0);
    } catch {
      end(null);
    }
  });
  return job;
}

let job: RideJob | null = null;

export const rideBuildsStarted = (): boolean => job !== null;
export function startRideBuilds(): void {
  job ??= rideJob(typeof Worker === "undefined" ? null : () => new Worker(new URL("./rideBuildWorker.ts", import.meta.url), { type: "module" }));
}

/** The built rides; suspends until they are in. */
export function useRideBuilds(): RideBuilds {
  startRideBuilds();
  if (!job!.done) throw job!.promise;
  return job!.done;
}

/** How long (ms) after the park unmounted its rides' arrays go: a remount (a quality tier change) finds them still there. */
export const RIDE_KEEP_MS = 3000;
let holders = 0;
/**
 * Held while the park is mounted (an effect; returns its release). A while after the last release the arrays go with the park (the
 * next walk to the gate builds them again, off the page); never under a mounted park, whose next render would suspend on them.
 */
export function holdRideBuilds(): () => void {
  holders++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holders--;
    setTimeout(() => {
      if (holders === 0 && job?.done) job = null;
    }, RIDE_KEEP_MS);
  };
}
