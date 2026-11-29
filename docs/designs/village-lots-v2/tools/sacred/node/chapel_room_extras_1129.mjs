// The 성당 room GLBs' asset.extras.sacred (JSON chunk only; the binary chunk is untouched):
// the crucifix's new triangle counts, the grisaille lancets' own (bar-free) glass file.
//   node patchroom.mjs <room.glb>...
import { readFileSync, writeFileSync } from "node:fs";
for (const f of process.argv.slice(2)) {
  const b = readFileSync(f);
  const jsonLen = b.readUInt32LE(12);
  if (b.readUInt32LE(16) !== 0x4e4f534a) throw new Error("no JSON chunk");
  const j = JSON.parse(b.subarray(20, 20 + jsonLen).toString("utf8"));
  const rest = b.subarray(20 + jsonLen);
  let n = 0;
  for (const s of j.asset.extras.sacred) {
    if (s.node === "lotstatue__lot_chapel_nave_crucifix") {
      s.triangles = { pc: 25303, phone: 6138 };
      s.what = "십자고상 (carved crucifix, real scan; its lost feet re-carved 2026-11-29) on the apse wall above the tabernacle";
      n++;
    }
    if (/^lotglass__lot_chapel_nave_(grisaille_n\d|apse_\d)$/.test(s.node) && /glass_church_clear/.test(s.file)) {
      s.file = "lots/sacred/lotglass__lot_chapel_nave_glass_grisaille.glb";
      s.phoneFile = "lots/sacred/lotglass__lot_chapel_nave_glass_grisaille_phone.glb";
      s.what = s.what + " (its own copy: the source photo's saddle bars retouched out, 2026-11-29)";
      n++;
    }
  }
  let txt = JSON.stringify(j);
  while (Buffer.byteLength(txt) % 4) txt += " ";
  const jb = Buffer.from(txt, "utf8");
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + jb.length + rest.length, 8);
  head.writeUInt32LE(jb.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  writeFileSync(f, Buffer.concat([head, jb, rest]));
  console.log(f, "entries changed", n);
}
