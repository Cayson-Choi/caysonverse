/**
 * Never delete a GL program while its parallel compile is still running (fix 2026-11-29).
 *
 * With KHR_parallel_shader_compile the GPU process keeps watching a program until its link completes. three deletes a program as
 * soon as its last material is disposed — and some are disposed a few dozen milliseconds after their program was started (the lake
 * shop's interior unmounting as the player steps into a building, the gate having just compiled it). Deleted mid-compile, the
 * program's name is free again; the very next shaders the room entry creates take it, and the pending completion check then lands
 * on a shader: ANGLE's "GL_INVALID_OPERATION: glGetProgramiv: Expected a program name, but found a shader name" (measured: a night
 * classroom or café entry in ~1 of 3 runs; with every delete held until its compile reported done, 0).
 *
 * So a delete of a program whose COMPLETION_STATUS_KHR is still false waits (polled each frame) until the compile is done, then
 * goes through; one that has waited `MAX_WAIT_MS` is deleted anyway. A program already done is deleted at once, as before.
 */
export const COMPLETION_STATUS_KHR = 0x91b1;
/** The longest a delete is held (ms). */
export const MAX_WAIT_MS = 5000;

type Ctx = Pick<WebGL2RenderingContext, "deleteProgram" | "getProgramParameter" | "isProgram" | "isContextLost">;

/** Patch a context's deleteProgram; returns the restore. */
export function deferProgramDeletes(ctx: Ctx, now: () => number = () => performance.now(), later: (f: () => void) => void = (f) => void setTimeout(f, 16)): () => void {
  const original = ctx.deleteProgram;
  const held: Array<{ p: WebGLProgram; since: number }> = [];
  let polling = false;
  const done = (p: WebGLProgram): boolean => {
    try {
      return ctx.isContextLost() || !ctx.isProgram(p) || ctx.getProgramParameter(p, COMPLETION_STATUS_KHR) !== false;
    } catch {
      return true;
    }
  };
  const poll = () => {
    const t = now();
    for (let i = held.length - 1; i >= 0; i--) {
      const h = held[i]!;
      if (done(h.p) || t - h.since > MAX_WAIT_MS) {
        held.splice(i, 1);
        original.call(ctx, h.p);
      }
    }
    if (held.length) later(poll);
    else polling = false;
  };
  ctx.deleteProgram = function (this: unknown, p: WebGLProgram | null) {
    if (!p || done(p)) return original.call(ctx, p);
    held.push({ p, since: now() });
    if (!polling) {
      polling = true;
      later(poll);
    }
  } as typeof ctx.deleteProgram;
  return () => {
    ctx.deleteProgram = original;
    for (const h of held.splice(0)) original.call(ctx, h.p);
  };
}
