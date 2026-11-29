// Crucifix feet (fix/church-1129): the antique scan lost its feet at the ankles. Cut the broken stubs out of the statue's
// primitive and add a second primitive with the modelled feet, nail and footrest (feet.py OBJ, gltf frame).
// Its material shares the statue's albedo + ORM (no normal map: the carved relief of elsewhere would not fit the feet):
// feet -> a clean patch of the corpus's own limewood (largest inscribed square of a corpus UV island, at the legs' texel
// density), footrest -> a patch of the cross's oak; COLOR_0 = the feet's dirt (cavity) shade, the nail's iron.
//   node merge.mjs <in.glb> <feet.obj> <out.glb> [cutR=0.43] [cutL=0.465]
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { readFileSync } from "node:fs";
const [, , inP, objP, outP, cR = "0.43", cL = "0.465"] = process.argv;
const CUT_R = Number(cR), CUT_L = Number(cL), XS = 0.012;
const TINT = (process.env.TINT || "1,1,1").split(",").map(Number);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inP);
const mesh = doc.getRoot().listMeshes()[0];
const prim = mesh.listPrimitives()[0];
const mat = prim.getMaterial();
const P = prim.getAttribute("POSITION").getArray(), T = prim.getAttribute("TEXCOORD_0").getArray();
const I = prim.getIndices().getArray();
const nV = P.length / 3;

// 1) the ankle stubs out
const low = (i) => { const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2]; return -z < 0.080 && Math.abs(x) < 0.12 && y < (x < XS ? CUT_R : CUT_L); };
const keep = [];
for (let t = 0; t < I.length; t += 3) if (!(low(I[t]) && low(I[t + 1]) && low(I[t + 2]))) keep.push(I[t], I[t + 1], I[t + 2]);
console.log("cut tris", (I.length - keep.length) / 3);
prim.getIndices().setArray(new Uint16Array(keep));

// 2) UV islands (shared vertex indices), rasterised to find the largest clean square
const par = new Int32Array(nV).map((_, i) => i);
const find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
for (let t = 0; t < keep.length; t += 3) { par[find(keep[t])] = find(keep[t + 1]); par[find(keep[t + 1])] = find(keep[t + 2]); }
const R = 1024;
function bestSquare(pred) {
  const ok = new Map();
  for (let i = 0; i < nV; i++) { const r = find(i); ok.set(r, (ok.get(r) ?? true) && pred(P[3 * i], P[3 * i + 1], P[3 * i + 2])); }
  const mask = new Int32Array(R * R).fill(-1);
  for (let t = 0; t < keep.length; t += 3) {
    const isl = find(keep[t]);
    if (!ok.get(isl)) continue;
    const pts = [0, 1, 2].map((k) => [T[2 * keep[t + k]] * R, T[2 * keep[t + k] + 1] * R]);
    const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))), x1 = Math.min(R - 1, Math.ceil(Math.max(...pts.map((p) => p[0]))));
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))), y1 = Math.min(R - 1, Math.ceil(Math.max(...pts.map((p) => p[1]))));
    const [a, b, c] = pts;
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(d) < 1e-12) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const l1 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / d, l2 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / d;
      if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) mask[y * R + x] = isl;
    }
  }
  const dp = new Int32Array(R * R);
  let best = { s: 0, x: 0, y: 0 };
  for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) {
    const m = mask[y * R + x];
    if (m < 0) continue;
    const same = (xx, yy) => xx >= 0 && yy >= 0 && mask[yy * R + xx] === m;
    const s = 1 + Math.min(same(x - 1, y) ? dp[y * R + x - 1] : 0, same(x, y - 1) ? dp[(y - 1) * R + x] : 0, same(x - 1, y - 1) ? dp[(y - 1) * R + x - 1] : 0);
    dp[y * R + x] = s;
    if (s > best.s) best = { s, x, y };
  }
  return { cu: (best.x + 1 - best.s / 2) / R, cv: (best.y + 1 - best.s / 2) / R, r: Math.max(0, best.s - 2) / 2 / R };
}
// texel density of the shins (UV per metre)
let du = 0, dm = 0;
for (let t = 0; t < keep.length; t += 3) {
  const a = keep[t], b = keep[t + 1];
  const y = P[3 * a + 1];
  if (y < 0.48 || y > 0.75 || -P[3 * a + 2] > 0.08) continue;
  if (find(a) !== find(b)) continue;
  dm += Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
  du += Math.hypot(T[2 * a] - T[2 * b], T[2 * a + 1] - T[2 * b + 1]);
}
const density = du / dm;
const skin = bestSquare((x, y, z) => z > -0.07 && y > 0.45 && y < 1.55 && Math.abs(x) < 0.3);
const wood = bestSquare((x, y, z) => z < -0.084 && Math.abs(x) < 0.2);
console.log("density uv/m", density.toFixed(3), "skin", JSON.stringify(skin), "wood", JSON.stringify(wood));

// 3) the OBJ (Y up, the GLB's frame); "v x y z [r g b]"
const objs = [];
let cur = null;
const vp = [], vc = [], vn = [];
for (const line of readFileSync(objP, "utf8").split(/\r?\n/)) {
  const s = line.trim().split(/\s+/);
  if (s[0] === "o") { cur = { name: s[1], faces: [] }; objs.push(cur); }
  else if (s[0] === "v") { vp.push(s.slice(1, 4).map(Number)); vc.push(s.length >= 7 ? s.slice(4, 7).map(Number) : [1, 1, 1]); }
  else if (s[0] === "vn") vn.push(s.slice(1, 4).map(Number));
  else if (s[0] === "f") cur.faces.push(s.slice(1).map((c) => { const [a, , b] = c.split("/"); return [Number(a) - 1, Number(b) - 1]; }));
}
const nP = [], nN = [], nT = [], nC = [], idx = [];
for (const o of objs) {
  const pt = o.name === "rest" ? wood : skin;
  const vs = o.faces.flat().map(([a]) => vp[a]);
  const x0 = Math.min(...vs.map((v) => v[0])), x1 = Math.max(...vs.map((v) => v[0])), y0 = Math.min(...vs.map((v) => v[1])), y1 = Math.max(...vs.map((v) => v[1]));
  const ext = Math.max(x1 - x0, y1 - y0, 1e-3) * 1.15;
  const S = Math.min(density, (2 * pt.r) / ext);
  console.log(o.name, "faces", o.faces.length, "uv/m", S.toFixed(3), "(legs " + density.toFixed(3) + ")");
  const map = new Map();
  for (const f of o.faces) {
    for (const [a, b] of f) {
      const key = a + "/" + b;
      if (!map.has(key)) {
        const p = vp[a], n = vn[b];
        map.set(key, nP.length / 3);
        nP.push(...p);
        nN.push(...n);
        nT.push(pt.cu + (p[0] - (x0 + x1) / 2 + (p[2] - 0.0) * 0.15) * S, pt.cv - (p[1] - (y0 + y1) / 2) * S);
        let c;
        if (o.name === "nail") c = [0.16, 0.15, 0.15];
        else if (o.name === "rest") c = [1, 1, 1];
        else { const d = 0.5 + 0.5 * Math.min(1, vc[a][0] * 1.15); c = TINT.map((k) => k * d); }
        nC.push(...c.map((k) => Math.round(Math.max(0, Math.min(1, k)) * 255)), 255);
      }
      idx.push(map.get(key));
    }
  }
}
const buf = prim.getAttribute("POSITION").getBuffer();
const acc = (type, arr, norm = false) => doc.createAccessor().setType(type).setArray(arr).setNormalized(norm).setBuffer(buf);
const fm = doc.createMaterial(mat.getName() + "_feet")
  .setBaseColorFactor(mat.getBaseColorFactor()).setRoughnessFactor(mat.getRoughnessFactor()).setMetallicFactor(mat.getMetallicFactor())
  .setBaseColorTexture(mat.getBaseColorTexture()).setMetallicRoughnessTexture(mat.getMetallicRoughnessTexture())
  .setOcclusionTexture(mat.getOcclusionTexture());
const fp = doc.createPrimitive().setMaterial(fm)
  .setAttribute("POSITION", acc("VEC3", new Float32Array(nP))).setAttribute("NORMAL", acc("VEC3", new Float32Array(nN)))
  .setAttribute("TEXCOORD_0", acc("VEC2", new Float32Array(nT))).setAttribute("COLOR_0", acc("VEC4", new Uint8Array(nC), true))
  .setIndices(acc("SCALAR", new Uint16Array(idx)));
mesh.addPrimitive(fp);
console.log("feet prim tris", idx.length / 3, "statue tris", keep.length / 3, "total", (idx.length + keep.length) / 3);
await io.write(outP, doc);
console.log("wrote", outP);
