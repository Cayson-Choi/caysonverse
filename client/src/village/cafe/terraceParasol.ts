import type { BufferGeometry } from "three";
import { MATTE, MeshBuilder, lin, type V3 } from "./meshBuilder";
import { ClothRecords } from "../street/clothRecords";

const up: V3 = [0, 1, 0];
const below = (p: V3, drop: number): V3 => [p[0], p[1] - drop, p[2]];
const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * The parasols' cloth and hardware colours (sRGB): coral and cream acrylic canvas gores, a satin charcoal powder coat on the ribs,
 * runner and pole. Linear in the geometry's vertex colour (the cloth's shader, parasolCloth.ts, adds the weave and the seams).
 */
export const PARASOL_COLOURS = Object.freeze({ coral: "#d4644c", cream: "#f2e9d8", hardware: "#34373b" });

/** The pole the cloth hangs on: a 48 mm powder-coated tube from inside the table top (the baked pole's foot, 0.78 m) to under the finial. */
export const PARASOL_POLE = Object.freeze({ radius: 0.024, foot: 0.77, joint: 1.9 });

/**
 * Each source triangle is one gore, with a peak and two rib ends. Keep its footprint and the baked pole's place (wrapped in a new
 * pole a little wider than it). The cloth carries `uv1` (metres along the cloth: the weave's scale) and `aFab` (street/canvasCloth.ts:
 * x, y to the gore's two seams along the ribs, z up the gore from its edge, negative down the valance, w the valance's depth; the
 * ribs, struts, runner, finial and pole are hardware).
 */
export function terraceParasol(sails: BufferGeometry): BufferGeometry {
  const b = new MeshBuilder();
  const recs = new ClothRecords();
  const rec = (uv1: readonly [number, number], fab: readonly [number, number, number, number]) => recs.rec(uv1, fab);
  const coral = lin(PARASOL_COLOURS.coral);
  const cream = lin(PARASOL_COLOURS.cream);
  const metal = lin(PARASOL_COLOURS.hardware);
  const pos = sails.getAttribute("position");
  const peaks: V3[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const p: V3[] = [i, i + 1, i + 2].map((j) => [pos.getX(j), pos.getY(j), pos.getZ(j)]);
    p.sort((a, c) => c[1] - a[1]);
    const [peak, a, c] = p as [V3, V3, V3];
    // Sort the two corners round the pole so adjoining gores contribute exactly one rib each.
    const cross = (a[0] - peak[0]) * (c[2] - peak[2]) - (a[2] - peak[2]) * (c[0] - peak[0]);
    const [left, right] = cross > 0 ? [a, c] : [c, a];
    const angle = Math.atan2(left[2] - peak[2], left[0] - peak[0]);
    const sector = (Math.round((angle * 4) / Math.PI) + 8) % 8;
    const face = (r: number, s: number): V3 => [
      peak[0] + r * (left[0] + (right[0] - left[0]) * s - peak[0]),
      peak[1] + (left[1] - peak[1]) * (0.53 * r + 0.47 * r * r) - 0.045 * Math.sin(Math.PI * s) * r,
      peak[2] + r * (left[2] + (right[2] - left[2]) * s - peak[2]),
    ];
    // the gore's width at its edge and its length from the peak to the edge, along the cloth
    const width = dist(left, right);
    let len = 0;
    for (let k = 0; k < 8; k++) len += dist(face(k / 8, 0.5), face((k + 1) / 8, 0.5));
    const hem = (s: number) => 0.075 + 0.036 * Math.sin(Math.PI * s);
    const cloth = (r: number, s: number): [number, number] => rec([(s - 0.5) * width * r, r * len], [s * width * r, (1 - s) * width * r, (1 - r) * len, hem(s)]);
    const valance = (s: number, t: number): [number, number] => rec([(s - 0.5) * width, len + t * hem(s)], [s * width, (1 - s) * width, -t * hem(s), hem(s)]);
    const colour = sector % 2 === 0 ? coral : cream;
    const span = 3;
    for (let col = 0; col < span; col++) {
      const s0 = col / span;
      const s1 = (col + 1) / span;
      for (let row = 0; row < 3; row++) {
        const r0 = row / 3;
        const r1 = (row + 1) / 3;
        b.quad(face(r0, s0), face(r1, s0), face(r1, s1), face(r0, s1), colour, MATTE, up, [cloth(r0, s0), cloth(r1, s0), cloth(r1, s1), cloth(r0, s1)]);
      }
      const e0 = face(1, s0);
      const e1 = face(1, s1);
      const outside: V3 = [e0[0] - peak[0], 0, e0[2] - peak[2]];
      b.quad(e0, below(e0, hem(s0)), below(e1, hem(s1)), e1, colour, MATTE, outside, [valance(s0, 0), valance(s0, 1), valance(s1, 1), valance(s1, 0)]);
    }
    const rib = [0, 1 / 3, 2 / 3, 1].map((r) => below(face(r, 0), 0.016));
    b.tube(rib, 0.011, metal, MATTE, 5);
    b.tube([below(peak, 0.49), rib[2]!], 0.009, metal, MATTE, 5);
    if (sector === 0) {
      b.lathe(peak[0], peak[2], [[0.032, peak[1] - 0.54], [0.054, peak[1] - 0.52], [0.054, peak[1] - 0.48], [0.032, peak[1] - 0.46]], metal, MATTE, 10);
      b.lathe(peak[0], peak[2], [[0.055, peak[1] - 0.015], [0.045, peak[1] + 0.018], [0.02, peak[1] + 0.038], [0, peak[1] + 0.041]], metal, MATTE, 10);
    }
    // the opposite gore carries the pole (each gore's share of triangles stays small)
    if (sector === 4) peaks.push(peak);
  }
  // the pole: over the baked one (a hexagon of 20 mm), from the table top to under the finial, with the two halves' joint sleeve
  const P = PARASOL_POLE;
  for (const peak of peaks) {
    b.tube([[peak[0], P.foot, peak[2]], [peak[0], peak[1] - 0.012, peak[2]]], P.radius, metal, MATTE, 10);
    b.lathe(peak[0], peak[2], [[P.radius, P.joint - 0.05], [P.radius + 0.005, P.joint - 0.045], [P.radius + 0.005, P.joint + 0.045], [P.radius, P.joint + 0.05]], metal, MATTE, 10);
  }
  return recs.finish(b.build());
}
