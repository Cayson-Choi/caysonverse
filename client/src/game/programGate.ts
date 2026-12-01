import { deferProgramDeletes } from "./programDelete";
import type { BufferGeometry, Camera, Material, Object3D, Scene, Texture, WebGLRenderTarget, WebGLRenderer } from "three";

/**
 * Never wait for a shader in the middle of a frame (perf/no-hitch, 2026-11-17).
 *
 * three compiles a material's program the first time an object with it is drawn, and its first use reads the program's
 * uniforms, which blocks until the GPU process has finished compiling and linking. Content that comes in after the scene's
 * warm-up (the waterfall, the lake and its shop, the bus, the fountain coming back after the hall, a house's rooms) was
 * measured to block 200-850 ms per frame on a desktop GPU, several frames in a row (e2e/perf-routes.mjs: the HUD's
 * compass and minimap stood still for about a second).
 *
 * With KHR_parallel_shader_compile the compile itself runs off the main thread; only the wait blocks. So every draw is
 * gated (the scene's pass and the shadow passes, whose depth materials are compiled the same way against the frame's
 * scene): an object whose program for this material is not compiled yet is not drawn this frame; right after the frame
 * its program is started with `renderer.compile` (with the render target the frame drew into: the program depends on
 * it), at most MAX_COMPILES_PER_FLUSH a frame, and the object is drawn from the first frame its program reports ready
 * (`isReady`, a non-blocking query). A program's first use reads it back from the GPU process, a synchronous call that
 * waits for every compile still queued there (measured: 100-500 ms on ANGLE/D3D11), so a never-used program is held
 * until the gate's compiles are done. The object shows up a few frames
 * late the first time it is ever seen, instead of the whole picture freezing. After `MAX_SKIP_MS` it is drawn anyway
 * (three's own synchronous path), so nothing can stay hidden.
 *
 * Textures too: a texture loaded as an <img> (drei's useTexture: the light maps) is decoded on the main thread by its first
 * upload, 100-250 ms for a 2048² light map. An object whose material has a texture not on the GPU yet is held back the
 * same way: the <img> is decoded off the main thread first (`img.decode()`, which keeps the pixels with the image), then
 * the textures are uploaded a few per frame.
 *
 * A program is tracked per scene, per material and per object variant (instanced, skinned, batched, morphed, shadow-receiving,
 * vertex colours, tangents: the parts of three's program key that come from the object, not the material). A material
 * whose `version` moved (needsUpdate) is drawn three's way that once (holding it back would make it blink; three usually
 * finds the same program), and the gate follows the program three picked.
 */

interface ProgramLike {
  isReady(): boolean | null;
  /** three's WebGLProgram: the GL program (undefined once destroyed) and how many materials use it (0: released). */
  program?: unknown;
  usedTimes?: number;
}
interface Track {
  /** variant → the program `renderer.compile` made for it */
  programs: Map<string, ProgramLike>;
  /** variant → when it was first held back (ms) */
  since: Map<string, number>;
  version: number;
  /** the material's <img> textures are uploaded or decoded (null: not looked at yet) */
  texReady: boolean | null;
}

/**
 * Whether a program's compile is done, without asking GL about one three has released (its GL object deleted, or about
 * to be: a deleted program warns "glGetProgramiv: Program object expected"). A released program counts as done.
 */
function programReady(p: ProgramLike): boolean {
  if (("program" in p && p.program === undefined) || p.usedTimes === 0) return true;
  try {
    return p.isReady() !== false;
  } catch {
    return true;
  }
}

/** How long (ms) an object may be held back before three draws it its own way (it waits for the compile). */
export const MAX_SKIP_MS = 3000;
/** The same behind a loading screen: frames are seconds apart there, and a wait forced short is a texture decoded in the middle of a frame. */
export const VEILED_MAX_SKIP_MS = 12_000;
/** Bytes of never-drawn geometry a frame may upload (its first draw copies its buffers to the GPU). */
export const GEOMETRY_BYTES_PER_FRAME = 4 * 1024 * 1024;
/** The same on a touch device (a phone's CPU copies them several times slower: a 4 MB frame cost ~100 ms at 4x). */
export const GEOMETRY_BYTES_PER_FRAME_TOUCH = 1.5 * 1024 * 1024;
/** VeilFrameThrottle registers its renderer while the loading veil covers its village, the park while its loading screen does. */
export const renderersBehindLoadingVeil = new WeakSet<WebGLRenderer>();
const geometryBytesPerFrame = (): number =>
  typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0 ? GEOMETRY_BYTES_PER_FRAME_TOUCH : GEOMETRY_BYTES_PER_FRAME;
/** DEV `?gatelog=1`: time every draw and log the slow ones and program switches (stats.mismatches). Off: the draw path as in production. */
const LOG = import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).get("gatelog") === "1";
/** Programs one flush (one frame) may start. */
const MAX_COMPILES_PER_FLUSH = 2;
/** Main-thread time (ms) one flush may spend starting compiles before it hands the thread back. */
const FLUSH_SLICE_MS = 6;
/** Behind a loading screen nobody sees a frame: a flush takes what a smooth game could not (the park's 130 programs at two a frame were 3 s). */
export const VEILED_COMPILES_PER_FLUSH = 32;
export const VEILED_FLUSH_SLICE_MS = 60;

export function variantOf(object: Object3D, geometry: BufferGeometry): string {
  const o = object as Object3D & { isInstancedMesh?: boolean; isSkinnedMesh?: boolean; isBatchedMesh?: boolean };
  const a = geometry.attributes;
  return (
    (o.isInstancedMesh ? "i" : "") +
    (o.isSkinnedMesh ? "s" : "") +
    (o.isBatchedMesh ? "b" : "") +
    (geometry.morphAttributes?.position || geometry.morphAttributes?.normal ? "m" : "") +
    (object.receiveShadow ? "r" : "") +
    (a.color ? "c" : "") +
    (a.tangent ? "t" : "")
  );
}

/** The bytes a geometry's buffers take (index and attributes). */
export function geometryBytes(g: BufferGeometry): number {
  let n = g.index?.array.byteLength ?? 0;
  for (const k in g.attributes) n += (g.attributes[k] as { array?: { byteLength: number } }).array?.byteLength ?? 0;
  return n;
}

/** The textures a material samples (its own map slots and, for a shader material, its uniforms). */
export function texturesOf(material: Material): Texture[] {
  const out: Texture[] = [];
  const m = material as unknown as Record<string, unknown> & { uniforms?: Record<string, { value?: unknown }> };
  for (const k in m) {
    const v = m[k] as { isTexture?: boolean } | null;
    if (v && typeof v === "object" && v.isTexture === true) out.push(v as Texture);
  }
  const u = m.uniforms;
  if (u) for (const k in u) {
    const v = u[k]?.value as { isTexture?: boolean } | null | undefined;
    if (v && typeof v === "object" && v.isTexture === true && !out.includes(v as Texture)) out.push(v as Texture);
  }
  return out;
}

type RenderBufferDirect = WebGLRenderer["renderBufferDirect"];

export interface ProgramGateStats {
  held: number;
  compiles: number;
  forced: number;
  pending: number;
  /** textures decoded off the main thread */
  decoded: number;
  /** textures uploaded ahead of their first draw */
  uploads: number;
  /** DEV: draws whose program was not the one the gate waited for (a program-key part the variant misses) */
  mismatches: string[];
}

/**
 * A shadow pass's depth material is one three shares between objects and sets up for each (its map, alpha map, alpha
 * test copied from the object's material just before the draw): those parts of its program key, read at the draw.
 */
interface DepthState {
  map: unknown;
  alphaMap: unknown;
  alphaTest: number;
}
function depthStateOf(m: Material): DepthState {
  const d = m as Material & { map?: unknown; alphaMap?: unknown };
  return { map: d.map ?? null, alphaMap: d.alphaMap ?? null, alphaTest: m.alphaTest };
}
function depthVariant(m: Material): string {
  const d = m as Material & { map?: unknown; alphaMap?: unknown };
  return (d.map ? "M" : "") + (d.alphaMap ? "A" : "") + (m.alphaTest > 0 ? "T" : "");
}

/** Install the gate on a renderer; returns the uninstall. Without KHR_parallel_shader_compile it does nothing. */
export function installProgramGate(
  gl: WebGLRenderer,
  now: () => number = () => performance.now(),
): { uninstall: () => void; stats: ProgramGateStats; prefetch: (root: Object3D) => void } {
  const stats: ProgramGateStats = { held: 0, compiles: 0, forced: 0, pending: 0, decoded: 0, uploads: 0, mismatches: [] };
  if (!gl.extensions.has("KHR_parallel_shader_compile")) return { uninstall: () => {}, stats, prefetch: () => {} };
  // (a program deleted mid-compile hands its name to the next shader: programDelete.ts)
  const ctx = (gl as { getContext?: () => unknown }).getContext?.() as WebGL2RenderingContext | undefined;
  const restoreDeletes = ctx && typeof ctx.deleteProgram === "function" ? deferProgramDeletes(ctx) : () => {};
  const own = gl as WebGLRenderer & { renderBufferDirect: RenderBufferDirect };
  const original = own.renderBufferDirect;
  const tracks = new WeakMap<Material, Track>();
  /** compile jobs for after this frame: one per material and variant */
  const queue = new Map<string, { material: Material; object: Object3D; camera: Camera; scene: Scene; target: WebGLRenderTarget | null; variant: string; shadow: boolean; depth: DepthState | null }>();
  /** programs the gate started that are still compiling */
  const compiling = new Set<ProgramLike>();
  /** programs drawn with at least once (their first use reads the program back from the GPU process: a synchronous wait) */
  const used = new WeakSet<ProgramLike>();
  /**
   * The render call in progress, else the last one: three draws a shadow pass with the lights state of that render call's
   * scene (inside `render`), or of the last one rendered (a shadow map drawn on its own, LiveSunShadows' cached slices),
   * so a depth program is compiled against that scene and its camera (whose layers pick the lights).
   */
  const renders: { scene: Scene; camera: Camera }[] = [];
  let lastRender: { scene: Scene; camera: Camera } | null = null;
  const ownRender = gl as WebGLRenderer & { render: WebGLRenderer["render"] };
  const originalRender = ownRender.render;
  ownRender.render = function (this: WebGLRenderer, scene, camera) {
    const r = { scene: scene as Scene, camera };
    if (renders.length === 0) {
      if (renderersBehindLoadingVeil.has(gl)) geometryBudget = Infinity;
      else if (geometryBudget === Infinity) geometryBudget = perFrameBytes;
    }
    renders.push(r);
    try {
      return originalRender.call(this, scene, camera);
    } finally {
      renders.pop();
      lastRender = r;
    }
  } as WebGLRenderer["render"];
  let programCount = 0;
  /** an object's main-pass key, kept while its scene, geometry and shadow-receiving stay (no string built per draw) */
  const keys = new WeakMap<Object3D, { scene: Scene; geometry: BufferGeometry; receive: boolean; key: string }>();
  const keyOf = (shadow: boolean, material: Material, scene: Scene, object: Object3D, geometry: BufferGeometry): string => {
    if (shadow) return `s${depthVariant(material)}.${scene.id}:${variantOf(object, geometry)}`;
    const k = keys.get(object);
    if (k && k.scene === scene && k.geometry === geometry && k.receive === object.receiveShadow) return k.key;
    const key = `${scene.id}:${variantOf(object, geometry)}`;
    keys.set(object, { scene, geometry, receive: object.receiveShadow, key });
    return key;
  };
  /** geometries drawn at least once (their buffers are on the GPU), and this frame's upload budget */
  const drawnGeometries = new WeakSet<BufferGeometry>();
  const perFrameBytes = geometryBytesPerFrame();
  let geometryBudget = perFrameBytes;
  let rafId = 0;
  const perFrame = () => {
    geometryBudget = perFrameBytes;
    // the queued work goes on every display frame, drawn or not (under the loading veil the scene is drawn a few times a
    // second only, and its compiles would crawl: VeilFrameThrottle)
    if (!flushQueued && (queue.size > 0 || uploads.size > 0)) {
      flushQueued = true;
      setTimeout(flush, 0);
    }
    rafId = requestAnimationFrame(perFrame);
  };
  if (typeof requestAnimationFrame === "function") rafId = requestAnimationFrame(perFrame);
  const anyCompiling = (): boolean => {
    // programs made elsewhere (the scenes' warm-ups: compileAsync) count too
    const all = (gl.info as { programs?: ProgramLike[] | null } | undefined)?.programs;
    if (all && all.length !== programCount) {
      programCount = all.length;
      // three's list holds the live programs only: one released meanwhile must not be asked again (a deleted object)
      const live = new Set(all);
      for (const p of compiling) if (!live.has(p)) compiling.delete(p);
      for (const p of all) if (!used.has(p)) compiling.add(p);
    }
    for (const p of compiling) if (programReady(p)) compiling.delete(p);
    return compiling.size > 0;
  };
  let ids = new WeakMap<Material, number>();
  let nextId = 1;
  let flushQueued = false;
  const seen = new Set<string>();
  const decodes = new WeakMap<Texture, "pending" | "done">();

  /** textures to upload, a few per frame (an upload with its mipmaps is 10-60 ms for 2048²) */
  const uploads = new Set<Texture>();
  const isUploaded = (tex: Texture) => (gl.properties.get(tex) as { __webglInit?: boolean }).__webglInit === true;

  /** After a frame that held something back: start compiles and upload textures, within a slice of main-thread time. */
  const flush = () => {
    flushQueued = false;
    const prev = gl.getRenderTarget();
    const start = now();
    let started = 0;
    const veiled = renderersBehindLoadingVeil.has(gl);
    const maxCompiles = veiled ? VEILED_COMPILES_PER_FLUSH : MAX_COMPILES_PER_FLUSH;
    const slice = veiled ? VEILED_FLUSH_SLICE_MS : FLUSH_SLICE_MS;
    for (const [key, job] of queue) {
      // a few a frame: three builds each shader's source on the main thread (a few ms each), and the GPU process compiles
      // them one after another; a synchronous call of a later frame waits for all those in flight. The held objects ask again.
      if (started >= maxCompiles || now() - start > slice) break;
      queue.delete(key);
      const t = tracks.get(job.material);
      if (!t || t.programs.has(job.variant)) continue;
      // compile only this object (not its children: they are gated on their own), against the frame's lights and target
      const kids = job.object.children;
      const own = (job.object as Object3D & { material?: Material | Material[] }).material;
      job.object.children = [];
      // a shadow pass's depth material: compiled as if it were the object's own (for its program's object-dependent parts)
      const mat = job.material as Material & { map?: unknown; alphaMap?: unknown };
      const was = job.depth ? depthStateOf(mat) : null;
      if (job.shadow) (job.object as Object3D & { material?: Material | Material[] }).material = job.material;
      if (job.depth) {
        mat.map = job.depth.map;
        mat.alphaMap = job.depth.alphaMap;
        mat.alphaTest = job.depth.alphaTest;
      }
      try {
        gl.setRenderTarget(job.target);
        gl.compile(job.object, job.camera, job.scene);
        const p = (gl.properties.get(job.material) as { currentProgram?: ProgramLike }).currentProgram;
        if (p) {
          t.programs.set(job.variant, p);
          if (!used.has(p)) compiling.add(p);
        }
        stats.compiles++;
        started++;
      } catch {
        // compile failed (a disposed material, a lost context): leave it to three's own path
        t.programs.set(job.variant, { isReady: () => true });
      } finally {
        job.object.children = kids;
        if (job.shadow) (job.object as Object3D & { material?: Material | Material[] }).material = own;
        if (was) {
          mat.map = was.map;
          mat.alphaMap = was.alphaMap;
          mat.alphaTest = was.alphaTest;
        }
      }
    }
    gl.setRenderTarget(prev);
    // uploads: at least one a frame, more while the slice lasts
    let n = 0;
    for (const tex of uploads) {
      if (n > 0 && now() - start > slice) break;
      uploads.delete(tex);
      if (isUploaded(tex)) continue;
      try {
        gl.initTexture(tex);
        stats.uploads++;
      } catch {
        // leave it to three's own path
      }
      n++;
    }
    stats.pending = queue.size + uploads.size;
  };

  /**
   * Whether the material's textures are on the GPU. If not: an <img> is first decoded off the main thread, then every
   * texture is queued for an upload in a later flush.
   */
  const texturesReady = (material: Material, t: Track): boolean => {
    if (t.texReady) return true;
    let ready = true;
    for (const tex of texturesOf(material)) {
      if (isUploaded(tex)) {
          continue;
      }
      const img = tex.image as { width?: number; height?: number } | null;
      // render targets, depth and empty textures: nothing to upload ahead
      if ((tex as Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture || (tex as Texture & { isDepthTexture?: boolean }).isDepthTexture || !img || !img.width) continue;
      ready = false;
      const state = decodes.get(tex);
      if (state === "pending") continue;
      if (state === undefined && typeof HTMLImageElement !== "undefined" && img instanceof HTMLImageElement && img.complete && img.naturalWidth) {
        decodes.set(tex, "pending");
        // decode() runs off the main thread and keeps the decoded pixels with the <img>: its upload is then a copy
        img
          .decode()
          .catch(() => undefined)
          .then(() => {
            decodes.set(tex, "done");
            stats.decoded++;
          });
        continue;
      }
      decodes.set(tex, "done");
      uploads.add(tex);
    }
    t.texReady = ready;
    return ready;
  };

  own.renderBufferDirect = function (this: WebGLRenderer, camera, scene, geometry, material, object, group) {
    if (!material || !object) return original.call(this, camera, scene, geometry, material, object, group);
    // a material with its own clipping planes (a bench sitter): renderer.compile cannot make its variant (three sets the
    // clipping state per material only inside render), so it goes three's way
    if (material.clippingPlanes && material.clippingPlanes.length > 0) return original.call(this, camera, scene, geometry, material, object, group);
    // a full-screen pass (the post chain's, a PMREM's): three draws one bare mesh whose material is swapped for each
    // pass, so the compile after the frame made the last one's program again and the others were held until they were forced (the entry's screen waited seconds for the bloom, 2026-12-02)
    if (scene && (scene as Partial<Scene>).isScene !== true) return original.call(this, camera, scene, geometry, material, object, group);
    // a shadow pass (three passes no scene): gated the same way, its compile made against the scene three takes its lights from
    const shadow = scene === null;
    const lightsFrom = shadow ? (renders[renders.length - 1] ?? lastRender) : null;
    if (shadow && !lightsFrom) return original.call(this, camera, scene, geometry, material, object, group);
    const sceneFor = (scene ?? lightsFrom!.scene) as Scene;
    let t = tracks.get(material);
    if (!t) {
      // a material three already drew before the gate saw it (the warm-up compiled it): trusted as it is
      const props = gl.properties.get(material) as { currentProgram?: ProgramLike };
      t = { programs: new Map(), since: new Map(), version: material.version, texReady: null };
      tracks.set(material, t);
      if (props.currentProgram && programReady(props.currentProgram)) {
        if (LOG) (props.currentProgram as { tag?: string }).tag ??= "trusted";
        t.programs.set(keyOf(shadow, material, sceneFor, object, geometry), props.currentProgram);
      }
    }
    const variant = keyOf(shadow, material, sceneFor, object, geometry);
    if (t.version !== material.version) {
      // needsUpdate: three looks the program up again, usually finding the same one. Holding the object back would make it
      // blink, so it is drawn three's way, and the gate follows the program three picked.
      t.version = material.version;
      const r = original.call(this, camera, scene, geometry, material, object, group);
      const cur = (gl.properties.get(material) as { currentProgram?: ProgramLike }).currentProgram;
      if (cur) {
        t.programs.set(variant, cur);
        used.add(cur);
      }
      return r;
    }
    const p = t.programs.get(variant);
    const texOk = texturesReady(material, t);
    if (p && texOk) {
      let ready: boolean | null = programReady(p);
      // its first use waits (synchronously) for whatever the GPU process is still compiling: not while the gate's compiles run
      if (ready !== false && !used.has(p) && anyCompiling()) ready = false;
      // a geometry never drawn uploads its buffers now: a frame takes a few MB of them (the map's first view of the whole
      // village brings hundreds), the rest wait a frame; the first one of a frame always goes (whatever its size)
      if (ready !== false && !drawnGeometries.has(geometry)) {
        const bytes = geometryBytes(geometry);
        if (bytes > geometryBudget && geometryBudget < perFrameBytes) ready = false;
        else {
          geometryBudget -= bytes;
          drawnGeometries.add(geometry);
        }
      }
      if (ready !== false) {
        used.add(p);
        const t0 = LOG ? performance.now() : 0;
        const r = original.call(this, camera, scene, geometry, material, object, group);
        const cur = (gl.properties.get(material) as { currentProgram?: ProgramLike & { cacheKey?: string } }).currentProgram;
        // three switched program (the scene's lights changed, a define): follow it, so the next readiness check is about it
        if (cur && cur !== p) {
          t.programs.set(variant, cur);
          used.add(cur);
        }
        if (!LOG) return r;
        const ms = performance.now() - t0;
        if ((ms > 20 || (cur && cur !== p)) && stats.mismatches.length < 80) {
          const k = `${material.name}|${variant}|${ms > 20 ? "slow" : "other"}`;
          if (!seen.has(k)) {
            seen.add(k);
            stats.mismatches.push(`${k} ${ms.toFixed(0)}ms same:${cur === p} ${(p as { tag?: string }).tag ?? "compiled"} gate:${String((p as { cacheKey?: string }).cacheKey ?? "?").slice(0, 220)} | draw:${String(cur?.cacheKey ?? "").slice(0, 220)}`);
          }
        }
        return r;
      }
    }
    const at = now();
    const since = t.since.get(variant);
    if (since === undefined) t.since.set(variant, at);
    else if (at - since > (renderersBehindLoadingVeil.has(gl) ? VEILED_MAX_SKIP_MS : MAX_SKIP_MS)) {
      stats.forced++;
      t.programs.set(variant, { isReady: () => true });
      return original.call(this, camera, scene, geometry, material, object, group);
    }
    stats.held++;
    if (!p) {
      let id = ids.get(material);
      if (id === undefined) ids.set(material, (id = nextId++));
      const key = `${id}|${variant}`;
      if (!queue.has(key))
        queue.set(key, { material, object, camera: shadow ? lightsFrom!.camera : camera, scene: sceneFor, target: gl.getRenderTarget(), variant, shadow, depth: shadow ? depthStateOf(material) : null });
    }
    // once a frame (at most): the work for what was held back
    if (!flushQueued && (queue.size > 0 || uploads.size > 0)) {
      flushQueued = true;
      setTimeout(flush, 0);
    }
  } as RenderBufferDirect;

  /**
   * Put every texture of `root`'s materials on the GPU ahead, a few a frame (an <img> decoded off the main thread first):
   * what the view has not shown yet (the map's whole village, the night's lamps) then costs no upload when it comes.
   */
  const prefetch = (root: Object3D) => {
    const mats = new Set<Material>();
    root.traverse((o) => {
      const m = (o as Object3D & { material?: Material | Material[] }).material;
      if (Array.isArray(m)) for (const x of m) mats.add(x);
      else if (m) mats.add(m);
    });
    // the textures only: the material's program is left for its first draw (a throwaway track, not the gate's)
    for (const m of mats) texturesReady(m, { programs: new Map(), since: new Map(), version: m.version, texReady: null });
    if (!flushQueued && uploads.size > 0) {
      flushQueued = true;
      setTimeout(flush, 0);
    }
  };

  return {
    stats,
    prefetch,
    uninstall: () => {
      if (rafId) cancelAnimationFrame(rafId);
      restoreDeletes();
      own.renderBufferDirect = original;
      ownRender.render = originalRender;
      queue.clear();
      uploads.clear();
      ids = new WeakMap();
    },
  };
}
