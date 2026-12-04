/**
 * The awnings' trim against the real village model (code review 12-05 #1): village.glb's lightmapped meshes, Draco decoded here (the
 * same file the game loads), go through trimOldAwnings. It must take out the 16 striped triangles of the old canvas (2 quads per
 * awning) and the 60 of the café's old side brackets (a bar at each end of its three awnings, 10 triangles each), which stood up to
 * 0.25 m over the new canvas; nothing else, and nothing of the kind may stay.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Uint32BufferAttribute, Vector3 } from "three";
import { AWNINGS, AWNING_BRACKET_CELL, AWNING_CELL, trimOldAwnings } from "./awnings";

const MODEL = fileURLToPath(new URL("../../../public/models/village/village.glb", import.meta.url));
const require = createRequire(import.meta.url);

type Prim = { attributes: Record<string, number>; material?: number; extensions?: { KHR_draco_mesh_compression?: { bufferView: number; attributes: Record<string, number> } } };
type Json = {
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: { name?: string; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }[];
  meshes: { name?: string; primitives: Prim[] }[];
  materials: { name?: string }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
};

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Draco {
  Decoder: new () => any;
  DecoderBuffer: new () => any;
  Mesh: new () => any;
  DracoFloat32Array: new () => any;
  DracoInt32Array: new () => any;
  destroy(o: unknown): void;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function readGlb(): { json: Json; bin: Buffer } {
  const b = readFileSync(MODEL);
  let off = 12;
  let json: Json | null = null;
  let bin = Buffer.alloc(0);
  while (off < b.readUInt32LE(8)) {
    const len = b.readUInt32LE(off);
    const type = b.readUInt32LE(off + 4);
    const body = b.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(body.toString("utf8")) as Json;
    else if (type === 0x004e4942) bin = body;
    off += 8 + len;
  }
  return { json: json!, bin };
}

function decode(D: Draco, bin: Buffer, view: { byteOffset?: number; byteLength: number }, ids: Record<string, number>): BufferGeometry {
  const data = bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
  const dec = new D.Decoder();
  const buf = new D.DecoderBuffer();
  buf.Init(new Int8Array(data.buffer, data.byteOffset, data.byteLength), data.byteLength);
  const mesh = new D.Mesh();
  const st = dec.DecodeBufferToMesh(buf, mesh);
  if (!st.ok()) throw new Error(`draco: ${st.error_msg()}`);
  const attr = (id: number, n: number): Float32Array => {
    const a = dec.GetAttributeByUniqueId(mesh, id);
    const arr = new D.DracoFloat32Array();
    dec.GetAttributeFloatForAllPoints(mesh, a, arr);
    const out = new Float32Array(mesh.num_points() * n);
    for (let i = 0; i < out.length; i++) out[i] = arr.GetValue(i);
    D.destroy(arr);
    return out;
  };
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(attr(ids.POSITION!, 3), 3));
  g.setAttribute("uv", new Float32BufferAttribute(attr(ids.TEXCOORD_0!, 2), 2));
  const faces = new D.DracoInt32Array();
  const index = new Uint32Array(mesh.num_faces() * 3);
  for (let f = 0; f < mesh.num_faces(); f++) {
    dec.GetFaceFromMesh(mesh, f, faces);
    for (let k = 0; k < 3; k++) index[f * 3 + k] = faces.GetValue(k);
  }
  g.setIndex(new Uint32BufferAttribute(index, 1));
  for (const o of [faces, mesh, buf, dec]) D.destroy(o);
  return g;
}

/** The model's lightmapped meshes (village_lm_*) that hold the atlas, as three Meshes at their world place under one root. */
let root: Group;
beforeAll(async () => {
  const D = (await (require("draco3d") as { createDecoderModule(o: object): Promise<Draco> }).createDecoderModule({})) as Draco;
  const { json, bin } = readGlb();
  root = new Group();
  const walk = (i: number, parent: Matrix4) => {
    const n = json.nodes[i]!;
    const local = n.matrix
      ? new Matrix4().fromArray(n.matrix)
      : new Matrix4().compose(new Vector3().fromArray(n.translation ?? [0, 0, 0]), new Quaternion().fromArray(n.rotation ?? [0, 0, 0, 1]), new Vector3().fromArray(n.scale ?? [1, 1, 1]));
    const world = parent.clone().multiply(local);
    if (n.mesh !== undefined && /^village_lm_/.test(n.name ?? "")) {
      json.meshes[n.mesh]!.primitives.forEach((p, k) => {
        const ext = p.extensions?.KHR_draco_mesh_compression;
        if (!ext || ext.attributes.TEXCOORD_0 === undefined) return;
        const material = new MeshBasicMaterial();
        material.name = json.materials[p.material ?? 0]?.name ?? "";
        const mesh = new Mesh(decode(D, bin, json.bufferViews[ext.bufferView]!, ext.attributes), material);
        mesh.name = `${n.name}_${k}`;
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(world);
        root.add(mesh);
      });
    }
    for (const c of n.children ?? []) walk(c, world);
  };
  for (const r of json.scenes[json.scene ?? 0]!.nodes) walk(r, new Matrix4());
}, 60_000);

/** Triangles (world corners) of the root's atlas meshes whose three corners are in `cell` and in an awning's box (6 cm round it). */
function inAwningsCell(cell: readonly [number, number, number, number]): number {
  let n = 0;
  const v = new Vector3();
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || (mesh.material as MeshBasicMaterial).name !== "LM_atlas") return;
    const g = mesh.geometry;
    const pos = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    const idx = g.index!;
    for (let t = 0; t < idx.count / 3; t++) {
      const ok = [0, 1, 2].every((k) => {
        const i = idx.getX(t * 3 + k);
        const u = uv.getX(i);
        const w = uv.getY(i);
        if (u < cell[0] || u > cell[2] || w < cell[1] || w > cell[3]) return false;
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        return AWNINGS.some((a) => v.x > a.front.x - 0.06 && v.x < a.back.x + 0.06 && v.z > a.z0 - 0.06 && v.z < a.z1 + 0.06 && v.y > a.front.y - a.valance - 0.06 && v.y < a.back.y + 0.06);
      });
      if (ok) n++;
    }
  });
  return n;
}

describe("the awnings' trim on the real village model", () => {
  it("takes out the 16 canvas triangles and the café's 60 bracket triangles, and gives them all back", () => {
    const canvasBefore = inAwningsCell(AWNING_CELL);
    const bracketCellBefore = inAwningsCell(AWNING_BRACKET_CELL);
    expect(canvasBefore).toBe(16);
    // the brackets' 60, and the kiosk sign's ledge (same paint, same box, not at an awning's end): it stays
    expect(bracketCellBefore).toBe(62);
    const t = trimOldAwnings(root);
    expect(t.removed).toBe(16 + 60);
    expect(inAwningsCell(AWNING_CELL)).toBe(0);
    expect(inAwningsCell(AWNING_BRACKET_CELL)).toBe(2);
    // safe twice: nothing more is found
    const again = trimOldAwnings(root);
    expect(again.removed).toBe(0);
    again.restore();
    t.restore();
    expect(inAwningsCell(AWNING_CELL)).toBe(16);
    expect(inAwningsCell(AWNING_BRACKET_CELL)).toBe(62);
  });
});
