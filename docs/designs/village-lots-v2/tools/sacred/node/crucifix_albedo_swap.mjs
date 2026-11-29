// node crucifix_albedo_swap.mjs <in.glb> <png (glTF orientation: row 0 = v 0)> <out.glb> <texNameSuffix>
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import sharp from "sharp";
import { encodeToKTX2 } from "ktx2-encoder";
const [, , inP, png, outP, suffix] = process.argv;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inP);
const tex = doc.getRoot().listTextures().find((t) => t.getName().endsWith(suffix));
const [w, h] = tex.getSize();
const raw = await sharp(png).ensureAlpha().resize(w, h, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
const ktx = await encodeToKTX2(new Uint8Array(1), {
  isUASTC: false, qualityLevel: 255, compressionLevel: 2, isPerceptual: true, isSetKTX2SRGBTransferFunc: true,
  generateMipmap: true, isKTX2File: true, isYFlip: false,
  imageDecoder: async () => ({ width: w, height: h, data: new Uint8Array(raw) }),
});
tex.setImage(ktx).setMimeType("image/ktx2");
await io.write(outP, doc);
console.log("wrote", outP, w, h, ktx.length);
