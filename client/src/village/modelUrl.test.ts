import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { versionedUrl } from "./modelUrl";
import { ALL_PARK_URLS } from "../land/pbr";
import { BGM_SRC } from "./villageBgm";
import { STAR_CATALOG_URL } from "./sky/starCatalog";
import { SAMPLE_PHOTO_ATLAS, SAMPLE_PHOTO_URL } from "./sampleCubbies";

const SRC = join(import.meta.dirname, "..");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));

describe("files the browser may keep without asking again (client/vercel.json) carry their content in the URL", () => {
  it("every kind of file does", () => {
    for (const u of [...ALL_PARK_URLS, BGM_SRC, STAR_CATALOG_URL, SAMPLE_PHOTO_ATLAS.url, SAMPLE_PHOTO_URL, versionedUrl("/models/village/village.glb"), versionedUrl("/models/village/houses/house_textures.json"), versionedUrl("/textures/houses/hi/T_h_stone.webp")])
      expect(u).toMatch(/\?v=[0-9a-f]{10}$/);
  });
  it("a version is only ever put on by a content hash: no hand-written ?v= in the code", () => {
    for (const f of files(SRC).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))) expect(readFileSync(f, "utf8"), f).not.toMatch(/["'`?&]v=[0-9a-z]/i);
  });
  it("only versioned and hashed addresses are kept long", () => {
    const { headers } = JSON.parse(readFileSync(join(SRC, "..", "vercel.json"), "utf8")) as { headers: { source: string; has?: { type: string; key: string }[] }[] };
    for (const h of headers) expect(h.source.startsWith("/assets/") || h.has?.some((x) => x.type === "query" && x.key === "v"), h.source).toBe(true);
  });
});
