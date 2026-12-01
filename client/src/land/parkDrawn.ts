/**
 * When the park counts as drawn (ParkReadyProbe, ParkWorld.tsx): clean frames in a row, read from the shader gate (programGate.ts).
 * A frame is clean when the gate held no draw back in it and has nothing compiling. The first two frames after the mount never count
 * (nothing of the park has been drawn before them).
 */
export const PARK_CLEAN_FRAMES = 3;
/** The loading screen goes anyway this long (ms) after the mount: something that keeps compiling must never hold the player out. */
export const PARK_DRAWN_CAP_MS = 10_000;

/** The streak of clean frames after one more: `seen` frames since the mount, `heldNow` draws held back in the last one, `pending` compiles. */
export function parkCleanStreak(streak: number, seen: number, heldNow: number, pending: number): number {
  return seen > 2 && heldNow === 0 && pending === 0 ? streak + 1 : 0;
}

export function parkDrawn(streak: number, sinceMountMs: number): boolean {
  return streak >= PARK_CLEAN_FRAMES || sinceMountMs > PARK_DRAWN_CAP_MS;
}
