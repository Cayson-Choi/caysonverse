import type { Camera, Object3D, Scene, WebGLRenderTarget, WebGLRenderer } from "three";
import { compileSafely } from "../../game/compileSafely";
import { activePostChain } from "../../game/QualityEffects";

/**
 * The rooms behind the buildings' glass come and go without a pop (owner 2026-11-30: walking from the plaza to 케이슨 카페 at night on his
 * phone, "카페 안이 막 불이 켜졌다 꺼졌다 하는 것 같기도 하고 … 계속 화면이 정신없이 바뀌고 번쩍거려").
 *
 * Measured before (e2e/approach-flicker.mjs, phone 390x844, night): the café's upper windows went from the far pane's warm lamplit glow to
 * clear glass over the real room in ONE frame (building region luma -20), while the room's meshes were still being compiled and uploaded a
 * few a frame (the program gate draws an object only once its shader is ready: ~12 programs) — the room filled in piece by piece behind
 * glass that was already clear; and the show / hide threshold had only 8 m of hysteresis with the plaza's spawn inside that band (58 m from
 * the café, shown under 55, hidden over 63), so moving about the plaza switched it both ways, each time a reload and a recompile.
 *
 * So every showcase (the café, the lots, the houses, the memorial hall):
 *  - wants its room through a `NearLatch`: a wider band (enter under `enter`, leave over `leave`) and a minimum hold between switches;
 *  - draws the room behind a still-dark pane first and waits until it is drawable (`whenDrawable`: its programs compiled off the main
 *    thread, then a short settle for the textures and buffers the gate uploads a few a frame);
 *  - then fades the pane clear over SHOW_FADE_S (`fadeToward`), and on leaving fades it dark again BEFORE the room is let go.
 * Nothing is added per frame but a few number writes.
 */

/** Seconds for a pane to go from dark to clear (or back). */
export const SHOW_FADE_S = 0.9;
/** Seconds after the room's programs are ready before the fade starts (its textures and buffers go up a few a frame). */
export const SHOW_SETTLE_S = 0.35;
/** The longest wait (ms) for the room's programs; past it the fade starts anyway (the program gate draws it its own way by then). */
export const SHOW_COMPILE_MAX_MS = 3000;
/** Seconds a latch keeps its state after a switch (a camera swinging round the boundary does not switch it back and forth). */
export const SHOW_HOLD_S = 2.5;

/** Distance hysteresis with a minimum hold: on under `enter`, off over `leave`, never two switches within `holdS`. */
export class NearLatch {
  on = false;
  private since = -Infinity;
  constructor(
    readonly enter: number,
    readonly leave: number,
    readonly holdS = SHOW_HOLD_S,
  ) {}
  /** `d`: the distance now; `t`: seconds (any clock). Returns the state. */
  update(d: number, t: number): boolean {
    const want = this.on ? d < this.leave : d < this.enter;
    if (want !== this.on && t - this.since >= this.holdS) {
      this.on = want;
      this.since = t;
    }
    return this.on;
  }
  /** Forget the state (a new tier or model). */
  reset(): void {
    this.on = false;
    this.since = -Infinity;
  }
}

/** One step of a fade from `k` toward `target` (0 or 1) at a full swing per `seconds`; `dt` clamped so a long frame does not jump it. */
export function fadeToward(k: number, target: number, dt: number, seconds = SHOW_FADE_S): number {
  const step = Math.min(Math.max(dt, 0), 0.1) / Math.max(seconds, 1e-3);
  return target > k ? Math.min(target, k + step) : Math.max(target, k - step);
}

/** The pane's clear share for a fade value: eased at both ends (no visible kink as the fade starts or ends). */
export function clearShare(k: number): number {
  const x = Math.max(0, Math.min(1, k));
  return x * x * (3 - 2 * x);
}

/**
 * Resolves once `objects` can be drawn without holding a frame: their programs compiled (against `scene`'s lights, off the main thread
 * where the browser can), at most SHOW_COMPILE_MAX_MS, then SHOW_SETTLE_S more.
 */
export function whenDrawable(gl: WebGLRenderer, objects: readonly Object3D[], camera: Camera, scene: Scene): Promise<void> {
  // for the target the frame is really drawn into (the rich tier's post chain, or the screen): the program depends on it (SceneWarmUp)
  const target = activePostChain()?.target ?? null;
  const compiled = Promise.all(objects.map((o) => warmInto(gl, o, camera, scene, target)));
  const cap = new Promise((r) => setTimeout(r, SHOW_COMPILE_MAX_MS));
  return Promise.race([compiled, cap]).then(() => new Promise<void>((r) => setTimeout(r, SHOW_SETTLE_S * 1000)));
}

function warmInto(gl: WebGLRenderer, o: Object3D, camera: Camera, scene: Scene, target: WebGLRenderTarget | null): Promise<unknown> {
  const prev = gl.getRenderTarget();
  gl.setRenderTarget(target);
  try {
    return compileSafely(gl, o, camera, scene).catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  } finally {
    gl.setRenderTarget(prev);
  }
}
