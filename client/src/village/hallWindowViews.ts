import {
  DoubleSide,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
  Vector4,
  type Texture,
} from "three";
import { VILLAGE_LAYOUT } from "@caysonverse/shared/village/villageLayout";
import { versionedUrl } from "./modelUrl";

/**
 * What the memorial hall's windows show (owner 2026-11-29: "추모관 창문밖 화면이 왜 이모양이야. 실제 밖의 화면이 아니잖아").
 *
 * The hall's interior is a separate room far from the village (x ≈ 300), so its windows cannot see the village itself. Until now the
 * west window showed a stock-looking park painted for it (render_garden.py: rows of young trees, light rays) and the glass door a
 * plain bright card. Now each opening shows the REAL village as seen through it from the hall's real building (village centre
 * (0, −60), door to the south — the room's own orientation): a panorama captured from the running game itself
 * (e2e/hall-window-pano.mjs: a cube camera at the place in the building matching a spot in the room — 4 m in from the opening, 2.4 m
 * up, about where the follow camera stands when the player looks out — with everything inside the building's wall clipped away; the
 * game's own light, trees, houses and lamps, day and night), stored as an equirectangular image of the outward half (`lon`, `lat`).
 *
 * In the hall a card stands just outside each opening (beyond the wall's thickness, so only the opening shows it). Its shader
 * follows the eye's ray through the opening to a simple stand-in of the outside — the ground plane and a vertical cylinder of
 * `radius` m round the capture point — and looks up the panorama in the direction from the capture point to that hit. From the
 * capture spot the view is exact; from elsewhere in the room the lawn slides under the frame as the camera moves (parallax), the
 * far houses and hills hardly move, and the view keeps its true size and direction. (A per-pixel distance map was tried and
 * dropped, 2026-11-29: what the capture never saw behind the near trees smeared into streaks from the room's other spots.)
 *
 * The panorama holds what the village showed on screen (the village's tone curve and exposure applied). The hall draws through its
 * own tone curve (three's Neutral) at its own exposure, so the shader undoes that curve exactly (`neutralInverse`): the window shows
 * the village as it looks outdoors, on the PC's post chain and on the phone's direct path alike.
 */

export type HallViewId = "west" | "door";

export interface HallViewSpec {
  id: HallViewId;
  /**
   * The capture point in the hall interior's frame: inside the room, about where the follow camera stands when the player looks out
   * of that opening (4 m in, 2.4 m up), so from the usual views the panorama is exact and only eyes far from it lean on the distance
   * map's parallax.
   */
  interior: { x: number; y: number; z: number };
  /** The same point in the village: the room laid on the hall's real building, this opening's wall on the building's (both doors face south). */
  village: { x: number; y: number; z: number };
  /** Outward horizontal normal of the opening's wall (the panorama's centre direction). */
  forward: { x: number; z: number };
  /** The panorama's longitude range (radians, + toward the right when looking out) and latitude range. */
  lon: [number, number];
  lat: [number, number];
  /**
   * The capture keeps only what lies outside the building's wall: points p with forward·p ≥ `clipAt` (village frame). The hall's own
   * body, its porch glass and the room drawn behind the porch (MemorialShowcase) all lie behind it.
   */
  clipAt: number;
  /** The radius (m) of the outside's stand-in cylinder round the capture point: about the distance to the houses and trees outside. */
  radius: number;
  /** The card that carries the view: its centre (interior frame), width along the wall and height. */
  card: { x: number; y: number; z: number; width: number; height: number };
}

const LON: [number, number] = [(-75 * Math.PI) / 180, (75 * Math.PI) / 180];
const LAT: [number, number] = [(-58 * Math.PI) / 180, (52 * Math.PI) / 180];
/** The widest longitude the hall samples (a margin inside the capture's edge). */
const LON_SAMPLED = (72 * Math.PI) / 180;
/** How far into the room, and how high, the capture point stands. */
const IN = 4;
const EYE = 2.4;

const ex = VILLAGE_LAYOUT.memorial.exterior;
const inn = VILLAGE_LAYOUT.memorial.interior;

/** The west window (build_memorial.py WIN_Z −0.6..5.2 on the west wall, sill 0.7, head 3.0) and the wall's 0.30 m thickness. */
const WEST_WIN_Z = (-0.6 + 5.2) / 2;
const WALL = 0.3;
/** The door's reveal: the door wall's outer face is 0.14 m past the room (build_memorial.py door). */
const DOOR_REVEAL = 0.14;

/**
 * The building's faces in the village (measured in the game, 2026-11-29): the west render at x −10.0 with trim panels to −10.08, so
 * everything west of x −10.12 is outside; the front's porch mouth at z −52.0 (the shop-front glass and the door leaves at −52.19), so
 * everything south of z −52.1 is outside.
 */
const WEST_FACE_X = -10.12;
const FRONT_FACE_Z = -52.1;

/**
 * The room is smaller than the building (15 x 12 m in 20 x 16 m), so each opening lays the room on the building with ITS wall on the
 * building's real wall (the outer faces together) and its centre line on the building's (the window's z, the door's x): the lawn just
 * outside the window is the lawn just outside the building.
 */
const westToVillage = (p: { x: number; y: number; z: number }) => ({
  x: p.x - (inn.room.minX - WALL) + WEST_FACE_X,
  y: p.y,
  z: p.z - (inn.room.minZ + inn.room.maxZ) / 2 + ex.centre.z,
});
// the porch floor stands 0.15 m up (portalRooms.ts MEMORIAL_PORCH), the forecourt 0.03
const doorToVillage = (p: { x: number; y: number; z: number }) => ({
  x: p.x - inn.doorPad.centre.x + ex.doorPad.centre.x,
  y: p.y + 0.1,
  z: p.z - (inn.room.maxZ + DOOR_REVEAL) + FRONT_FACE_Z,
});

const westAt = { x: inn.room.minX + IN, y: EYE, z: WEST_WIN_Z };
const doorAt = { x: inn.doorPad.centre.x, y: EYE, z: inn.room.maxZ - IN };

export const HALL_VIEW_SPECS: readonly HallViewSpec[] = [
  {
    id: "west",
    interior: westAt,
    village: westToVillage(westAt),
    forward: { x: -1, z: 0 },
    lon: LON,
    lat: LAT,
    clipAt: -WEST_FACE_X,
    radius: 14,
    // between the wall's outer face (x − 0.30) and the old garden card (x − 1.5): only the opening shows it
    card: { x: inn.room.minX - WALL - 0.12, y: 2.0, z: WEST_WIN_Z, width: 13, height: 9 },
  },
  {
    id: "door",
    interior: doorAt,
    village: doorToVillage(doorAt),
    forward: { x: 0, z: 1 },
    lon: LON,
    lat: LAT,
    // the porch's canopy overhead (to z ≈ −50, 4.3 m up) and the forecourt stay; its glass and the room behind it go
    clipAt: FRONT_FACE_Z,
    radius: 14,
    // past the door's 0.14 m reveal, in front of the old bright card (z + 0.9)
    card: { x: inn.doorPad.centre.x, y: 1.6, z: inn.room.maxZ + 0.4, width: 9, height: 8 },
  },
];

/** The panoramas (e2e/hall-window-pano.mjs → tools/post_hall_views.py): PC 2048 x 1440, phone 1024 x 720, day and night apart. */
export function hallViewUrl(id: HallViewId, time: "day" | "night", tier: "high" | "low"): string {
  return versionedUrl(`/models/village/hall_view_${id}_${time}${tier === "low" ? "_1k" : ""}.webp`);
}

/** The day panoramas of a tier, in HALL_VIEW_SPECS order. */
export function hallViewDayUrls(tier: "high" | "low"): string[] {
  return HALL_VIEW_SPECS.map((s) => hallViewUrl(s.id, "day", tier));
}

/** What the hall reads for its windows when it opens (one cache entry): the day panoramas of the tier. */
export function hallViewReadUrls(tier: "high" | "low"): string[] {
  return hallViewDayUrls(tier);
}

/** The night panoramas of a tier, in HALL_VIEW_SPECS order. */
export function hallViewNightUrls(tier: "high" | "low"): string[] {
  return HALL_VIEW_SPECS.map((s) => hallViewUrl(s.id, "night", tier));
}

/** Configure a loaded panorama (sRGB, as the image is; mip-mapped, sharp at a slant). */
export function configureHallView(t: Texture, anisotropy = 4): Texture {
  t.colorSpace = SRGBColorSpace;
  t.flipY = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

/** Three's Neutral tone curve (tonemapping_pars_fragment), here for the inverse's tests. */
export function neutralToneMap(rgb: readonly number[], exposure: number): [number, number, number] {
  const start = 0.8 - 0.04;
  const desat = 0.15;
  let c = [rgb[0]! * exposure, rgb[1]! * exposure, rgb[2]! * exposure];
  const x = Math.min(c[0]!, c[1]!, c[2]!);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  c = c.map((v) => v - offset);
  const peak = Math.max(c[0]!, c[1]!, c[2]!);
  if (peak < start) return [c[0]!, c[1]!, c[2]!];
  const d = 1 - start;
  const newPeak = 1 - (d * d) / (peak + d - start);
  c = c.map((v) => (v * newPeak) / peak);
  const g = 1 - 1 / (desat * (peak - newPeak) + 1);
  return [c[0]! + (newPeak - c[0]!) * g, c[1]! + (newPeak - c[1]!) * g, c[2]! + (newPeak - c[2]!) * g];
}

/** The most a shown channel is taken back from (near 1 the curve's inverse runs to infinity). */
export const NEUTRAL_INVERSE_CAP = 0.985;

/** The linear colour that three's Neutral curve at `exposure` shows as `shown` (linear display values 0..1): the shader's inverse. */
export function neutralInverse(shown: readonly number[], exposure: number): [number, number, number] {
  const start = 0.8 - 0.04;
  const desat = 0.15;
  let c = shown.map((v) => Math.min(NEUTRAL_INVERSE_CAP, Math.max(0, v)));
  const newPeak = Math.max(c[0]!, c[1]!, c[2]!);
  if (newPeak >= start) {
    const d = 1 - start;
    const peak = (d * d) / (1 - newPeak) - d + start;
    const g = 1 - 1 / (desat * (peak - newPeak) + 1);
    c = c.map((v) => ((v - g * newPeak) / (1 - g)) * (peak / newPeak));
  }
  const xp = Math.min(c[0]!, c[1]!, c[2]!);
  let offset = 0.04;
  if (xp < 0.04) {
    const x = Math.sqrt(Math.max(0, xp) / 6.25);
    offset = x - 6.25 * x * x;
  }
  return [(c[0]! + offset) / exposure, (c[1]! + offset) / exposure, (c[2]! + offset) / exposure];
}

/**
 * Where the eye's ray from `eye` along `dir` (interior frame) meets the outside's stand-in (the ground plane, the `radius` m
 * cylinder round the capture point), as the panorama's (u, v): the shader's sampling, here for the tests.
 */
export function hallViewUv(spec: HallViewSpec, eye: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }): [number, number] {
  const o = new Vector3(eye.x - spec.interior.x, eye.y - spec.interior.y, eye.z - spec.interior.z);
  const d = new Vector3(dir.x, dir.y, dir.z).normalize();
  let t = 1e4;
  if (d.y < -1e-4) t = (-spec.interior.y - o.y) / d.y;
  const a = d.x * d.x + d.z * d.z;
  const b = o.x * d.x + o.z * d.z;
  const c = o.x * o.x + o.z * o.z - spec.radius * spec.radius;
  const disc = b * b - a * c;
  if (a > 1e-6 && disc > 0) t = Math.min(t, (-b + Math.sqrt(disc)) / a);
  const s = o.addScaledVector(d, t).normalize();
  const f = new Vector3(spec.forward.x, 0, spec.forward.z).normalize();
  const r = new Vector3().crossVectors(f, new Vector3(0, 1, 0));
  const lon = Math.atan2(s.dot(r), s.dot(f));
  const lat = Math.asin(Math.max(-1, Math.min(1, s.y)));
  return [(lon - spec.lon[0]) / (spec.lon[1] - spec.lon[0]), (lat - spec.lat[0]) / (spec.lat[1] - spec.lat[0])];
}

/** The night weight shared with the hall's light maps (hallNight.ts), and the renderer's exposure (set every frame). */
export interface HallViewUniforms {
  night: { value: number };
  exposure: { value: number };
}


const VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4( position, 1.0 );
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform float uNightW;
uniform float uExposure;
uniform vec3 uAnchor;
uniform vec3 uF;
uniform vec3 uR;
uniform vec4 uRange;
uniform float uLonClamp;
uniform float uRadius;
varying vec3 vWorld;

vec2 panoUv( vec3 s ) {
  float lon = atan( dot( s, uR ), dot( s, uF ) );
  float lat = asin( clamp( s.y, -1.0, 1.0 ) );
  vec2 uv = vec2( ( lon - uRange.x ) / ( uRange.y - uRange.x ), ( lat - uRange.z ) / ( uRange.w - uRange.z ) );
  // a margin inside the capture's edge (LON_SAMPLED)
  return clamp( uv, vec2( uLonClamp, 0.0005 ), vec2( 1.0 - uLonClamp, 0.9995 ) );
}

// three's Neutral curve undone (hallWindowViews.ts neutralInverse)
vec3 neutralInverse( vec3 c ) {
  const float start = 0.8 - 0.04;
  const float desat = 0.15;
  c = clamp( c, 0.0, ${NEUTRAL_INVERSE_CAP} );
  float newPeak = max( c.r, max( c.g, c.b ) );
  if ( newPeak >= start ) {
    float d = 1.0 - start;
    float peak = d * d / ( 1.0 - newPeak ) - d + start;
    float g = 1.0 - 1.0 / ( desat * ( peak - newPeak ) + 1.0 );
    c = ( c - g * newPeak ) / ( 1.0 - g ) * ( peak / newPeak );
  }
  float xp = min( c.r, min( c.g, c.b ) );
  float x = sqrt( max( xp, 0.0 ) / 6.25 );
  float offset = xp < 0.04 ? x - 6.25 * x * x : 0.04;
  return ( c + offset ) / uExposure;
}

void main() {
  vec3 d = normalize( vWorld - cameraPosition );
  vec3 o = cameraPosition - uAnchor;
  // the eye's ray to the stand-in of the outside: the ground (y 0), or the cylinder round the capture point, whichever is first
  float t = 1.0e4;
  if ( d.y < -1.0e-4 ) t = ( -uAnchor.y - o.y ) / d.y;
  float a = dot( d.xz, d.xz );
  float b = dot( o.xz, d.xz );
  float c = dot( o.xz, o.xz ) - uRadius * uRadius;
  float disc = b * b - a * c;
  if ( a > 1.0e-6 && disc > 0.0 ) t = min( t, ( -b + sqrt( disc ) ) / a );
  vec2 uv = panoUv( normalize( o + d * t ) );
  // both maps always read (no texture fetch in divergent flow); the night one is the day one until it is in
  vec3 shown = mix( texture2D( uDay, uv ).rgb, texture2D( uNight, uv ).rgb, uNightW );
  gl_FragColor = vec4( neutralInverse( shown ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * The card for one opening: a plane facing the room just outside it, drawing the village's panorama. `night` is the hall's night
 * weight uniform (shared), `exposure` the renderer's (written each frame by the hall). The night texture may be swapped in later
 * (`setNight`); until then the day one stands in (the weight stays 0 until the night files are in, hallNight.ts).
 */
export function makeHallViewCard(
  spec: HallViewSpec,
  day: Texture,
  uniforms: HallViewUniforms,
): { mesh: Mesh; setNight(t: Texture | null): void; dispose(): void } {
  const f = new Vector3(spec.forward.x, 0, spec.forward.z).normalize();
  const r = new Vector3().crossVectors(f, new Vector3(0, 1, 0));
  const material = new ShaderMaterial({
    name: `hall_view_${spec.id}`,
    uniforms: {
      uDay: { value: day },
      uNight: { value: day },
      uNightW: uniforms.night,
      uExposure: uniforms.exposure,
      uAnchor: { value: new Vector3(spec.interior.x, spec.interior.y, spec.interior.z) },
      uF: { value: f },
      uR: { value: r },
      uRange: { value: new Vector4(spec.lon[0], spec.lon[1], spec.lat[0], spec.lat[1]) },
      uLonClamp: { value: (spec.lon[1] - LON_SAMPLED) / (spec.lon[1] - spec.lon[0]) },
      uRadius: { value: spec.radius },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: DoubleSide,
    fog: false,
  });
  const geometry = new PlaneGeometry(spec.card.width, spec.card.height);
  const mesh = new Mesh(geometry, material);
  mesh.name = `hall_view_${spec.id}`;
  mesh.position.set(spec.card.x, spec.card.y, spec.card.z);
  // the plane's +z faces the room: −forward
  mesh.rotation.y = Math.atan2(-spec.forward.x, -spec.forward.z);
  mesh.raycast = () => {};
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return {
    mesh,
    setNight(t) {
      material.uniforms.uNight!.value = t ?? day;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
