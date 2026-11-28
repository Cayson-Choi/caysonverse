import { useSyncExternalStore } from "react";
import type { LotId } from "@caysonverse/shared/village/villageLots";

/**
 * Which lot buildings are drawn now (L5): the village clone's old plot signs and posts go only while their lot stands
 * (LotsVillagePatch, PlotMarkers), so a failed lot file leaves the plot as it was.
 */
let drawn: readonly LotId[] = [];
const listeners = new Set<() => void>();

export function setLotsDrawn(ids: readonly LotId[]): void {
  if (ids.length === drawn.length && ids.every((id, i) => drawn[i] === id)) return;
  drawn = [...ids];
  for (const l of listeners) l();
}

export function lotsDrawn(): readonly LotId[] {
  return drawn;
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useLotsDrawn(): readonly LotId[] {
  return useSyncExternalStore(subscribe, lotsDrawn, lotsDrawn);
}

/**
 * The lot buildings are mounted but not on screen yet (fix/flows-1129): set while VillageLots is up and its root still hidden (the
 * far albedo and the exterior lightmaps go up first), cleared once a frame has been drawn with them, when their load failed, and
 * when VillageLots unmounts. The "마을로 나가는 중…" screen (AreaLoadingOverlay) waits for it, so the way out of a lot building never
 * lifts onto the grass where the building you just left is not drawn yet (PC 2026-11-28 sweep: the chapel popped in 0.7-1.6 s later).
 */
let pending = false;
const pendingListeners = new Set<() => void>();

export function setLotsPending(on: boolean): void {
  if (pending === on) return;
  pending = on;
  for (const l of pendingListeners) l();
}

export function lotsPending(): boolean {
  return pending;
}

function subscribePending(fn: () => void): () => void {
  pendingListeners.add(fn);
  return () => pendingListeners.delete(fn);
}

export function useLotsPending(): boolean {
  return useSyncExternalStore(subscribePending, lotsPending, lotsPending);
}
