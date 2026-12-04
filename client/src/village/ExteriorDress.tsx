import { useEffect } from "react";
import { loadTracker } from "../game/loadTracker";
import { useThree } from "@react-three/fiber";
import {
  CanvasTexture,
  Color,
  DoubleSide,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  type BufferGeometry,
  type Material,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from "three";
import { createPbrMaterial, pbrSetInfo, pbrTierFor, type PbrSet } from "./pbr/pbrLibrary";
import { holdDressSets, type DressSets } from "./dressSets";
import { patchHouseLight } from "./houses/housesPrep";
import { patchNightWood, setNightWood } from "./timber/nightWood";
import { litUniform, type VillageTier } from "./villageModelPrep";
import { SURFACES, facesKey, findSplits, geometryWithout, memorialTrimBoxes, mergeTaken, selectFaces, takeFaces, trimGeometry, type FaceSplit, type SurfaceSpec } from "./exteriorFaces";
import { terraceParasol } from "./cafe/terraceParasol";
import { terraceTableTop } from "./cafe/terraceTableTop";

/** White veined marble (canvas, 512, tiling): a warm white body with soft cloud and a few long grey veins, no joints. */
export function marbleTexture(): CanvasTexture {
  const N = 512;
  const c = document.createElement("canvas");
  c.width = N;
  c.height = N;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#f3f1ec";
  ctx.fillRect(0, 0, N, N);
  let seed = 977;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const wrapDraw = (f: (ox: number, oy: number) => void) => {
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) f(ox, oy);
  };
  for (let i = 0; i < 26; i++) {
    const x = rnd() * N;
    const y = rnd() * N;
    const r = 40 + rnd() * 90;
    wrapDraw((ox, oy) => {
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      g.addColorStop(0, `rgba(205,208,214,${0.12 + rnd() * 0.1})`);
      g.addColorStop(1, "rgba(205,208,214,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    });
  }
  for (let v = 0; v < 9; v++) {
    const pts: Array<[number, number]> = [];
    let x = rnd() * N;
    let y = rnd() * N;
    let a = rnd() * Math.PI * 2;
    for (let k = 0; k < 14; k++) {
      pts.push([x, y]);
      a += (rnd() - 0.5) * 1.1;
      x += Math.cos(a) * 34;
      y += Math.sin(a) * 34;
    }
    const w = 0.7 + rnd() * 1.6;
    const shade = 120 + Math.floor(rnd() * 50);
    wrapDraw((ox, oy) => {
      ctx.strokeStyle = `rgba(${shade},${shade + 4},${shade + 12},0.5)`;
      ctx.lineWidth = w;
      ctx.beginPath();
      pts.forEach(([px, py], k) => (k ? ctx.lineTo(px + ox, py + oy) : ctx.moveTo(px + ox, py + oy)));
      ctx.stroke();
      ctx.strokeStyle = `rgba(${shade},${shade + 4},${shade + 12},0.16)`;
      ctx.lineWidth = w * 4;
      ctx.stroke();
    });
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** Coral and cream gores with a stitched hem. The hardware samples the charcoal swatch at the wrapping edge. */
export function parasolTexture(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#bf5c4b";
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = "#ebe0cd";
  ctx.fillRect(64, 0, 64, 64);
  // the weave: faint threads both ways
  ctx.globalAlpha = 0.1;
  for (let i = 0; i < 128; i += 2) {
    ctx.fillStyle = i % 4 === 0 ? "#000" : "#fff";
    ctx.fillRect(i, 0, 1, 64);
  }
  for (let j = 0; j < 64; j += 2) {
    ctx.fillStyle = j % 4 === 0 ? "#000" : "#fff";
    ctx.fillRect(0, j, 128, 1);
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgba(90,60,45,0.26)";
  ctx.fillRect(0, 54, 128, 1);
  ctx.fillStyle = "#5c5851";
  ctx.fillRect(0, 0, 128, 2);
  ctx.fillRect(0, 59, 128, 5);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** A lit library surface (the houses' light: live sun shadows, the night's lamps) for a rule's surface spec. */
function litSurface(spec: SurfaceSpec, set: PbrSet): MeshStandardMaterial {
  const m = createPbrMaterial(set, {
    normalStrength: spec.normalStrength,
    params: {
      color: new Color().setRGB(spec.tint[0], spec.tint[1], spec.tint[2]),
      roughness: spec.roughness,
      metalness: spec.metalness,
      ...(spec.doubleSided ? { side: DoubleSide } : {}),
      ...(spec.vertexColors ? { vertexColors: true } : {}),
    },
  });
  patchHouseLight(m, `dress-${set.id}`);
  const sun = spec.sun ?? 1;
  if (sun !== 1) {
    // under a roof (SurfaceSpec.sun): the key light scaled
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (shader, r) => {
      prev.call(m, shader, r);
      shader.fragmentShader = shader.fragmentShader.replace("directLight.color *= houseSunLit;", `directLight.color *= houseSunLit * ${sun.toFixed(3)};`);
    };
    const key = m.customProgramCacheKey.bind(m);
    m.customProgramCacheKey = () => `${key()}|dress-sun-${sun}`;
    m.needsUpdate = true;
  }
  const glow = spec.nightGlow;
  if (glow) {
    // the facade's own night spill (see SurfaceSpec.nightGlow): emissive radiance times how lit the village is
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (shader, r) => {
      prev.call(m, shader, r);
      shader.uniforms.uDressLit = litUniform;
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform float uDressLit;\nvoid main() {")
        // (rebuilt timber: times its vertex colour too, so a deck's gaps and end grain stay dark under the glow)
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>\ntotalEmissiveRadiance += texture2D( map, vMapUv ).rgb * vec3( ${glow.map((v) => v.toFixed(4)).join(", ")} ) * 2.0 * uDressLit${spec.vertexColors ? " * vColor.rgb" : ""};`,
        );
    };
    const key = m.customProgramCacheKey.bind(m);
    m.customProgramCacheKey = () => `${key()}|dress-glow-${glow.join(",")}${spec.vertexColors ? "-vc" : ""}`;
    m.needsUpdate = true;
  }
  if (spec.nightWood) patchNightWood(m);
  return m;
}

/**
 * The crescent on the plaza fountain in polished marble: a lit physical material with the village's CC0 marble sampled in three planes
 * (it is a smooth curved solid: a single projection would streak), a clear-coat, and a faint warm glow once the lamps are lit.
 */
export function marbleMaterial(map: Texture): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({ map, color: new Color(1.0, 0.99, 0.97), roughness: 0.22, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.12 });
  patchHouseLight(m, "marble");
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, r) => {
    prev.call(m, shader, r);
    shader.uniforms.uMarbleLit = litUniform;
    shader.vertexShader = shader.vertexShader.replace("void main() {", "varying vec3 vTpPos;\nvarying vec3 vTpNrm;\nvoid main() {").replace("#include <begin_vertex>", "#include <begin_vertex>\nvTpPos = position;\nvTpNrm = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "varying vec3 vTpPos;\nvarying vec3 vTpNrm;\nuniform float uMarbleLit;\nvoid main() {")
      .replace(
        "#include <map_fragment>",
        `vec3 tpw = pow( abs( normalize( vTpNrm ) ), vec3( 4.0 ) );
tpw /= ( tpw.x + tpw.y + tpw.z );
vec4 tpTex = texture2D( map, vTpPos.zy * 0.22 ) * tpw.x + texture2D( map, vTpPos.xz * 0.22 ) * tpw.y + texture2D( map, vTpPos.xy * 0.22 ) * tpw.z;
diffuseColor *= tpTex;`,
      )
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3( 1.0, 0.9, 0.74 ) * 0.22 * uMarbleLit;");
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|marble-tp`;
  m.needsUpdate = true;
  return m;
}

/** A break for the browser (the entry's loader and the frames go on between the dress's rule groups; as LakeScene.tsx does). */
export const nextTask = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** How `applyDress` spreads its work (all optional: by default it runs in one go). */
export interface DressSteps {
  /** Awaited after each rebuild group (timber/) and after the plain surfaces. */
  pause?: () => Promise<void>;
  /** Asked after each pause: true drops what was built (nothing went in yet). */
  cancelled?: () => boolean;
  /** Each step's main-thread time (ms), for the DEV hook. */
  times?: Array<[string, number]>;
}

export interface AppliedDress {
  undo: () => void;
  added: Mesh[];
}

interface Made {
  geometry: BufferGeometry;
  mat: Material;
  name: string;
  shade: boolean;
  receive: boolean;
}

/**
 * Apply the splits to the village clone; returns what undoes it, or "cancelled" (`steps.cancelled` said so: nothing left behind). The
 * rebuilds run one rule group per step (code review 12-04: all in one task took 100-150 ms on a PC, ~55 ms of it the pavilion's ceiling,
 * and again on every graphics switch), then everything goes in at once: no frame shows new meshes over faces still there. The village's
 * own patches (the café's showcase, the creek, the lots) swap a cell's geometry during the entry too, some of them twice: in the last
 * step such a mesh's faces are picked again on its geometry now, and only a rule whose faces themselves changed is made again.
 */
export async function applyDress(root: Object3D, splits: FaceSplit[], sets: ReadonlyMap<string, PbrSet>, parasolMap: Texture | null, steps: DressSteps = {}): Promise<AppliedDress | "cancelled"> {
  const materials = new Map<string, Material>();
  /** Each split's faces as they are now (another patch's swap: picked again before the dress goes in). */
  const cur = new Map(splits.map((s) => [s, { geometry: s.original, taken: s.taken }] as const));
  /** What a rebuild rule (by id) or a plain split made; null: nothing to add, its faces only go. Missing: it failed, its faces stay. */
  const madeRule = new Map<string, Made | null>();
  const madePlain = new Map<FaceSplit, Made>();
  const drop = (): void => {
    for (const m of [...madeRule.values(), ...madePlain.values()]) m?.geometry.dispose();
    for (const m of materials.values()) m.dispose();
  };
  let t0 = performance.now();
  /** End a step: false when the dress is to stop. */
  const step = async (label: string): Promise<boolean> => {
    steps.times?.push([label, Math.round((performance.now() - t0) * 10) / 10]);
    if (steps.pause) await steps.pause();
    t0 = performance.now();
    return !steps.cancelled?.();
  };
  const material = (key: string, twoSided = false): Material | null => {
    const id = twoSided ? `${key}|2s` : key;
    const hit = materials.get(id);
    if (hit) return hit;
    const spec = SURFACES[key];
    if (!spec) return null;
    let m: Material | null = null;
    if (spec.pbr) {
      const set = sets.get(spec.pbr);
      if (set) m = litSurface(twoSided ? { ...spec, doubleSided: true } : spec, set);
    } else if (key === "parasol" && parasolMap) {
      const c = new MeshStandardMaterial({ map: parasolMap, color: new Color().setRGB(spec.tint[0], spec.tint[1], spec.tint[2]), roughness: spec.roughness, metalness: 0, side: DoubleSide });
      patchHouseLight(c, "dress-parasol");
      m = c;
    }
    if (m) materials.set(id, m);
    return m;
  };
  // the rebuilt ones (timber/): one mesh per rule over all its cells' faces; a rule backed by another after it (FaceRule.backedBy)
  const rebuilt = new Map<string, FaceSplit[]>();
  for (const s of splits) if (s.rule.rebuild) rebuilt.set(s.rule.id, [...(rebuilt.get(s.rule.id) ?? []), s]);
  const groups = [...rebuilt.values()].sort((a, b) => Number(!!a[0]!.rule.backedBy) - Number(!!b[0]!.rule.backedBy));
  const builtMesh = (id: string): boolean => !!madeRule.get(id);
  const buildGroup = (group: FaceSplit[]): void => {
    const rule = group[0]!.rule;
    madeRule.get(rule.id)?.geometry.dispose();
    madeRule.delete(rule.id);
    const mat = material(rule.surface, !!rule.backedBy && !builtMesh(rule.backedBy));
    const faces = group.filter((s) => cur.get(s)!.taken.length);
    if (!mat || !faces.length) return;
    const spec = SURFACES[rule.surface]!;
    const tile = spec.pbr ? pbrSetInfo(spec.pbr).tileMeters : 1;
    let geometry: BufferGeometry | null = null;
    try {
      // (from the geometry the faces were picked on: another patch may have swapped the mesh's since)
      geometry = rule.rebuild!(mergeTaken(faces.map((s) => takeFaces(s.mesh, cur.get(s)!.taken, spec.uv, tile, true, cur.get(s)!.geometry).geometry)), { tile });
    } catch (e) {
      // a rebuild that fails leaves its faces where they are
      console.error(`[exterior dress] ${rule.id}`, e);
      return;
    }
    if (geometry && geometry.getAttribute("position")?.count) madeRule.set(rule.id, { geometry, mat, name: `dress__${rule.id}`, shade: false, receive: false });
    else {
      geometry?.dispose();
      madeRule.set(rule.id, null);
    }
  };
  const buildPlain = (s: FaceSplit): void => {
    madePlain.get(s)?.geometry.dispose();
    madePlain.delete(s);
    const mat = material(s.rule.surface);
    const { taken, geometry: from } = cur.get(s)!;
    if (!mat || !taken.length) return;
    const spec = SURFACES[s.rule.surface]!;
    const tile = spec.pbr ? pbrSetInfo(spec.pbr).tileMeters : 1;
    const faces = takeFaces(s.mesh, taken, spec.uv, tile, false, from);
    const parasol = s.rule.surface === "parasol";
    const top = s.rule.surface === "terraceTop";
    const geometry = parasol ? terraceParasol(faces.geometry) : top ? terraceTableTop(faces.geometry, tile) : faces.geometry;
    if (parasol || top) faces.geometry.dispose();
    madePlain.set(s, { geometry, mat, name: `dress__${s.rule.id}`, shade: parasol, receive: parasol || top });
  };
  for (const group of groups) {
    buildGroup(group);
    if (!(await step(group[0]!.rule.id))) {
      drop();
      return "cancelled";
    }
  }
  for (const s of splits) if (!s.rule.rebuild) buildPlain(s);
  if (!(await step("surfaces"))) {
    drop();
    return "cancelled";
  }
  // a mesh another patch swapped while the steps ran: its faces picked again on its geometry now; the same faces under a new index keep
  // what was made, a rule whose faces changed (moved, gone, more) is made again (and a roof with it when its ceiling is)
  const redo = new Set<string>();
  const redoPlain = new Set<FaceSplit>();
  let picked = 0;
  for (const s of splits) {
    const c = cur.get(s)!;
    if (s.mesh.geometry === c.geometry) continue;
    picked++;
    const taken = selectFaces(s.mesh, s.rule);
    const same = facesKey(c.geometry, c.taken) === facesKey(s.mesh.geometry, taken);
    cur.set(s, { geometry: s.mesh.geometry, taken });
    if (same) continue;
    if (s.rule.rebuild) redo.add(s.rule.id);
    else redoPlain.add(s);
  }
  for (const group of groups) {
    const rule = group[0]!.rule;
    if (redo.has(rule.id) || (rule.backedBy && redo.has(rule.backedBy))) buildGroup(group);
  }
  for (const s of redoPlain) buildPlain(s);
  // all in, in one go
  const added: Mesh[] = [];
  const geometries: BufferGeometry[] = [];
  const swapped: Array<{ mesh: Mesh; from: BufferGeometry; to: BufferGeometry }> = [];
  for (const m of [...madeRule.values(), ...madePlain.values()]) {
    if (!m) continue;
    const mesh = new Mesh(m.geometry, m.mat);
    mesh.castShadow = m.shade;
    mesh.receiveShadow = m.receive;
    mesh.name = m.name;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.userData.cvDress = true;
    root.add(mesh);
    added.push(mesh);
    geometries.push(m.geometry);
  }
  // every mesh loses the union of its made rules' faces once (a kept rule only read them)
  const own = new Map<Mesh, Set<number>>();
  for (const s of splits) {
    const made = s.rule.rebuild ? madeRule.has(s.rule.id) : madePlain.has(s);
    if (!made || s.rule.keep) continue;
    const set = own.get(s.mesh) ?? new Set<number>();
    for (const t of cur.get(s)!.taken) set.add(t);
    own.set(s.mesh, set);
  }
  for (const [mesh, taken] of own) {
    if (!taken.size) continue;
    const from = mesh.geometry;
    const to = geometryWithout(from, taken);
    mesh.geometry = to;
    swapped.push({ mesh, from, to });
    geometries.push(to);
  }
  const again = [...redo, ...[...redoPlain].map((s) => s.rule.id)];
  steps.times?.push([`in${picked ? ` (${picked} swapped: picked again${again.length ? `, made again: ${again.join(", ")}` : ""})` : ""}`, Math.round((performance.now() - t0) * 10) / 10]);
  return {
    added,
    undo() {
      for (const { mesh, from, to } of swapped) if (mesh.geometry === to) mesh.geometry = from;
      for (const m of added) root.remove(m);
      for (const g of geometries) g.dispose();
      for (const m of materials.values()) m.dispose();
    },
  };
}

/** The memorial's stone order (exteriorFaces.ts memorialTrimBoxes): the surfaces it is made of. */
const TRIM_SURFACES = ["trimGranite", "trimAshlar", "trimPanel"] as const;

/** Add the memorial's plinth, pilasters and cornice to the village clone (one mesh per surface); returns what takes them away. */
export function addMemorialTrim(root: Object3D, sets: ReadonlyMap<string, PbrSet>): () => void {
  const boxes = memorialTrimBoxes();
  const made: Mesh[] = [];
  for (const [key, list] of [["trimGranite", boxes.granite], ["trimAshlar", boxes.ashlar], ["trimPanel", boxes.panel]] as const) {
    const spec = SURFACES[key]!;
    const set = spec.pbr ? sets.get(spec.pbr) : undefined;
    if (!set || !spec.pbr) continue;
    const m = new Mesh(trimGeometry(list, pbrSetInfo(spec.pbr).tileMeters), litSurface(spec, set));
    m.name = `dress__memorial-${key}`;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    m.userData.cvDress = true;
    root.add(m);
    made.push(m);
  }
  return () => {
    for (const m of made) {
      root.remove(m);
      m.geometry.dispose();
      (m.material as Material).dispose();
    }
  };
}

/** Swap the fountain crescent's material for polished marble (the original goes back on undo). */
/** Off: the veined marble on the plaza crescent read as cracks (owner 2026-11-19). */
const MARBLE_MOON = false;

export function applyMarbleMoon(root: Object3D, map: Texture): () => void {
  let mesh: Mesh | null = null;
  root.traverse((o) => {
    if (o.name === "fountain_moon" && (o as Mesh).isMesh) mesh = o as Mesh;
  });
  const target = mesh as Mesh | null;
  if (!target) return () => undefined;
  const original = target.material;
  const m = marbleMaterial(map);
  target.material = m;
  return () => {
    if (target.material === m) target.material = original;
    m.dispose();
  };
}

/**
 * The village's exterior dress (see exteriorFaces.ts): the audit's flat-colour parts get real surfaces. Loads the library sets and the
 * marble when the village clone is up, applies once, and gives the faces back when the clone goes.
 */
export function ExteriorDress({ root, tier }: { root: Object3D; tier: VillageTier }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    // DEV before/after sheets: `?dress=off`
    if (import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).get("dress") === "off") return;
    let cancelled = false;
    let undo: (() => void) | null = null;
    let held: DressSets | null = null;
    const textures: Texture[] = [];
    // the entry's reveal waits for the dress to be on (EntryReveal: its warm-up then compiles the dress's programs and uploads its maps).
    // Its files were in before the reveal, but put on after the warm-up (its maps still transcoding) they were made the first time the
    // pavilion, the bridge or the terrace came into view: their draws held back for a second there, the frames stuttering.
    const release = loadTracker.hold("exterior-dress");
    void (async () => {
      try {
        const times: Array<[string, number]> = [];
        let t = performance.now();
        const splits = findSplits(root);
        times.push(["findSplits", Math.round((performance.now() - t) * 10) / 10]);
        const ids = [...new Set([...splits.map((s) => SURFACES[s.rule.surface]?.pbr), ...TRIM_SURFACES.map((k) => SURFACES[k]?.pbr)].filter((x): x is string => !!x))];
        // held while the dress is on (dressSets.ts): a lot's bank letting go of a set it shares never frees it under the dress, and a
        // graphics switch lets the old tier's maps go
        held = holdDressSets(ids, pbrTierFor(tier), gl as WebGLRenderer);
        const sets: ReadonlyMap<string, PbrSet> = await held.loaded;
        const marble: Texture | null = !MARBLE_MOON || typeof document === "undefined" ? null : marbleTexture();
        if (cancelled) {
          marble?.dispose();
          return;
        }
        let parasol: Texture | null = null;
        if (splits.some((s) => s.rule.surface === "parasol")) {
          parasol = parasolTexture();
          textures.push(parasol);
        }
        // the faces are found again now: another patch (the old houses cut, the street) may have swapped a mesh geometry while the sets
        // loaded (and again while the dress is built in steps: applyDress picks them again before it goes in)
        t = performance.now();
        const found = findSplits(root);
        times.push(["findSplits", Math.round((performance.now() - t) * 10) / 10]);
        await nextTask();
        const r = cancelled ? "cancelled" : await applyDress(root, found, sets, parasol, { pause: nextTask, cancelled: () => cancelled, times });
        if (r === "cancelled") {
          marble?.dispose();
          return;
        }
        const applied = r;
        const unTrim = splits.some((s) => s.rule.id === "memorial-render") ? addMemorialTrim(root, sets) : null;
        let unMoon: (() => void) | null = null;
        // the plaza crescent keeps its own smooth white (owner 2026-11-19: "하얀 초승달이 왜 이모양이 됐어?" — the marble's dark veins read as cracks)
        if (marble && MARBLE_MOON) {
          textures.push(marble);
          unMoon = applyMarbleMoon(root, marble);
        }
        undo = () => {
          unMoon?.();
          unTrim?.();
          applied.undo();
        };
        if (import.meta.env.DEV) window.__cvDress = () => ({ meshes: applied.added.map((m) => m.name), triangles: applied.added.reduce((n, m) => n + m.geometry.getAttribute("position").count / 3, 0), steps: times });
        if (import.meta.env.DEV) window.__cvNightWood = setNightWood;
      } catch (e) {
        // an optional dressing: the village stands without it
        console.error("[exterior dress]", e);
      } finally {
        release();
      }
    })();
    return () => {
      cancelled = true;
      release();
      undo?.();
      held?.letGo();
      for (const t of textures) t.dispose();
      if (import.meta.env.DEV) delete window.__cvDress;
      if (import.meta.env.DEV) delete window.__cvNightWood;
    };
  }, [root, tier, gl]);
  return null;
}

declare global {
  interface Window {
    /** DEV only: the exterior dress's new meshes, their triangle count and its steps' main-thread times (ms). */
    __cvDress?: () => { meshes: string[]; triangles: number; steps: Array<[string, number]> };
    /** DEV only: try the rebuilt timber's night look (NIGHT_WOOD) live. */
    __cvNightWood?: (o: { tint?: readonly [number, number, number]; desat?: number; sheen?: number }) => void;
  }
}
