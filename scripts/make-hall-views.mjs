// 추모관 창밖 풍경 (2026-11-29): e2e/hall-window-pano.mjs가 진짜 마을에서 찍은 PNG(hall_<id>_<day|night>.png, 2048 x 1440)를
// client/public/models/village/hall_view_<id>_<day|night>.webp (PC) 와 _1k.webp (폰, 1024 x 720)로 바꾼다 (hallWindowViews.ts hallViewUrl).
//   node scripts/make-hall-views.mjs <png 폴더>
import { join } from "node:path";
import sharp from "sharp";

const src = process.argv[2];
if (!src) throw new Error("usage: node scripts/make-hall-views.mjs <folder with hall_<id>_<time>.png>");
const out = join(import.meta.dirname, "..", "client", "public", "models", "village");
for (const id of ["west", "door"]) {
  for (const time of ["day", "night"]) {
    const png = join(src, `hall_${id}_${time}.png`);
    for (const [suffix, width, quality] of [["", 2048, 84], ["_1k", 1024, 86]]) {
      const file = join(out, `hall_view_${id}_${time}${suffix}.webp`);
      const info = await sharp(png).resize(width, Math.round((width * 1440) / 2048), { kernel: "lanczos3" }).webp({ quality, effort: 6 }).toFile(file);
      console.log(file, info.width, info.height, info.size);
    }
  }
}
