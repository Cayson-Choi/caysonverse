import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { BufferAttribute, BufferGeometry } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { wornEdges } from "./lakeTrailEdge";

/**
 * The trail's worn edge on lake.glb's REAL ground (review 2026-12-04: a white sliver between the lawn and the dirt by the fishing
 * office's yard, where the lake-look walk stops: the rim's vertices moved along a normal that pointed along the outline, not out of it).
 */
const LAKE = fileURLToPath(new URL("../../public/models/lake/lake.glb", import.meta.url));
const require = createRequire(import.meta.url);

type Json = any;
let D: any;
function readGlb(file: string): { json: Json; bin: Buffer } {
  const b = readFileSync(file);
  let off = 12, json: Json = null, bin = Buffer.alloc(0);
  while (off < b.readUInt32LE(8)) {
    const len = b.readUInt32LE(off), type = b.readUInt32LE(off + 4), body = b.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(body.toString("utf8"));
    else if (type === 0x004e4942) bin = body;
    off += 8 + len;
  }
  return { json, bin };
}
/** A Draco primitive as a geometry (every attribute, the index). */
function decode(json: Json, bin: Buffer, prim: any): BufferGeometry {
  const ext = prim.extensions.KHR_draco_mesh_compression;
  const v = json.bufferViews[ext.bufferView];
  const data = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  const dec = new D.Decoder(), buf = new D.DecoderBuffer();
  buf.Init(new Int8Array(data.buffer, data.byteOffset, data.byteLength), data.byteLength);
  const mesh = new D.Mesh();
  if (!dec.DecodeBufferToMesh(buf, mesh).ok()) throw new Error("draco");
  const nf = mesh.num_faces(), np = mesh.num_points();
  const index: number[] = [];
  const ia = new D.DracoInt32Array();
  for (let f = 0; f < nf; f++) {
    dec.GetFaceFromMesh(mesh, f, ia);
    for (let k = 0; k < 3; k++) index.push(ia.GetValue(k));
  }
  const g = new BufferGeometry();
  const names: Record<string, string> = { POSITION: "position", TEXCOORD_0: "uv", TEXCOORD_1: "uv1", COLOR_0: "color" };
  for (const [name, id] of Object.entries(ext.attributes as Record<string, number>)) {
    const a = dec.GetAttributeByUniqueId(mesh, id), n = a.num_components();
    const fa = new D.DracoFloat32Array();
    dec.GetAttributeFloatForAllPoints(mesh, a, fa);
    const d = new Float32Array(np * n);
    for (let i = 0; i < np * n; i++) d[i] = fa.GetValue(i);
    D.destroy(fa);
    if (names[name]) g.setAttribute(names[name], new BufferAttribute(d, n));
  }
  for (const o of [ia, mesh, buf, dec]) D.destroy(o);
  g.setIndex(index);
  return g;
}

/** Is a point (x, z) on any of the geometries' triangles (seen from above)? A 1 m bucket grid over each. */
function coverOf(geos: BufferGeometry[]): (x: number, z: number) => boolean {
  const tris: number[][] = [];
  const grid = new Map<string, number[]>();
  for (const g of geos) {
    const p = g.getAttribute("position"), idx = g.getIndex()!;
    for (let t = 0; t < idx.count; t += 3) {
      const v = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)].flatMap((i) => [p.getX(i), p.getZ(i)]);
      const id = tris.push(v) - 1;
      const [x0, x1] = [Math.min(v[0]!, v[2]!, v[4]!), Math.max(v[0]!, v[2]!, v[4]!)];
      const [z0, z1] = [Math.min(v[1]!, v[3]!, v[5]!), Math.max(v[1]!, v[3]!, v[5]!)];
      for (let gx = Math.floor(x0); gx <= Math.floor(x1); gx++)
        for (let gz = Math.floor(z0); gz <= Math.floor(z1); gz++) {
          const k = `${gx},${gz}`;
          (grid.get(k) ?? grid.set(k, []).get(k)!).push(id);
        }
    }
  }
  return (x, z) => {
    for (const id of grid.get(`${Math.floor(x)},${Math.floor(z)}`) ?? []) {
      const [ax, az, bx, bz, cx, cz] = tris[id]!;
      const d = (bx! - ax!) * (cz! - az!) - (cx! - ax!) * (bz! - az!);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((bx! - x) * (cz! - z) - (cx! - x) * (bz! - z)) / d;
      const w = ((cx! - x) * (az! - z) - (ax! - x) * (cz! - z)) / d;
      if (u >= -1e-7 && w >= -1e-7 && 1 - u - w >= -1e-7) return true;
    }
    return false;
  };
}

/** The open edges of a geometry (seen once; corners at one spot, split for the light map, are one corner). */
function outline(g: BufferGeometry): Array<[number, number, number, number]> {
  const p = g.getAttribute("position"), idx = g.getIndex()!;
  const key = (i: number) => `${Math.round(p.getX(i) * 1000)},${Math.round(p.getZ(i) * 1000)}`;
  const seen = new Map<string, { n: number; e: [number, number, number, number] }>();
  for (let t = 0; t < idx.count; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = idx.getX(t + k), b = idx.getX(t + ((k + 1) % 3));
      const ka = key(a), kb = key(b);
      if (ka === kb) continue;
      const e = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const s = seen.get(e);
      if (s) s.n++;
      else seen.set(e, { n: 1, e: [p.getX(a), p.getZ(a), p.getX(b), p.getZ(b)] });
    }
  return [...seen.values()].filter((s) => s.n === 1).map((s) => s.e);
}

describe("the trail's worn edge on lake.glb's ground", () => {
  let grounds: Record<string, BufferGeometry>;
  beforeAll(async () => {
    D = await (require("draco3d") as { createDecoderModule(o: object): Promise<unknown> }).createDecoderModule({});
    const { json, bin } = readGlb(LAKE);
    grounds = {};
    for (const m of json.meshes)
      if (m.name === "lake_ground") for (const p of m.primitives) grounds[json.materials[p.material].name] = decode(json, bin, p);
  });

  it("wearing the dirt's and the gravel's edges opens no gap to the ground beside them: every centimetre of their outline stays covered", () => {
    expect(Object.keys(grounds).sort()).toEqual(["LM_dirt", "LM_grass", "LM_gravel", "LM_mud", "LM_rock"]);
    const worn = { LM_dirt: wornEdges(grounds.LM_dirt!)!, LM_gravel: wornEdges(grounds.LM_gravel!)! };
    const was = coverOf(Object.values(grounds));
    const now = coverOf([worn.LM_dirt, worn.LM_gravel, grounds.LM_grass!, grounds.LM_mud!, grounds.LM_rock!]);
    let samples = 0;
    const bad: string[] = [];
    for (const name of ["LM_dirt", "LM_gravel"] as const)
      for (const [ax, az, bx, bz] of outline(grounds[name]!)) {
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-4) continue;
        const nx = (bz - az) / len, nz = -(bx - ax) / len;
        for (let k = 0, n = Math.max(1, Math.round(len / 0.01)); k <= n; k++) {
          const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
          for (const d of [-0.02, -0.01, -0.005, 0.005, 0.01, 0.02]) {
            const px = x + nx * d, pz = z + nz * d;
            if (!was(px, pz)) continue;
            samples++;
            if (!now(px, pz) && bad.length < 12) bad.push(`${name} (${px.toFixed(3)}, ${pz.toFixed(3)})`);
          }
        }
      }
    expect(samples).toBeGreaterThan(100000);
    expect(bad).toEqual([]);
  });
});
