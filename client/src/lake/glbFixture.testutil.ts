// Tests on the REAL models (village.glb, lake.glb): a glb's JSON and binary chunk, and one Draco primitive decoded to a geometry (node
// only: draco3d's decoder, no loader, no DOM).

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { BufferAttribute, BufferGeometry } from "three";

type Json = any;
let D: any = null;
const require = createRequire(import.meta.url);

/** Load the Draco decoder once (before any decodePrimitive). */
export async function loadDraco(): Promise<void> {
  D ??= await (require("draco3d") as { createDecoderModule(o: object): Promise<unknown> }).createDecoderModule({});
}

export function readGlb(file: string): { json: Json; bin: Buffer } {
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

/** A Draco primitive as a geometry (its index and attributes: position, uv, uv1, color, and its normal when asked). */
export function decodePrimitive(json: Json, bin: Buffer, prim: any, withNormal = false): BufferGeometry {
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
  const names: Record<string, string> = { POSITION: "position", TEXCOORD_0: "uv", TEXCOORD_1: "uv1", COLOR_0: "color", ...(withNormal ? { NORMAL: "normal" } : {}) };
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
