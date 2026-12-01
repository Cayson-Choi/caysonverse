import type { Camera, Material, Object3D, Scene, WebGLRenderTarget, WebGLRenderer } from "three";

/** The frame's own target (the rich tier's half-float one; null: the screen), told by PostEffects (QualityEffects.tsx). */
let frameTarget: WebGLRenderTarget | null = null;
export function setFrameTarget(t: WebGLRenderTarget | null): void {
  frameTarget = t;
}
export const frameTargetNow = (): WebGLRenderTarget | null => frameTarget;

/**
 * Compile for the target the frame is drawn into: a program depends on it (the rich tier's has no tone mapping and a linear output). A
 * warm-up with no target set compiled every material a second time, for the screen, where the rich tier never draws it: about 150 of the
 * entry's 500 programs, on a GPU thread that links ~30 a second (2026-12-02). A target already set is the caller's own.
 */
function compileForFrame(gl: Pick<WebGLRenderer, "compile"> & Partial<Pick<WebGLRenderer, "getRenderTarget" | "setRenderTarget">>, scene: Object3D, camera: Camera, targetScene: Scene | null): Set<Material> {
  if (!frameTarget || !gl.getRenderTarget || !gl.setRenderTarget || gl.getRenderTarget() !== null) return gl.compile(scene, camera, targetScene) as Set<Material>;
  gl.setRenderTarget(frameTarget);
  try {
    return gl.compile(scene, camera, targetScene) as Set<Material>;
  } finally {
    gl.setRenderTarget(null);
  }
}

/**
 * three's `compileAsync`, but safe when a material goes away while its program links: three's own check reads
 * `currentProgram.isReady()` in a timer and throws (an uncaught TypeError: "Cannot read properties of undefined
 * (reading 'isReady')") when the material was disposed meanwhile (the phone tier freeing the village's or the parked
 * vegetation's buffers, a cancelled build, a tier switch). A material without a program is no longer waited for.
 */
export function compileSafely(
  gl: Pick<WebGLRenderer, "compile" | "properties" | "extensions"> & Partial<Pick<WebGLRenderer, "getRenderTarget" | "setRenderTarget">>,
  scene: Object3D,
  camera: Camera,
  targetScene: Scene | null = null,
): Promise<unknown> {
  let materials: Set<Material>;
  try {
    materials = compileForFrame(gl, scene, camera, targetScene);
  } catch {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const check = () => {
      for (const m of materials) {
        const program = (gl.properties.get(m) as { currentProgram?: { isReady(): boolean | null; program?: unknown } }).currentProgram;
        // (a program released meanwhile — its material freed, three's destroy() clears `program` — is never asked: a deleted object)
        if (programSettled(program)) materials.delete(m);
      }
      if (materials.size === 0) resolve(scene);
      else setTimeout(check, 10);
    };
    if (gl.extensions.has("KHR_parallel_shader_compile")) check();
    else setTimeout(check, 10);
  });
}

/**
 * Whether a three program is still ready to be asked about: false for one three has released (its GL object deleted, or about to
 * be) — asking a deleted program for its status is the "glGetProgramiv: Program object expected" GL warning. A released program
 * counts as settled (`true`): nothing is left to wait for. `ready` is the program's own `isReady()` (null: no program yet).
 */
export function programSettled(program: { isReady(): boolean | null; program?: unknown; usedTimes?: number } | null | undefined): boolean {
  if (!program) return true;
  if (("program" in program && program.program === undefined) || program.usedTimes === 0) return true;
  try {
    return program.isReady() !== false;
  } catch {
    return true; // a lost context
  }
}
