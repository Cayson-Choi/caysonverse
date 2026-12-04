/**
 * The exterior dress's library sets (ExteriorDress.tsx), held while the dress is on (code review 12-04: pinned for the page's life, a PC
 * dropping from high to low kept its ~10 sets at 2K, ~170 MB of GPU maps, for good). Held (lots/lotTextures holdPbrSet): a lot's bank
 * letting go of a set it shares never frees it under the dress. Let go a while after the dress comes off (a remount at the same tier, a
 * new village clone or React's dev double effect, finds them still in); then freed if the dress brought it in or a bank held it, as
 * the park's visit does (land/parkSurfaces.ts), never a set others keep loaded without holding it.
 */
import type { WebGLRenderer } from "three";
import { holdPbrSet, letGoPbrSet, pbrSetHolders } from "./lots/lotTextures";
import { pbrSetCached, type PbrSet, type PbrTier } from "./pbr/pbrLibrary";

/** How long (ms) after the dress comes off its sets are let go. */
export const DRESS_KEEP_MS = 3000;

export interface DressSets {
  /** The sets that loaded (a failed one is left out: its surfaces keep the baked faces). */
  loaded: Promise<Map<string, PbrSet>>;
  /** The dress came off: let go of every set, DRESS_KEEP_MS later. Once only. */
  letGo: () => void;
}

export function holdDressSets(ids: readonly string[], tier: PbrTier, gl: WebGLRenderer): DressSets {
  const holds = [...new Set(ids)].map((id) => ({ id, free: !pbrSetCached(id, tier) || pbrSetHolders(id, tier) > 0 }));
  const loaded = Promise.all(holds.map(({ id }) => holdPbrSet(id, tier, gl).then((s) => [id, s] as const).catch(() => null))).then((all) => {
    const sets = new Map<string, PbrSet>();
    for (const e of all) if (e) sets.set(e[0], e[1]);
    return sets;
  });
  let held = true;
  return {
    loaded,
    letGo() {
      if (!held) return;
      held = false;
      setTimeout(() => {
        for (const h of holds) letGoPbrSet(h.id, tier, h.free);
      }, DRESS_KEEP_MS);
    },
  };
}
