// Crucifix feet, round 2 (fix/church-1129): cut the scan's broken ankle stubs out of the statue's primitive and add a second
// primitive with the carved feet, toes, nail and footrest (crucifix_feet.py OBJ, gltf frame, AO in the vertex colours).
// Its material has its own small atlas (crucifix_feet_atlas.py: the corpus's own limewood | the cross's oak | iron) and a
// grain normal map, both KTX2; UVs are a box projection per triangle at the scan's texel scale.
//   node crucifix_feet_merge.mjs <original crucifix glb> <feet.obj> <albedo.png> <normal.png> <out.glb> [maxAtlas=512]
//   node crucifix_feet_merge.mjs <original crucifix glb> --scan-obj <out.obj>   (the clipped scan, for crucifix_feet.py)
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { encodeToKTX2 } from "ktx2-encoder";
const [, , inP, objP, albP, norP, outP, maxA = "512"] = process.argv;
const CUT_R = 0.43, CUT_L = 0.465, XS = 0.012;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inP);
const mesh = doc.getRoot().listMeshes()[0];
const prim = mesh.listPrimitives()[0];
const P = prim.getAttribute("POSITION").getArray();
const I = prim.getIndices().getArray();

// 1) the ankle stubs out: the legs cut by a level plane (CUT_R / CUT_L by side), triangles across it clipped to a clean rim
const Nn = prim.getAttribute("NORMAL").getArray(), Tt = prim.getAttribute("TEXCOORD_0").getArray();
const sP = Array.from(P), sN = Array.from(Nn), sT = Array.from(Tt);
const inLegs = (i) => -sP[3 * i + 2] < 0.080 && Math.abs(sP[3 * i]) < 0.12;
const keep = [];
const mid = new Map();
function split(a, b, cut) {
  const key = a < b ? a + "," + b : b + "," + a;
  if (mid.has(key)) return mid.get(key);
  const t = (cut - sP[3 * a + 1]) / (sP[3 * b + 1] - sP[3 * a + 1]);
  const n = sP.length / 3;
  for (let k = 0; k < 3; k++) { sP.push(sP[3 * a + k] + (sP[3 * b + k] - sP[3 * a + k]) * t); sN.push(sN[3 * a + k] + (sN[3 * b + k] - sN[3 * a + k]) * t); }
  for (let k = 0; k < 2; k++) sT.push(sT[2 * a + k] + (sT[2 * b + k] - sT[2 * a + k]) * t);
  mid.set(key, n);
  return n;
}
let clipped = 0, dropped = 0;
for (let t = 0; t < I.length; t += 3) {
  const tri = [I[t], I[t + 1], I[t + 2]];
  const cx = (sP[3 * tri[0]] + sP[3 * tri[1]] + sP[3 * tri[2]]) / 3;
  const cut = cx < XS ? CUT_R : CUT_L;
  if (!tri.every(inLegs)) { keep.push(...tri); continue; }
  const below = tri.map((i) => sP[3 * i + 1] < cut);
  const nb = below.filter(Boolean).length;
  if (nb === 0) { keep.push(...tri); continue; }
  if (nb === 3) { dropped++; continue; }
  clipped++;
  // the polygon above the plane (Sutherland-Hodgman on one plane), fanned back into triangles
  const poly = [];
  for (let k = 0; k < 3; k++) {
    const a = tri[k], b = tri[(k + 1) % 3], ba = below[k], bb = below[(k + 1) % 3];
    if (!ba) poly.push(a);
    if (ba !== bb) poly.push(split(a, b, cut));
  }
  for (let k = 1; k + 1 < poly.length; k++) keep.push(poly[0], poly[k], poly[k + 1]);
}
console.log("cut: dropped", dropped, "clipped", clipped);
prim.getAttribute("POSITION").setArray(new Float32Array(sP));
prim.getAttribute("NORMAL").setArray(new Float32Array(sN));
prim.getAttribute("TEXCOORD_0").setArray(new Float32Array(sT));
prim.getIndices().setArray(new Uint16Array(keep));
if (objP === "--scan-obj") {
  // the clipped scan as an OBJ (Y up, the GLB frame) for crucifix_feet.py's join and AO
  let o = "o scan\n";
  for (let i = 0; i < sP.length / 3; i++) o += `v ${sP[3 * i]} ${sP[3 * i + 1]} ${sP[3 * i + 2]}\n`;
  for (let k = 0; k < keep.length; k += 3) o += `f ${keep[k] + 1} ${keep[k + 1] + 1} ${keep[k + 2] + 1}\n`;
  (await import("node:fs")).writeFileSync(albP, o);
  console.log("wrote", albP);
  process.exit(0);
}

// 2) the OBJ: "v x y z r g b", "vn", "f a//n"
const objs = [];
let cur = null;
const vp = [], vc = [], vn = [];
for (const line of readFileSync(objP, "utf8").split(/\r?\n/)) {
  const s = line.trim().split(/\s+/);
  if (s[0] === "o") { cur = { name: s[1], faces: [] }; objs.push(cur); }
  else if (s[0] === "v") { vp.push(s.slice(1, 4).map(Number)); vc.push(s.length >= 7 ? Number(s[4]) : 1); }
  else if (s[0] === "vn") vn.push(s.slice(1, 4).map(Number));
  else if (s[0] === "f") cur.faces.push(s.slice(1).map((c) => { const [a, , b] = c.split("/"); return [Number(a) - 1, Number(b) - 1]; }));
}
// the box projection's origin: the feet's own bounds (body and toes share it, so their grain lines up)
const feetV = objs.filter((o) => o.name === "body" || o.name === "toes").flatMap((o) => o.faces.flat().map(([a]) => vp[a]));
const lo = [0, 1, 2].map((k) => Math.min(...feetV.map((v) => v[k])));
const restV = objs.filter((o) => o.name === "rest").flatMap((o) => o.faces.flat().map(([a]) => vp[a]));
const rlo = [0, 1, 2].map((k) => Math.min(...restV.map((v) => v[k])));
const LIME_M = 0.21, OAK_M = 0.2; // metres a half of the atlas spans (the scan's texel scale)

// the join: near the cut the feet take the scan's own colour (its albedo at the nearest point of the leg above, over the
// atlas's mean), fading into their own texture and AO a few centimetres down — no colour line round the ankles
const JOIN_LO = 0.03, JOIN_HI = 0.004; // (and the whole sleeve above the cut)
const albRaw = process.env.SCAN_ALBEDO ? await sharp(process.env.SCAN_ALBEDO).removeAlpha().raw().toBuffer({ resolveWithObject: true }) : null;
const atl = await sharp(albP).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const limeMean = [0, 1, 2].map((k) => {
  let s = 0, n = 0;
  for (let y = 0; y < atl.info.height; y++) for (let x = 0; x < atl.info.width / 2; x++) { s += atl.data[(y * atl.info.width + x) * 3 + k]; n++; }
  return s / n;
});
function sampleScan(u, v) {
  const { width: W, height: H } = albRaw.info;
  const acc = [0, 0, 0]; let n = 0;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const x = Math.min(W - 1, Math.max(0, Math.round(u * W - 0.5) + dx)), y = Math.min(H - 1, Math.max(0, Math.round(v * H - 0.5) + dy));
    for (let k = 0; k < 3; k++) acc[k] += albRaw.data[(y * W + x) * 3 + k];
    n++;
  }
  return acc.map((s) => s / n);
}
const joinTris = [];
for (let k = 0; k < keep.length; k += 3) {
  const t = [keep[k], keep[k + 1], keep[k + 2]];
  if (!t.every(inLegs)) continue;
  const cx = (sP[3 * t[0]] + sP[3 * t[1]] + sP[3 * t[2]]) / 3, cy = (sP[3 * t[0] + 1] + sP[3 * t[1] + 1] + sP[3 * t[2] + 1]) / 3;
  const cut = cx < XS ? CUT_R : CUT_L;
  if (cy > cut - 0.002 && cy < cut + 0.05) joinTris.push(t);
}
function closestUV(p) {
  let best = null;
  for (const t of joinTris) {
    const A = t.map((i) => [sP[3 * i], sP[3 * i + 1], sP[3 * i + 2]]);
    const b = closestBary(p, A[0], A[1], A[2]);
    const q = [0, 1, 2].map((k) => A[0][k] * b[0] + A[1][k] * b[1] + A[2][k] * b[2]);
    const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (!best || d < best.d) best = { d, uv: [0, 1].map((k) => sT[2 * t[0] + k] * b[0] + sT[2 * t[1] + k] * b[1] + sT[2 * t[2] + k] * b[2]) };
  }
  return best;
}
function closestBary(p, a, b, c) {
  const sub = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]], dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [1 - v, v, 0]; }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [1 - w, 0, w]; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return [0, 1 - w, w]; }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return [1 - v - w, v, w];
}
const joinCol = new Map();
function joinColour(a) {
  if (joinCol.has(a)) return joinCol.get(a);
  const p = vp[a];
  const cut = p[0] < XS ? CUT_R : CUT_L;
  let w = (p[1] - (cut - JOIN_LO)) / (JOIN_LO - JOIN_HI);
  w = Math.min(1, Math.max(0, w));
  w = w * w * (3 - 2 * w);
  let r = null;
  if (w > 0 && albRaw) {
    const h = closestUV(p);
    if (h && h.d < 0.03) { const s = sampleScan(h.uv[0], h.uv[1]); r = s.map((x, k) => Math.min(1.6, Math.max(0.5, x / limeMean[k]))); }
  }
  const out = { w: r ? w : 0, ratio: r ?? [1, 1, 1] };
  joinCol.set(a, out);
  return out;
}

const nP = [], nN = [], nT = [], nC = [], idx = [];
for (const o of objs) {
  for (const f of o.faces) {
    const pa = f.map(([a]) => vp[a]);
    const e1 = [0, 1, 2].map((k) => pa[1][k] - pa[0][k]), e2 = [0, 1, 2].map((k) => pa[2][k] - pa[0][k]);
    const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]].map(Math.abs);
    const ax = fn[0] >= fn[1] && fn[0] >= fn[2] ? 0 : fn[1] >= fn[2] ? 1 : 2; // the axis the face looks along
    const [ia, ib] = ax === 0 ? [2, 1] : ax === 1 ? [0, 2] : [0, 1];
    for (const [a, b] of f) {
      const p = vp[a];
      nP.push(...p); nN.push(...vn[b]);
      let u, v, c;
      if (o.name === "nail") { u = 492 / 512; v = 20 / 256; c = 1; }
      else if (o.name === "rest") {
        u = 0.5 + Math.min(0.84, (p[ia] - rlo[ia]) / OAK_M) * 0.5; v = 0.18 + Math.min(1, (p[ib] - rlo[ib]) / OAK_M) * 0.8;
        c = 0.6 + 0.4 * vc[a];
      } else {
        u = Math.min(0.995, (p[ia] - lo[ia]) / LIME_M) * 0.5; v = Math.min(0.995, (p[ib] - lo[ib]) / LIME_M);
        c = 0.42 + 0.58 * Math.min(1, vc[a] * 1.05);
      }
      nT.push(u, v);
      let rgb = [c, c, c];
      if (o.name === "body") {
        const j = joinColour(a);
        rgb = j.ratio.map((r) => (c + (1 - c) * j.w) * (1 + (r - 1) * j.w));
      }
      nC.push(...rgb.map((x) => Math.round(Math.min(1, x) * 255)), 255);
      idx.push(nP.length / 3 - 1);
    }
  }
}

async function ktx(png, color) {
  const max = Number(maxA);
  const meta = await sharp(png).metadata();
  const s = Math.min(1, max / Math.max(meta.width, meta.height));
  const w = Math.round(meta.width * s), h = Math.round(meta.height * s);
  const raw = await sharp(png).ensureAlpha().resize(w, h, { fit: "fill" }).raw().toBuffer();
  const opts = color
    ? { isUASTC: false, qualityLevel: 255, compressionLevel: 2, isPerceptual: true, isSetKTX2SRGBTransferFunc: true }
    : { isUASTC: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false, needSupercompression: true, enableRDO: true, rdoQualityLevel: 1, uastcLDRQualityLevel: 1 };
  return encodeToKTX2(new Uint8Array(1), { ...opts, generateMipmap: true, isKTX2File: true, isYFlip: false, imageDecoder: async () => ({ width: w, height: h, data: new Uint8Array(raw) }) });
}
const name = prim.getMaterial().getName() + "_feet";
const ta = doc.createTexture(name + "_albedo").setImage(await ktx(albP, true)).setMimeType("image/ktx2");
const tn = doc.createTexture(name + "_normal").setImage(await ktx(norP, false)).setMimeType("image/ktx2");
const fm = doc.createMaterial(name).setBaseColorTexture(ta).setNormalTexture(tn).setRoughnessFactor(0.72).setMetallicFactor(0);
for (const info of [fm.getBaseColorTextureInfo(), fm.getNormalTextureInfo()]) info.setWrapS(33071).setWrapT(33071);
const buf = prim.getAttribute("POSITION").getBuffer();
const acc = (type, arr, norm = false) => doc.createAccessor().setType(type).setArray(arr).setNormalized(norm).setBuffer(buf);
mesh.addPrimitive(doc.createPrimitive().setMaterial(fm)
  .setAttribute("POSITION", acc("VEC3", new Float32Array(nP))).setAttribute("NORMAL", acc("VEC3", new Float32Array(nN)))
  .setAttribute("TEXCOORD_0", acc("VEC2", new Float32Array(nT))).setAttribute("COLOR_0", acc("VEC4", new Uint8Array(nC), true))
  .setIndices(acc("SCALAR", nP.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx))));
console.log("feet tris", idx.length / 3, "verts", nP.length / 3, "statue tris", keep.length / 3, "total", (idx.length + keep.length) / 3);
await io.write(outP, doc);
console.log("wrote", outP);
