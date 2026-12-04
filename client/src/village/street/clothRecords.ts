import { Float32BufferAttribute, type BufferGeometry } from "three";

/** `aFab.w` of the hardware (canvasCloth.ts reads it: its paint is the vertex colour). */
export const CLOTH_HARDWARE = -1;

/**
 * The cloth's per-corner data for a cafe/meshBuilder MeshBuilder geometry: `rec()` gives the uv to pass for a corner (a record
 * number: the builder may flip a triangle's corners, and the uv follows them), `finish()` turns those uv into the cloth's
 * attributes, `uv1` (metres along the cloth) and `aFab` (see canvasCloth.ts). A corner passed no uv ([0, 0]) is hardware.
 */
export class ClothRecords {
  private uv1: number[] = [0, 0];
  private fab: number[] = [0, 0, 0, CLOTH_HARDWARE];

  rec(uv1: readonly [number, number], fab: readonly [number, number, number, number]): [number, number] {
    this.uv1.push(uv1[0], uv1[1]);
    this.fab.push(fab[0], fab[1], fab[2], fab[3]);
    return [this.uv1.length / 2 - 1, 0];
  }

  /** Replace the builder's uv (the record numbers) with `uv1` and `aFab`; drops the builder's `aMat`. */
  finish(g: BufferGeometry): BufferGeometry {
    const carrier = g.getAttribute("uv");
    const uv1 = new Float32Array(carrier.count * 2);
    const fab = new Float32Array(carrier.count * 4);
    const n = this.uv1.length / 2;
    for (let i = 0; i < carrier.count; i++) {
      const r = Math.round(carrier.getX(i));
      const k = r >= 0 && r < n ? r : 0;
      uv1[i * 2] = this.uv1[k * 2]!;
      uv1[i * 2 + 1] = this.uv1[k * 2 + 1]!;
      for (let j = 0; j < 4; j++) fab[i * 4 + j] = this.fab[k * 4 + j]!;
    }
    g.deleteAttribute("uv");
    if (g.getAttribute("aMat")) g.deleteAttribute("aMat");
    g.setAttribute("uv1", new Float32BufferAttribute(uv1, 2));
    g.setAttribute("aFab", new Float32BufferAttribute(fab, 4));
    return g;
  }
}
