/// <reference lib="webworker" />
/** The moon boat and the drop tower built off the page (rideBuild.ts): seconds of a phone's main thread when the park opened. */
import { buildRides, rideTransfers } from "./rideBuildPack";

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = () => {
  const r = buildRides();
  scope.postMessage(r, rideTransfers(r));
};
