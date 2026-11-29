import { BufferAttribute, InstancedBufferAttribute, Matrix4, Vector3, type InstancedMesh, type Material, type Mesh, type MeshBasicMaterial, type MeshStandardMaterial, type Object3D } from "three";

/**
 * Hanging lamps that get out of the follow camera's way (sweep 2026-11-28: the classroom's opal globes hang 1 m under its 3.7 m
 * ceiling — right at the follow camera's height — and from ordinary angles a globe filled the middle of the screen and hid the
 * player; at night its glow shell drew as one flat cream disc).
 *
 * Each pendant (ceiling rose, cord, gallery, globe and its night shell) keeps its place in the room's merged meshes: its vertices
 * carry the pendant's number (`aPend`, 1-based; 0 is the rest of the room), and the room's materials fade a pendant out with a
 * screen-door dither (opaque drawing: no sorting, no extra draw) while it stands in front of the camera — near the lens or over
 * the sight lines from the lens to the player's head, chest and feet — and back in once it is clear. No triangle and no draw is added.
 * The night shell is shaded like lit opal glass: full at its middle, softer toward its rim, so it reads round, not as a cut-out disc.
 */

/** A room's pendants in its own frame: x, z, the globe's centre height and radius (m). */
export interface RoomPendant {
  x: number;
  z: number;
  y: number;
  r: number;
}

/** The 대웅전's 연등 (temple_room_kit.py lanterns(): rows under the 6 m ceiling, buds at 3.55 m, the door-to-본존불 view kept open). */
function templeLanterns(): RoomPendant[] {
  const out: RoomPendant[] = [];
  [0.9, 1.75, 2.6, 3.45, 4.3].forEach((z, j) => {
    for (let i = 0; i < 10; i++) {
      const x = 1.6 + i * 0.9 + (j % 2 ? 0.45 : 0);
      if (x > 11.4 - 1.3 || (x > 4.6 && x < 6.8 && j < 4)) continue;
      out.push({ x, z, y: 3.5, r: 0.22 });
    }
  });
  return out;
}

/**
 * The rooms' hanging lamps: the classroom's eight opal pendants (school_room_kit.py: H 3.7; six over the desks, drop 1.0, r 0.17;
 * two in the corridor, drop 0.8, r 0.15), and the 대웅전's 연등 (sweep 2026-11-28: on a phone's arrival a lantern hung right in front
 * of the lens, its tassel running down into the avatar's head).
 */
export const ROOM_PENDANTS: Readonly<Record<string, readonly RoomPendant[]>> = {
  lot_school_class: [
    ...[4.0, 8.4, 12.8].flatMap((x) => [3.9, 6.0].map((z) => ({ x, z, y: 3.7 - 1.0, r: 0.17 }))),
    { x: 3.0, z: 1.2, y: 3.7 - 0.8, r: 0.15 },
    { x: 12.4, z: 1.2, y: 3.7 - 0.8, r: 0.15 },
  ],
  lot_temple_hall: templeLanterns(),
};

/**
 * Which of a room's meshes may hold its pendants: the materials of the parts (a mesh of any other material is never tagged — the
 * classroom's bunting and its paper chains cross the pendants' columns) and, for a kit's instanced copies, the instanced mesh's name.
 */
export const ROOM_PENDANT_PARTS: Readonly<Record<string, { materials: ReadonlySet<string>; instances?: RegExp }>> = {
  lot_school_class: { materials: new Set(["LM_school_fabric", "LM_school_iron", "LM_school_paint", "M_school_print", "lotroom_glow"]) },
  // (the 연등 are unlit paper since 2026-11-29: their glow cores are gone, LotRoom ROOM_LIGHTS_OFF; the buds fade as copies)
  lot_temple_hall: { materials: new Set(), instances: /deung/ },
};

/** How much of the room's lamps a room's pendants take (PendantFades.lamp; 1 when not listed): the 연등 are unlit paper. */
export const PENDANT_LAMP_SHARE: Readonly<Record<string, number>> = { lot_temple_hall: 0.15 };

/** The rooms whose night shells are opal globes and lamp glass (shaded round: the classroom's pendants, the café's globes and lamps; the 연등's glow cores stay as they are). */
export const OPAL_GLOW_UNITS: ReadonlySet<string> = new Set(["lot_school_class", "lot_cafe_room", "lot_cafe_upstairs"]);

/** The most pendants a room may carry (the shader's uniform array). */
export const PENDANT_MAX = 48;
/** A pendant fades out when the lens is this near its globe (m)… */
export const PENDANT_NEAR = 1.6;
/**
 * …or when it hangs between the lens and the player within this angle (rad, beyond the globe's own angular radius) of a sight line to
 * the player's head, chest or feet: a globe a few degrees beside the player still filled the middle of the frame (sweep 2026-11-28).
 */
export const PENDANT_CORRIDOR = 0.2;
/** How fast a pendant fades (per second, 0..1). */
export const PENDANT_FADE_RATE = 5;
/** The tagged parts: within this (m) of the pendant's axis, from the globe's underside up to the ceiling. */
const PENDANT_AXIS_R = 0.075;

/**
 * Tag the pendants' triangles in a room mesh (room frame = the mesh's world position minus `origin`): a vertex gets pendant k + 1
 * when every triangle it is in lies within the pendant's column (within its globe radius + 2 cm of the axis at the globe, within
 * PENDANT_AXIS_R above it: the cord, the gallery, the rose). Returns how many triangles were tagged (0: the mesh is left as it was).
 */
export function tagPendants(mesh: Mesh, pendants: readonly RoomPendant[], origin: { x: number; z: number }, ceiling: number): number {
  const g = mesh.geometry;
  const pos = g.getAttribute("position");
  if (!pos) return 0;
  if ((mesh as InstancedMesh).isInstancedMesh) return tagInstances(mesh as InstancedMesh, pendants, origin);
  const idx = g.getIndex();
  mesh.updateWorldMatrix(true, false);
  const e = mesh.matrixWorld.elements;
  const which = new Int16Array(pos.count).fill(-1);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const x = e[0]! * px + e[4]! * py + e[8]! * pz + e[12]! - origin.x;
    const y = e[1]! * px + e[5]! * py + e[9]! * pz + e[13]!;
    const z = e[2]! * px + e[6]! * py + e[10]! * pz + e[14]! - origin.z;
    for (let k = 0; k < pendants.length; k++) {
      const p = pendants[k]!;
      if (y < p.y - p.r - 0.03 || y > ceiling + 0.02) continue;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d <= (y < p.y + p.r + 0.08 ? p.r + 0.02 : PENDANT_AXIS_R)) {
        which[i] = k;
        break;
      }
    }
  }
  // a vertex is the pendant's only if every triangle it is in is (a bunting string through the column stays put)
  const ok = new Uint8Array(pos.count).fill(1);
  const n = idx ? idx.count : pos.count;
  let tagged = 0;
  for (let t = 0; t + 2 < n; t += 3) {
    const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
    const k = which[a]!;
    if (k >= 0 && which[b] === k && which[c] === k) tagged++;
    else for (const v of [a, b, c]) ok[v] = 0;
  }
  if (!tagged) return 0;
  const tag = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) if (which[i]! >= 0 && ok[i]) tag[i] = which[i]! + 1;
  g.setAttribute("aPend", new BufferAttribute(tag, 1));
  return tagged;
}

const _m = new Matrix4();
const _v = new Vector3();

/** An instanced lamp (the 연등 kit's copies): each copy whose origin hangs at a pendant is that pendant (per-instance `aPend`). */
function tagInstances(mesh: InstancedMesh, pendants: readonly RoomPendant[], origin: { x: number; z: number }): number {
  mesh.updateWorldMatrix(true, false);
  const tag = new Float32Array(mesh.count);
  let tagged = 0;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, _m);
    _v.setFromMatrixPosition(_m.premultiply(mesh.matrixWorld));
    const x = _v.x - origin.x, z = _v.z - origin.z;
    for (let k = 0; k < pendants.length; k++) {
      const p = pendants[k]!;
      if (Math.hypot(x - p.x, z - p.z) < 0.12 && Math.abs(_v.y - p.y) < 0.4) {
        tag[i] = k + 1;
        tagged++;
        break;
      }
    }
  }
  if (!tagged) return 0;
  mesh.geometry.setAttribute("aPend", new InstancedBufferAttribute(tag, 1));
  return tagged;
}

/** The pendants' fades (uniform, shared by the room's patched materials): 1 drawn, 0 gone. */
export interface PendantFades {
  value: number[];
  /**
   * How much of the room's lamps (LotRoom's lamp term) a pendant's own surface takes (1 = all). The 대웅전's 연등 are unlit paper
   * (owner 2026-11-29): the door-side lamp, a metre or two under the front rows, burned their paper white and the post chain's bloom
   * haloed them like lit lanterns, while a bud seen from its far side read dark — lit and unlit at once. They take a little of the lamps,
   * so every bud reads as the same paper under the hall's light from every side.
   */
  lamp: { value: number };
}

export function pendantFades(): PendantFades {
  return { value: new Array<number>(PENDANT_MAX).fill(1), lamp: { value: 1 } };
}

const PEND_VERT_PARS = /* glsl */ `
attribute float aPend;
uniform float uPendFade[ ${PENDANT_MAX} ];
varying float vPendFade;
varying float vPendTag;
void main() {`;
const PEND_VERT = /* glsl */ `#include <project_vertex>
{
  int pk = int( aPend + 0.5 ) - 1;
  vPendFade = pk >= 0 ? uPendFade[ clamp( pk, 0, ${PENDANT_MAX - 1} ) ] : 1.0;
  vPendTag = pk >= 0 ? 1.0 : 0.0;
}`;
const PEND_FRAG_PARS = /* glsl */ `
#define PEND_TAGGED 1
uniform float uPendLamp;
varying float vPendFade;
varying float vPendTag;
void main() {
  if ( vPendFade < 0.999 ) {
    // a screen-door fade (interleaved gradient noise): opaque drawing, no sorting
    float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    if ( vPendFade <= ign * 0.98 + 0.01 ) discard;
  }`;

/** A room material whose meshes may carry pendants: fades them (once per material; its own program key). */
export function patchPendantFade(m: Material, fades: PendantFades): void {
  if (m.userData.pendantFade) return;
  m.userData.pendantFade = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, r) => {
    prev?.call(m, shader, r);
    shader.uniforms.uPendFade = fades;
    shader.uniforms.uPendLamp = fades.lamp;
    shader.vertexShader = shader.vertexShader.replace("void main() {", PEND_VERT_PARS).replace("#include <project_vertex>", PEND_VERT);
    shader.fragmentShader = shader.fragmentShader.replace("void main() {", PEND_FRAG_PARS);
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|pendfade2`;
  m.needsUpdate = true;
}

/**
 * The night shell of an opal globe (the room's `lotnight__…_pendants`): the room's glow material (unlit, its opacity the village's
 * lamps) shaded by the angle to the eye — full at the globe's middle, ~60 % at its rim — so the lit globe reads round.
 */
export function patchOpalGlow(m: MeshBasicMaterial): void {
  if (m.userData.opalGlow) return;
  m.userData.opalGlow = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, r) => {
    prev?.call(m, shader, r);
    shader.vertexShader = shader.vertexShader
      .replace("void main() {", "varying vec3 vOpalN;\nvarying vec3 vOpalV;\nvoid main() {")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvOpalN = normalize( normalMatrix * normal );\nvOpalV = -mvPosition.xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "varying vec3 vOpalN;\nvarying vec3 vOpalV;\nvoid main() {")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  float ndv = abs( dot( normalize( vOpalN ), normalize( vOpalV ) ) );
  diffuseColor.rgb *= mix( 0.42, 1.0, pow( ndv, 0.8 ) ) + 0.08 * pow( ndv, 8.0 );
}`,
      );
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|opal`;
  m.needsUpdate = true;
}

const _p = new Vector3();
const _t = new Vector3();
const _d = new Vector3();

/**
 * The pendants' fades for this frame: a pendant goes (toward 0) while it is within PENDANT_NEAR of the lens, or nearer the lens than
 * the player and within PENDANT_CORRIDOR (plus its own angular radius) of a sight line from the lens to the player's head, chest or
 * feet; it comes back (toward 1) once clear. `centres`: the globes in the game's frame.
 */
export function drivePendantFades(fades: PendantFades, centres: readonly { x: number; y: number; z: number; r: number }[], cam: Vector3, px: number, pz: number, head: number, dt: number): void {
  const step = Math.min(1, dt * PENDANT_FADE_RATE);
  for (let k = 0; k < centres.length && k < PENDANT_MAX; k++) {
    const c = centres[k]!;
    _p.set(c.x, c.y, c.z).sub(cam);
    const dg = _p.length();
    let hide = dg < PENDANT_NEAR;
    if (!hide) {
      _p.divideScalar(dg);
      const own = Math.asin(Math.min(1, c.r / dg));
      for (const h of [head, head * 0.6, 0.25]) {
        _t.set(px, h, pz).sub(cam);
        const dt2 = _t.length();
        if (dg > dt2 + 0.2) continue; // (behind the player)
        _d.copy(_t).divideScalar(Math.max(dt2, 1e-6));
        if (Math.acos(Math.max(-1, Math.min(1, _p.dot(_d)))) < own + PENDANT_CORRIDOR) {
          hide = true;
          break;
        }
      }
    }
    const want = hide ? 0 : 1;
    const f = fades.value[k]!;
    fades.value[k] = f + (want - f) * step;
    if (Math.abs(fades.value[k]! - want) < 0.01) fades.value[k] = want;
  }
}

/** Every material of a mesh. */
export function materialsOfMesh(m: Mesh): Material[] {
  return Array.isArray(m.material) ? m.material : [m.material];
}

/** Whether a material is one the room draws lit (its surfaces) or unlit (the glow): both can be patched. */
export function isPatchable(m: Material): m is MeshStandardMaterial | MeshBasicMaterial {
  return (m as MeshStandardMaterial).isMeshStandardMaterial === true || (m as MeshBasicMaterial).isMeshBasicMaterial === true;
}

/** Walk a room's meshes (those `parts` allows) and tag every pendant; returns the tagged meshes. */
export function tagRoomPendants(
  root: Object3D,
  pendants: readonly RoomPendant[],
  origin: { x: number; z: number },
  ceiling: number,
  parts: { materials: ReadonlySet<string>; instances?: RegExp },
): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    if ((m as InstancedMesh).isInstancedMesh) {
      if (!parts.instances || !(parts.instances.test(m.name) || parts.instances.test(m.parent?.name ?? ""))) return;
    } else if (!materialsOfMesh(m).every((x) => parts.materials.has(x.name))) return;
    if (tagPendants(m, pendants, origin, ceiling) > 0) out.push(m);
  });
  return out;
}
