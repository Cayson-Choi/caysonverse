/**
 * Pack the UASTC KTX2 files' Zstd levels as hard as Zstd goes (the encoder's own setting is a fast one): the same texture blocks, byte
 * for byte, in a smaller file, so nothing looks any different. Every level is unpacked again and compared before a file is written. A file
 * that does not get smaller is left alone. Updates the sizes and hashes in pbrManifest.generated.ts.
 *   node scripts/repack-ktx2.mjs [--check]
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";

const ROOT = join(import.meta.dirname, "..");
const PUBLIC = join(ROOT, "client", "public");
const MANIFEST = join(ROOT, "client", "src", "village", "pbr", "pbrManifest.generated.ts");
const CHECK = process.argv.includes("--check");
const md5 = (b) => createHash("md5").update(b).digest("hex").slice(0, 10);
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

/** KTX 2.0: 12-byte id, header to 80, the level index (24 bytes a level: offset, length, unpacked length), DFD / KVD, then the levels, smallest first. */
export function repack(buf) {
  if (buf.readUInt32LE(44) !== 2) return null; // not Zstd (ETC1S files are BasisLZ)
  const n = Math.max(1, buf.readUInt32LE(40));
  const levels = Array.from({ length: n }, (_, i) => {
    const o = 80 + i * 24;
    const at = Number(buf.readBigUInt64LE(o));
    return zstdDecompressSync(buf.subarray(at, at + Number(buf.readBigUInt64LE(o + 8))));
  });
  const packed = levels.map((raw) => zstdCompressSync(raw, { pledgedSrcSize: raw.length, params: { [constants.ZSTD_c_compressionLevel]: 22, [constants.ZSTD_c_contentSizeFlag]: 1 } }));
  const first = Math.min(...levels.map((_, i) => Number(buf.readBigUInt64LE(80 + i * 24))));
  const head = Buffer.from(buf.subarray(0, first));
  const parts = [head];
  let at = first;
  for (let i = n - 1; i >= 0; i--) {
    const o = 80 + i * 24;
    head.writeBigUInt64LE(BigInt(at), o);
    head.writeBigUInt64LE(BigInt(packed[i].length), o + 8);
    head.writeBigUInt64LE(BigInt(levels[i].length), o + 16);
    parts.push(packed[i]);
    at += packed[i].length;
  }
  const out = Buffer.concat(parts);
  for (let i = 0; i < n; i++) {
    const o = 80 + i * 24;
    const a = Number(out.readBigUInt64LE(o));
    if (!zstdDecompressSync(out.subarray(a, a + Number(out.readBigUInt64LE(o + 8)))).equals(levels[i])) throw new Error(`level ${i} differs`);
  }
  return out;
}

let before = 0;
let after = 0;
let files = 0;
let manifest = readFileSync(MANIFEST, "utf8");
for (const f of walk(PUBLIC).filter((f) => f.endsWith(".ktx2"))) {
  const buf = readFileSync(f);
  const out = repack(buf);
  if (!out || out.length >= buf.length) continue;
  files++;
  before += buf.length;
  after += out.length;
  if (CHECK) continue;
  writeFileSync(f, out);
  if (relative(PUBLIC, f).split(sep).join("/").startsWith("textures/pbr/")) {
    const was = new RegExp(`("bytes": )${buf.length}(,\\s*"hash": )"${md5(buf)}"`);
    if (!was.test(manifest)) throw new Error(`${f}: not in the manifest`);
    manifest = manifest.replace(was, `$1${out.length}$2"${md5(out)}"`);
  }
}
if (!CHECK) writeFileSync(MANIFEST, manifest);
console.log(`${files} files, ${(before / 1e6).toFixed(1)} MB -> ${(after / 1e6).toFixed(1)} MB`);
