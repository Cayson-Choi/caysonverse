import { afterEach, describe, expect, it, vi } from "vitest";
import { MeshBasicMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, type WebGLRenderer } from "three";

const loaded: string[] = [];
vi.mock("./pbr/pbrLibrary", async (orig) => {
  const real = await orig<typeof import("./pbr/pbrLibrary")>();
  return {
    ...real,
    getPbrKtx2Loader: () => ({
      loadAsync: async (url: string) => {
        loaded.push(url);
        const t = new Texture();
        t.image = { width: url.includes("/2k/") ? 2048 : 1024, height: 1024 };
        return t;
      },
    }),
  };
});

const {
  LAWN,
  LAWN_FLAT_NORMAL,
  LAWN_PARS,
  _activateLawnForTests: activate,
  bindLawnMaterial,
  lawnFallbackOf,
  lawnState,
  lawnUniforms,
  lawnUniformsWith,
  loadLawnMaps,
  unbindLawnMaterial,
} = await import("./lawn");

const gl = { capabilities: { getMaxAnisotropy: () => 16 }, initTexture: () => {} } as unknown as WebGLRenderer;
const maps = () => {
  const albedo = new Texture();
  albedo.name = "lawn_albedo";
  const normal = new Texture();
  normal.name = "lawn_normal";
  normal.image = { width: 1024, height: 1024 };
  return { albedo, normal };
};
const lawn = (name = "LM_grass") => {
  const m = new MeshBasicMaterial({ map: new Texture() });
  m.name = name;
  return m;
};

afterEach(() => activate(null));

describe("lawn: one real lawn scan for the village, the lake, the outer ground and the park", () => {
  it("before the maps are in, a lawn keeps its own texture at its own tile, flat, ungraded (nothing blank, no recompile later)", () => {
    const m = lawn();
    const own = m.map;
    bindLawnMaterial(m, LAWN.fallbackTileM);
    expect(m.map).toBe(own);
    expect((m as unknown as { lawnNormalMap: Texture }).lawnNormalMap).toBe(LAWN_FLAT_NORMAL);
    expect(m.userData.normalMap).toBeNull();
    expect(lawnUniforms.uLawnTile.value).toBe(LAWN.fallbackTileM);
    expect(lawnUniforms.uLawnRelief.value).toBe(0);
    expect(lawnUniforms.uLawnGain.value.toArray()).toEqual([1, 1, 1]);
    expect(lawnUniforms.uLawnNormal.value).toBe(LAWN_FLAT_NORMAL);
    expect(lawnUniforms.uLawnSheen.value).toBe(0); // no mown sheen on the old texture
    m.dispose();
  });

  it("with the maps in, every lawn shows clones of the scan (its real size a tile), graded and with relief; back to its own without them", () => {
    const m = lawn();
    const own = m.map!;
    bindLawnMaterial(m, LAWN.fallbackTileM);
    const mm = maps();
    activate(mm);
    expect(lawnState().active).toBe(true);
    expect(m.map).not.toBe(own);
    expect(m.map!.source).toBe(mm.albedo.source); // a clone: the one upload is shared
    expect(m.map!.repeat.x).toBeCloseTo(LAWN.fallbackTileM / LAWN.tileM, 9);
    const n = (m as unknown as { lawnNormalMap: Texture }).lawnNormalMap;
    expect(n.source).toBe(mm.normal.source);
    expect(m.userData.normalMap).toBe("lawn_normal:1024");
    expect(lawnUniforms.uLawnNormal.value).toBe(mm.normal);
    expect(lawnUniforms.uLawnTile.value).toBe(LAWN.tileM);
    expect(lawnUniforms.uLawnRelief.value).toBe(LAWN.relief);
    expect(lawnUniforms.uLawnGain.value.toArray()).toEqual([...LAWN.gain]);
    expect(lawnUniforms.uLawnSheen.value).toBe(LAWN.sheen);
    // switching back frees the clones and gives the material its own texture back
    const clone = m.map!;
    const freed = vi.fn();
    clone.addEventListener("dispose", freed);
    activate(null);
    expect(m.map).toBe(own);
    expect(freed).toHaveBeenCalledTimes(1);
    expect(lawnUniforms.uLawnSheen.value).toBe(0);
    m.dispose();
  });

  it("a disposed lawn is forgotten with its clones, never its own texture (the model's owner frees that)", () => {
    const m = lawn();
    const own = m.map!;
    bindLawnMaterial(m, 1);
    activate(maps());
    const before = lawnState().bound;
    const seen: string[] = [];
    m.map!.addEventListener("dispose", () => seen.push("albedo clone"));
    (m as unknown as { lawnNormalMap: Texture }).lawnNormalMap.addEventListener("dispose", () => seen.push("normal clone"));
    own.addEventListener("dispose", () => seen.push("own"));
    m.dispose();
    expect(seen.sort()).toEqual(["albedo clone", "normal clone"]);
    expect(lawnState().bound).toBe(before - 1);
  });

  it("unbinding gives the material its own texture back (the village's release frees T_grass, not a clone)", () => {
    const m = lawn();
    const own = m.map!;
    bindLawnMaterial(m, LAWN.fallbackTileM);
    activate(maps());
    expect(lawnFallbackOf(m)).toBe(own);
    unbindLawnMaterial(m);
    expect(m.map).toBe(own);
    expect((m as unknown as { lawnNormalMap: Texture | null }).lawnNormalMap).toBeNull();
    expect(m.userData.normalMap).toBeUndefined();
    // not a lawn any more: its fallback is simply its map, and a new activation leaves it alone
    expect(lawnFallbackOf(m)).toBe(own);
    activate(maps());
    expect(m.map).toBe(own);
  });

  it("the outer ground can take another material's texture as its fallback, and no relief", () => {
    const village = lawn();
    bindLawnMaterial(village, LAWN.fallbackTileM);
    activate(maps());
    const outer = new MeshBasicMaterial();
    bindLawnMaterial(outer, 1, lawnFallbackOf(village), false);
    expect(outer.map!.repeat.x).toBeCloseTo(1 / LAWN.tileM, 9);
    // unlit: no relief, so no normal map on it (the census reads none)
    expect((outer as unknown as { lawnNormalMap: Texture }).lawnNormalMap).toBe(LAWN_FLAT_NORMAL);
    expect(outer.userData.normalMap).toBeNull();
    activate(null);
    expect(outer.map).toBe(village.map);
    outer.dispose();
    village.dispose();
  });

  it("loads the albedo by tier and the 1K normal, configured for the shader; the settled promise is ready for React's use()", async () => {
    loaded.length = 0;
    const p = loadLawnMaps(gl, "2k");
    expect(loadLawnMaps(gl, "2k")).toBe(p);
    const got = await p;
    await Promise.resolve();
    expect((p as unknown as { status: string }).status).toBe("fulfilled");
    expect((p as unknown as { value: unknown }).value).toBe(got);
    expect(loaded.some((u) => u.includes("/2k/grass_albedo"))).toBe(true);
    expect(loaded.some((u) => u.includes("grass_normal"))).toBe(true);
    expect(loaded.some((u) => u.includes("grass_orm"))).toBe(false);
    expect(got!.albedo.colorSpace).toBe(SRGBColorSpace);
    expect(got!.normal!.colorSpace).toBe(NoColorSpace);
    expect(got!.albedo.wrapS).toBe(RepeatWrapping);
    expect(got!.albedo.anisotropy).toBe(16);
    const own = lawnUniformsWith(got!);
    expect(own.uLawnNormal.value).toBe(got!.normal);
    expect(own.uLawnTile.value).toBe(LAWN.tileM);
    expect(own.uLawnRelief.value).toBe(LAWN.relief);
    expect(own.uLawnNormal).not.toBe(lawnUniforms.uLawnNormal);
    expect(own.uLawnSheen.value).toBe(LAWN.sheen);
  });

  it("the light tier (phone) loads only the 1K albedo: no normal download, the flat normal, no relief", async () => {
    loaded.length = 0;
    const got = await loadLawnMaps(gl, "1k");
    expect(loaded.some((u) => u.includes("/1k/grass_albedo"))).toBe(true);
    expect(loaded.some((u) => u.includes("grass_normal"))).toBe(false);
    expect(got!.normal).toBeNull();
    const own = lawnUniformsWith(got!);
    expect(own.uLawnNormal.value).toBe(LAWN_FLAT_NORMAL);
    expect(own.uLawnRelief.value).toBe(0);
    const m = lawn();
    bindLawnMaterial(m, LAWN.fallbackTileM);
    activate(got);
    expect(m.map!.source).toBe(got!.albedo.source);
    expect((m as unknown as { lawnNormalMap: Texture }).lawnNormalMap).toBe(LAWN_FLAT_NORMAL);
    expect(m.userData.normalMap).toBeNull();
    expect(lawnUniforms.uLawnNormal.value).toBe(LAWN_FLAT_NORMAL);
    expect(lawnUniforms.uLawnRelief.value).toBe(0);
    expect(lawnUniforms.uLawnTile.value).toBe(LAWN.tileM);
    m.dispose();
  });

  it("the shader: world-position taps with explicit gradients, variants with a quarter turn, the scan's mean tilt taken off, centred tints", () => {
    expect(LAWN_PARS.trim().startsWith("#ifdef USE_MAP")).toBe(true);
    expect(LAWN_PARS).toContain("textureGrad( map, u, rx, ry )");
    expect(LAWN_PARS).toContain("textureLod( uLawnNormal, vec2( 0.5 ), 16.0 )");
    expect(LAWN_PARS).toContain("t.x - lawnTilt0.x");
    // two taps only inside a band's edge
    expect(LAWN_PARS).toContain("if ( f < 0.27 || f > 0.73 )");
    // every tint is centred on 1: the mean stays the graded green (the neighbours were calibrated against it)
    expect(LAWN_PARS).toMatch(/gvNoise\( w\.xz \* 0\.011 \) \* 0\.6 \+ gvNoise\( w\.xz \* 0\.043 \+ 9\.0 \) \* 0\.4 - 0\.5/);
    expect(LAWN_PARS).toContain("gvNoise( w.xz * 0.14 + 5.1 ) - 0.5");
    expect(LAWN_PARS).toContain("gvNoise( w.xz * 0.31 + 2.3 ) - 0.5");
    // the tufts fade out by the pixel's footprint (no shimmer far off)
    expect(LAWN_PARS).toContain("( 1.0 - smoothstep( 0.12, 0.35, fp ) )");
    expect(LAWN_PARS).toContain("( 1.0 - smoothstep( 0.05, 0.14, fp ) )");
    // the mown swaths' sheen: on flat ground, faded by the footprint, off where a material says LAWN_NO_SHEEN (the park's own passes)
    const sheen = LAWN_PARS.slice(LAWN_PARS.indexOf("#ifndef LAWN_NO_SHEEN"));
    expect(sheen).toContain("lawnAlb *= 1.0 + uLawnSheen * sh * sk * vec3( 1.0, 0.92, 0.7 );");
    expect(sheen.indexOf("uLawnSheen * sh")).toBeLessThan(sheen.indexOf("#endif"));
    expect(sheen).toContain("smoothstep( 0.95, 0.99, abs( ng.y ) ) * ( 1.0 - smoothstep( 0.3, 0.7, fp ) ) * ( 1.0 - 0.7 * smoothstep( 0.3, 0.8, ve.y ) )");
    expect(sheen).toContain("sk *= 0.3 + 0.7 * smoothstep( 0.3, 0.7, gvNoise( w.xz * 0.014 + 4.4 ) );");
    expect(LAWN.sheen).toBeGreaterThan(0);
    expect(LAWN.sheen).toBeLessThanOrEqual(0.25);
    // the slopes blend two side projections by the smooth normal: no seam where a face turns
    expect(LAWN_PARS).toContain("smoothstep( - 0.2, 0.2, ( ax - az ) / max( ax + az, 1e-4 ) )");
    // the tile is the library's measured size for the scan
    expect(LAWN.tileM).toBe(1.4);
  });
});
