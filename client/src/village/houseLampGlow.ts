import { BufferAttribute, type BufferGeometry, type Mesh, type Vector3 } from "three";
import { mirrorClusters } from "./houseMirror";

/**
 * Lamp shades that read as switched on at night (owner 2026-11-21: the house-5 floor lamp was a flat cream cone). The kit puts every shade
 * of a floor in one mesh; this finds each shade (a connected piece), gives its vertices `glowT` (0 at the rim, 1 at the top: the shade
 * shader, houseNight.ts, is brightest at the rim where the bulb shines through) and lists the floor lamps (the wide shades) so the house
 * can lay a soft warm pool of light under each (HouseInterior.tsx `LampPools`, no extra lights).
 */
export interface HouseLamp {
  x: number;
  z: number;
  /** Shade width and its rim / top heights (world). */
  w: number;
  y0: number;
  y1: number;
  /** A floor lamp (the wide shade on a pole), not a table lamp or a wall light. */
  floor: boolean;
}

/** Shades at least this wide whose rim is this high above the floor are floor lamps (kit: 0.34 wide, rim 1.28 m). */
const FLOOR_LAMP_MIN_WIDTH = 0.3;
const FLOOR_LAMP_MIN_RIM = 1.2;

/** Whether `name` is a lamp shade's material. */
export function isLampShadeMaterial(name: string): boolean {
  return name === "M_shade" || name === "E_H_shade";
}

/**
 * The round look of a shade or a bulb (fix 2026-11-29, sweep: "lamp shades are flat-coloured and look like cut paper"): the files carry no
 * normals for the unlit lamp materials (and a shade's inner and outer walls share their positions, so normals by position would cancel).
 * Each connected piece instead gets its centre (object space) as `glowC.xyz`; the shader (houseNight.ts) takes the direction from that
 * centre as the normal — round for a drum shade, a bell or a globe — for a soft top light and a darker silhouette. `glowC.w` is 2 for a
 * piece shaded this way and 1 for one left flat (a strip, a panel, the embers); 1 is also what WebGL reads when the attribute is
 * missing, so a mesh never prepared stays as it was.
 */
export const GLOW_ROUND = 2;
export const GLOW_FLAT = 1;

/** Whether a glowing piece of this size (m) is a round bulb / bell / globe (shaded round) rather than a strip or a panel. */
export function isRoundGlowPiece(sx: number, sy: number, sz: number): boolean {
  const d = [sx, sy, sz].sort((a, b) => a - b);
  return d[2]! > 0 && d[2]! <= 0.45 && d[0]! >= 0.3 * d[2]!;
}

function setGlowCentres(g: BufferGeometry, clusters: number[][], round: (sx: number, sy: number, sz: number) => boolean): void {
  if (g.getAttribute("glowC")) return;
  const pos = g.getAttribute("position");
  const c = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) c[i * 4 + 3] = GLOW_FLAT;
  for (const tri of clusters) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const i of tri) {
      x0 = Math.min(x0, pos.getX(i)); x1 = Math.max(x1, pos.getX(i));
      y0 = Math.min(y0, pos.getY(i)); y1 = Math.max(y1, pos.getY(i));
      z0 = Math.min(z0, pos.getZ(i)); z1 = Math.max(z1, pos.getZ(i));
    }
    const w = round(x1 - x0, y1 - y0, z1 - z0) ? GLOW_ROUND : GLOW_FLAT;
    for (const i of tri) {
      c[i * 4] = (x0 + x1) / 2;
      c[i * 4 + 1] = (y0 + y1) / 2;
      c[i * 4 + 2] = (z0 + z1) / 2;
      c[i * 4 + 3] = w;
    }
  }
  g.setAttribute("glowC", new BufferAttribute(c, 4));
}

/** Give a bulb mesh (`M_lamp` / `E_H_lamp`) its pieces' centres (`glowC`, once): the round ones are shaded round. */
export function prepareBulbMesh(mesh: Mesh): void {
  const g: BufferGeometry = mesh.geometry;
  if (!g.getAttribute("position") || g.getAttribute("glowC")) return;
  setGlowCentres(g, mirrorClusters(g), isRoundGlowPiece);
}

/** Add `glowT` (and `glowC`, every shade round) to a shade mesh's geometry (once) and return its shades. */
export function prepareShadeMesh(mesh: Mesh, v: Vector3): HouseLamp[] {
  const g: BufferGeometry = mesh.geometry;
  const pos = g.getAttribute("position");
  mesh.updateWorldMatrix(true, false);
  const t = new Float32Array(pos.count);
  const out: HouseLamp[] = [];
  const clusters = mirrorClusters(g);
  setGlowCentres(g, clusters, () => true);
  for (const tri of clusters) {
    let y0 = Infinity;
    let y1 = -Infinity;
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const i of tri) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      y0 = Math.min(y0, v.y);
      y1 = Math.max(y1, v.y);
      x0 = Math.min(x0, v.x);
      x1 = Math.max(x1, v.x);
      z0 = Math.min(z0, v.z);
      z1 = Math.max(z1, v.z);
    }
    for (const i of tri) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      t[i] = y1 > y0 ? (v.y - y0) / (y1 - y0) : 0;
    }
    const w = Math.max(x1 - x0, z1 - z0);
    out.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w, y0, y1, floor: w >= FLOOR_LAMP_MIN_WIDTH && y0 >= FLOOR_LAMP_MIN_RIM });
  }
  g.setAttribute("glowT", new BufferAttribute(t, 1));
  return out;
}
