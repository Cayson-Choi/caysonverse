import { afterEach, describe, expect, it, vi } from "vitest";
import { MeshBasicMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture, type WebGLRenderer } from "three";

const loaded: string[] = [];
/** Files whose load fails (a part of their url). */
const failing: string[] = [];
vi.mock("./pbr/pbrLibrary", async (orig) => {
  const real = await orig<typeof import("./pbr/pbrLibrary")>();
  return {
    ...real,
    getPbrKtx2Loader: () => ({
      loadAsync: async (url: string) => {
        loaded.push(url);
        if (failing.some((f) => url.includes(f))) throw new Error(`404 (test): ${url}`);
        const t = new Texture();
        t.image = { width: url.includes("/2k/") ? 2048 : 1024, height: 1024 };
        return t;
      },
    }),
  };
});

const {
  LAWN,
  LAWN_DEFINES,
  LAWN_FLAT_NORMAL,
  LAWN_LIGHT_DEFINES,
  LAWN_PARS,
  _activateLawnForTests: activate,
  bindLawnMaterial,
  lawnDefines,
  lawnFallbackOf,
  lawnIsLight,
  lawnKey,
  lawnState,
  lawnUniforms,
  lawnUniformsWith,
  loadLawnMaps,
  setLawnLight,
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
    expect(lawnUniforms.uLawnFar.value).toBe(0); // nor the far grain
    m.dispose();
  });

  it("with the maps in, every lawn wears the scan's own maps (one upload, never a clone's), graded and with relief; back to its own without them", () => {
    const m = lawn();
    const own = m.map!;
    bindLawnMaterial(m, LAWN.fallbackTileM);
    const mm = maps();
    const versions = [mm.albedo.version, mm.albedo.source.version, mm.normal.version];
    activate(mm);
    expect(lawnState().active).toBe(true);
    // review 2026-12-04: a clone a material bumped the shared picture's version (the 2K albedo uploaded again at every dress)
    expect(m.map).toBe(mm.albedo);
    expect([mm.albedo.version, mm.albedo.source.version, mm.normal.version]).toEqual(versions);
    // the census's density (the scan's real size on the mesh's uv) rides beside it; the shared map's own repeat is untouched
    expect(m.userData.mapRepeat).toBeCloseTo(LAWN.fallbackTileM / LAWN.tileM, 9);
    expect(mm.albedo.repeat.x).toBe(1);
    const n = (m as unknown as { lawnNormalMap: Texture }).lawnNormalMap;
    expect(n).toBe(mm.normal);
    expect(m.userData.normalMap).toBe("lawn_normal:1024");
    expect(lawnUniforms.uLawnNormal.value).toBe(mm.normal);
    expect(lawnUniforms.uLawnTile.value).toBe(LAWN.tileM);
    expect(lawnUniforms.uLawnRelief.value).toBe(LAWN.relief);
    expect(lawnUniforms.uLawnGain.value.toArray()).toEqual([...LAWN.gain]);
    expect(lawnUniforms.uLawnSheen.value).toBe(LAWN.sheen);
    expect(lawnUniforms.uLawnFar.value).toBe(LAWN.far);
    // switching back gives the material its own texture back; the lawn's maps stay (shared: their tier frees them)
    const freed = vi.fn();
    mm.albedo.addEventListener("dispose", freed);
    mm.normal.addEventListener("dispose", freed);
    activate(null);
    expect(m.map).toBe(own);
    expect(m.userData.mapRepeat).toBeUndefined();
    expect(freed).not.toHaveBeenCalled();
    expect(lawnUniforms.uLawnSheen.value).toBe(0);
    expect(lawnUniforms.uLawnFar.value).toBe(0);
    m.dispose();
  });

  it("a disposed lawn is forgotten; it frees no texture (the lawn's maps are shared, its own is the model owner's)", () => {
    const m = lawn();
    const own = m.map!;
    bindLawnMaterial(m, 1);
    const mm = maps();
    activate(mm);
    const before = lawnState().bound;
    const seen: string[] = [];
    mm.albedo.addEventListener("dispose", () => seen.push("albedo"));
    mm.normal.addEventListener("dispose", () => seen.push("normal"));
    own.addEventListener("dispose", () => seen.push("own"));
    m.dispose();
    expect(seen).toEqual([]);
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
    const mm = maps();
    activate(mm);
    const outer = new MeshBasicMaterial();
    bindLawnMaterial(outer, 1, lawnFallbackOf(village), false);
    expect(outer.map).toBe(mm.albedo);
    expect(outer.userData.mapRepeat).toBeCloseTo(1 / LAWN.tileM, 9);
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
    expect(own.uLawnFar.value).toBe(LAWN.far);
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
    expect(m.map).toBe(got!.albedo);
    expect((m as unknown as { lawnNormalMap: Texture }).lawnNormalMap).toBe(LAWN_FLAT_NORMAL);
    expect(m.userData.normalMap).toBeNull();
    expect(lawnUniforms.uLawnNormal.value).toBe(LAWN_FLAT_NORMAL);
    expect(lawnUniforms.uLawnRelief.value).toBe(0);
    expect(lawnUniforms.uLawnTile.value).toBe(LAWN.tileM);
    m.dispose();
  });

  it("a failed load stays settled to null for the visit (one fetch, not one a render: the park never suspends again and again); tried again outside a render", async () => {
    // a fresh module: the tiers' loads above are cached
    vi.resetModules();
    const L = await import("./lawn");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    loaded.length = 0;
    failing.push("/1k/grass_albedo");
    const count = () => loaded.filter((u) => u.includes("/1k/grass_albedo")).length;
    const p = L.loadLawnMaps(gl, "1k") as Promise<unknown> & { status?: string; value?: unknown };
    expect(await p).toBeNull();
    await Promise.resolve();
    // settled: React's use() reads null at once (the plain lawn), no suspense
    expect(p.status).toBe("fulfilled");
    expect(p.value).toBeNull();
    // a render asking again gets the very same promise, no new fetch
    for (let i = 0; i < 5; i++) expect(L.loadLawnMaps(gl, "1k")).toBe(p);
    expect(count()).toBe(1);
    // the visit's end (ParkWorld's unmount) or the village's ensureLawn lets the next ask try again
    failing.length = 0;
    L.retryFailedLawnMaps("1k");
    const q = L.loadLawnMaps(gl, "1k");
    expect(q).not.toBe(p);
    expect((await q)!.albedo).toBeInstanceOf(Texture);
    expect(count()).toBe(2);
    // a load that worked is never forgotten
    L.retryFailedLawnMaps("1k");
    expect(L.loadLawnMaps(gl, "1k")).toBe(q);
    // nor one still on its way
    failing.push("/2k/grass_albedo");
    const r = L.loadLawnMaps(gl, "2k");
    L.retryFailedLawnMaps("2k");
    expect(L.loadLawnMaps(gl, "2k")).toBe(r);
    expect(await r).toBeNull();
    failing.length = 0;
    // the village's ensureLawn retries a failed tier itself (outside a render) and puts the maps on
    const m = new MeshBasicMaterial({ map: new Texture() });
    L.bindLawnMaterial(m, LAWN.fallbackTileM);
    const got = await L.ensureLawn(gl, "2k");
    expect(got).not.toBeNull();
    expect(m.map).toBe(got!.albedo);
    L._activateLawnForTests(null);
    m.dispose();
    warn.mockRestore();
  });

  it("a quality switch frees the old tier's maps once the new tier's are on every lawn; a switch back loads them again", async () => {
    vi.resetModules();
    const L = await import("./lawn");
    const rich = (await L.loadLawnMaps(gl, "2k"))!;
    const m = new MeshBasicMaterial({ map: new Texture() });
    L.bindLawnMaterial(m, LAWN.fallbackTileM);
    L._activateLawnForTests(rich);
    const freed: string[] = [];
    rich.albedo.addEventListener("dispose", () => freed.push("2k albedo"));
    rich.normal!.addEventListener("dispose", () => freed.push("2k normal"));
    const lite = (await L.loadLawnMaps(gl, "1k"))!;
    lite.albedo.addEventListener("dispose", () => freed.push("1k albedo"));
    // loaded is not yet worn: nothing freed
    expect(freed).toEqual([]);
    L._activateLawnForTests(lite);
    expect(m.map).toBe(lite.albedo);
    expect(freed.sort()).toEqual(["2k albedo", "2k normal"]);
    // the caches let go of them: the rich tier's files are fetched again on a switch back
    loaded.length = 0;
    const again = (await L.loadLawnMaps(gl, "2k"))!;
    expect(again).not.toBe(rich);
    expect(loaded.some((u) => u.includes("/2k/grass_albedo"))).toBe(true);
    expect(loaded.some((u) => u.includes("grass_normal"))).toBe(true);
    L._activateLawnForTests(again);
    expect(m.map).toBe(again.albedo);
    expect(freed).toContain("1k albedo");
    // the same maps again (an idempotent switch) free nothing
    freed.length = 0;
    L._activateLawnForTests(again);
    L._activateLawnForTests(null);
    expect(freed).toEqual([]);
    m.dispose();
  });

  it("a switch never frees maps 케이슨랜드's lawn still draws; the last let-go frees them; a load the gone village asked for is not put on", async () => {
    vi.resetModules();
    const L = await import("./lawn");
    const m = new MeshBasicMaterial({ map: new Texture() });
    L.bindLawnMaterial(m, LAWN.fallbackTileM);
    // the village on low: the 1K maps on its lawns, and the park's own lawn drawing them too
    const lite = (await L.loadLawnMaps(gl, "1k"))!;
    L._activateLawnForTests(lite);
    const freed: string[] = [];
    lite.albedo.addEventListener("dispose", () => freed.push("1k albedo"));
    const letGo = L.holdLawnMaps(lite);
    // the 2K tier goes on the lawns: the 1K albedo stays (the park draws it), and so does its cache (no new fetch, no suspense)
    const rich = (await L.loadLawnMaps(gl, "2k"))!;
    L._activateLawnForTests(rich);
    expect(m.map).toBe(rich.albedo);
    expect(freed).toEqual([]);
    expect(L.loadLawnMaps(gl, "1k")).toBe(L.loadLawnMaps(gl, "1k"));
    expect(await L.loadLawnMaps(gl, "1k")).toBe(lite);
    // the visit ends: now it goes (twice is once)
    letGo();
    letGo();
    expect(freed).toEqual(["1k albedo"]);
    // held, retired, then the lawns' again before the let-go: kept
    const lite2 = (await L.loadLawnMaps(gl, "1k"))!;
    expect(lite2).not.toBe(lite);
    lite2.albedo.addEventListener("dispose", () => freed.push("1k albedo again"));
    const letGo2 = L.holdLawnMaps(lite2);
    L._activateLawnForTests(lite2);
    const rich2 = (await L.loadLawnMaps(gl, "2k"))!;
    L._activateLawnForTests(rich2);
    L._activateLawnForTests(lite2);
    letGo2();
    expect(freed).toEqual(["1k albedo"]);
    expect(m.map).toBe(lite2.albedo);
    // the review's case: the village asks for 2K and is gone (into the park) before it arrives: the lawns keep 1K, nothing is freed
    vi.resetModules();
    const L2 = await import("./lawn");
    const m2 = new MeshBasicMaterial({ map: new Texture() });
    L2.bindLawnMaterial(m2, LAWN.fallbackTileM);
    const low = (await L2.ensureLawn(gl, "1k"))!;
    expect(m2.map).toBe(low.albedo);
    const gone: string[] = [];
    low.albedo.addEventListener("dispose", () => gone.push("1k albedo"));
    const late = L2.ensureLawn(gl, "2k");
    L2.forgetLawnWish("2k");
    expect(await late).not.toBeNull();
    expect(m2.map).toBe(low.albedo);
    expect(gone).toEqual([]);
    // a forget for another tier changes nothing: the village back on 2K puts it on
    L2.forgetLawnWish("1k");
    const back = (await L2.ensureLawn(gl, "2k"))!;
    expect(m2.map).toBe(back.albedo);
    L2._activateLawnForTests(null);
    L._activateLawnForTests(null);
    m.dispose();
    m2.dispose();
  });

  // the quality in force (the player's setting: high = the 2K tier, low = 1K), as a fresh lawn module after vi.resetModules() reads it
  // (set at once: a load in flight must not land between the switch and the next step)
  const qualitySetter = async () => {
    const { useSettingsStore } = await import("../stores/settingsStore");
    return (graphics: "high" | "low") => useSettingsStore.getState().update({ graphics });
  };
  const freedOf = (maps: { albedo: Texture; normal: Texture | null }, into: string[], name: string) => {
    maps.albedo.addEventListener("dispose", () => into.push(`${name} albedo`));
    maps.normal?.addEventListener("dispose", () => into.push(`${name} normal`));
  };

  it("maps the quality in force will want are kept for the village's return: a 2K switch in the park, a 2K load landing while it is away", async () => {
    // review 2026-12-05: the village on 1K, a switch to 2K in 케이슨랜드, back to the village: the park's let-go (before the village's
    // ensureLawn) freed the 2K maps, and the village fetched, transcoded and uploaded them again (1K on the lawns meanwhile)
    vi.resetModules();
    const L = await import("./lawn");
    let quality = await qualitySetter();
    quality("low");
    const m = new MeshBasicMaterial({ map: new Texture() });
    L.bindLawnMaterial(m, LAWN.fallbackTileM);
    const low = (await L.ensureLawn(gl, "1k"))!;
    const freed: string[] = [];
    freedOf(low, freed, "1k");
    L.forgetLawnWish("1k"); // into the park: the village unmounts
    const letGoLow = L.holdLawnMaps((await L.loadLawnMaps(gl, "1k"))!);
    quality("high"); // the switch in the park: its lawn takes 2K, lets go of 1K (the lawns' still: kept)
    const rich = (await L.loadLawnMaps(gl, "2k"))!;
    freedOf(rich, freed, "2k");
    const letGoRich = L.holdLawnMaps(rich);
    letGoLow();
    expect(freed).toEqual([]);
    // back to the village: the park's let-go first, then the village's ensureLawn: the same maps, no new fetch, on at once
    letGoRich();
    expect(freed).toEqual([]);
    loaded.length = 0;
    const back = L.ensureLawn(gl, "2k");
    expect(await back).toBe(rich);
    expect(loaded).toEqual([]);
    expect(m.map).toBe(rich.albedo);
    expect(freed.sort()).toEqual(["1k albedo"]); // the old tier goes as the new is on
    // the village gone to the hall (or a house) while its 2K load is on the way: kept for its return, not put on
    vi.resetModules();
    const H = await import("./lawn");
    quality = await qualitySetter();
    quality("high");
    const m2 = new MeshBasicMaterial({ map: new Texture() });
    H.bindLawnMaterial(m2, LAWN.fallbackTileM);
    const fallback = m2.map;
    const late = H.ensureLawn(gl, "2k");
    H.forgetLawnWish("2k");
    const came = (await late)!;
    const lateFreed: string[] = [];
    freedOf(came, lateFreed, "2k");
    expect(m2.map).toBe(fallback);
    loaded.length = 0;
    expect((await H.ensureLawn(gl, "2k"))!).toBe(came);
    expect(loaded).toEqual([]);
    expect(m2.map).toBe(came.albedo);
    expect(lateFreed).toEqual([]);
    L._activateLawnForTests(null);
    H._activateLawnForTests(null);
    m.dispose();
    m2.dispose();
  });

  it("maps nobody wears, holds or will want are let go: a load for a quality no longer in force, the park's own after a switch there", async () => {
    // review 2026-12-04 (a): the village gone while its 2K load is on the way, and the quality back to 1K: left in the caches for good
    vi.resetModules();
    const L = await import("./lawn");
    let quality = await qualitySetter();
    quality("low");
    const m = new MeshBasicMaterial({ map: new Texture() });
    L.bindLawnMaterial(m, LAWN.fallbackTileM);
    const low = (await L.ensureLawn(gl, "1k"))!;
    const freed: string[] = [];
    freedOf(low, freed, "1k");
    quality("high");
    L.forgetLawnWish("1k");
    const late = L.ensureLawn(gl, "2k");
    // straight into the park, which asks for the same load (review 2026-12-05: that ask kept it for good), and back to low there before
    // it came: the park takes 1K again
    L.forgetLawnWish("2k");
    const parkAsked = L.loadLawnMaps(gl, "2k");
    quality("low");
    const disposed = vi.spyOn(Texture.prototype, "dispose");
    const stray = (await late)!;
    expect(await parkAsked).toBe(stray);
    expect(m.map).toBe(low.albedo);
    expect(disposed.mock.contexts).toContain(stray.albedo);
    expect(disposed.mock.contexts).toContain(stray.normal);
    disposed.mockRestore();
    // the caches let go of them: the next ask fetches again
    loaded.length = 0;
    const again = (await L.loadLawnMaps(gl, "2k"))!;
    expect(again).not.toBe(stray);
    expect(loaded.some((u) => u.includes("/2k/grass_albedo"))).toBe(true);
    expect(freed).toEqual([]); // the lawns' own stay
    // (b) the park's own 2K maps after a switch to low there: never the lawns', freed at the let-go (7 MB of GPU)
    const own: string[] = [];
    freedOf(again, own, "2k");
    const letGo = L.holdLawnMaps(again);
    expect(own).toEqual([]);
    letGo();
    expect(own.sort()).toEqual(["2k albedo", "2k normal"]);
    // a load kept while its quality was in force goes once the quality changes: the village's next switch lets it go
    vi.resetModules();
    const H = await import("./lawn");
    quality = await qualitySetter();
    quality("high");
    const m2 = new MeshBasicMaterial({ map: new Texture() });
    H.bindLawnMaterial(m2, LAWN.fallbackTileM);
    const kept = H.ensureLawn(gl, "2k");
    H.forgetLawnWish("2k");
    const k = (await kept)!;
    const keptFreed: string[] = [];
    freedOf(k, keptFreed, "2k");
    expect(keptFreed).toEqual([]);
    quality("low");
    const lite = (await H.ensureLawn(gl, "1k"))!;
    expect(m2.map).toBe(lite.albedo);
    expect(keptFreed.sort()).toEqual(["2k albedo", "2k normal"]);
    // the lawns' own maps are never freed by a let-go
    const worn: string[] = [];
    freedOf(lite, worn, "1k");
    H.holdLawnMaps(lite)();
    expect(worn).toEqual([]);
    L._activateLawnForTests(null);
    H._activateLawnForTests(null);
    m.dispose();
    m2.dispose();
  });

  it("the light tier's lawn (phones): its own defines and program key; a switch recompiles every bound lawn, once", () => {
    const m = lawn();
    bindLawnMaterial(m, LAWN.fallbackTileM);
    setLawnLight(false);
    expect(lawnIsLight()).toBe(false);
    expect(lawnDefines()).toBe(LAWN_DEFINES);
    expect(lawnKey()).toBe("");
    const v = m.version;
    setLawnLight(true);
    expect(lawnIsLight()).toBe(true);
    expect(lawnDefines()).toBe(LAWN_LIGHT_DEFINES);
    expect(lawnDefines()).toContain("#define LAWN_LIGHT");
    expect(lawnDefines()).toContain("#define LAWN_SLOPES"); // the slopes keep their side projections
    expect(lawnDefines()).not.toContain("LAWN_NORMAL");
    expect(lawnKey()).toBe("-light");
    expect(m.version).toBeGreaterThan(v);
    const v2 = m.version;
    setLawnLight(true);
    expect(m.version).toBe(v2);
    setLawnLight(false);
    expect(m.version).toBeGreaterThan(v2);
    m.dispose();
    // the shader's light path: no far grain, the broad stands from one octave, no warm / cool drift
    const surface = LAWN_PARS.slice(LAWN_PARS.indexOf("void lawnSurface("), LAWN_PARS.indexOf("void lawnSample("));
    expect(surface.indexOf("#ifndef LAWN_LIGHT")).toBeLessThan(surface.indexOf("lawnPlaneA("));
    const vary = LAWN_PARS.slice(LAWN_PARS.indexOf("vec3 lawnVary("), LAWN_PARS.indexOf("void lawnSurface("));
    expect(vary).toContain("#ifdef LAWN_LIGHT\n  // the light tier");
    expect(vary).toContain("float m = ( gvNoise( q * 0.011 ) - 0.5 ) * 0.75 * k;");
    expect(vary).toContain("float h = 0.0;");
    // the variation once a pixel on the light tier (the slopes' side projections share it), after the projections are blended
    expect(surface).toContain("#ifndef LAWN_LIGHT\n  a *= lawnVary( q, fp, k );\n#endif");
    const sample = LAWN_PARS.slice(LAWN_PARS.indexOf("void lawnSample("));
    expect(sample).toContain("#ifdef LAWN_LIGHT\n  // the light tier reads the variation once");
    expect(sample.indexOf("a *= lawnVary( w.xz, fp, kt );")).toBeGreaterThan(sample.indexOf("g = mix( sg, g, top );"));
    expect(sample.indexOf("a *= lawnVary( w.xz, fp, kt );")).toBeLessThan(sample.indexOf("lawnGrain = g;"));
    // the mown stripes' borders on one wander (the light tier), two on the rich
    expect(sample).toContain("float wob = 1.2 * gvNoise( w.xz * 0.06 );");
    expect(sample).toContain("* 1.96 + 2.0 - wob ) ) * 2.0 - 1.0;");
    // the tufts' and the sheen's noise only where they show
    expect(vary).toContain("if ( fp < 0.35 ) {");
    expect(LAWN_PARS).toContain("if ( sk * uLawnSheen > 0.0 ) {");
  });

  it("the shader: world-position taps with explicit gradients, variants with a quarter turn, the scan's mean tilt taken off, centred tints", () => {
    expect(LAWN_PARS.trim().startsWith("#ifdef USE_MAP")).toBe(true);
    expect(LAWN_PARS).toContain("textureGrad( map, u, rx, ry )");
    expect(LAWN_PARS).toContain("textureLod( uLawnNormal, vec2( 0.5 ), 16.0 )");
    expect(LAWN_PARS).toContain("t.x - lawnTilt0.x");
    // two taps only inside a band's edge
    expect(LAWN_PARS).toContain("if ( f < 0.27 || f > 0.73 )");
    // every tint is centred on 1: the mean stays the graded green (the neighbours were calibrated against it)
    expect(LAWN_PARS).toContain("float m = ( gvNoise( q * 0.011 ) * 0.6 + gvNoise( q * 0.043 + 9.0 ) * 0.4 - 0.5 ) * k;");
    expect(LAWN_PARS).toContain("gvNoise( q * 0.14 + 5.1 ) - 0.5");
    expect(LAWN_PARS).toContain("gvNoise( q * 0.31 + 2.3 ) - 0.5");
    // the variation is read on each projection's own coordinate (a slope's side projections: no stand stretched into a streak downhill)
    const surface = LAWN_PARS.slice(LAWN_PARS.indexOf("void lawnSurface("), LAWN_PARS.indexOf("void lawnSample("));
    expect(surface).toContain("a *= lawnVary( q, fp, k );");
    expect(LAWN_PARS).toContain("lawnSurface( w.xz, dwx.xz, dwy.xz, 0.0, kt, a, n, g );");
    expect(LAWN_PARS).toContain("lawnSurface( vec2( w.z, - w.y ), vec2( dwx.z, - dwx.y ), vec2( dwy.z, - dwy.y ), 0.37, svk, a2, n2, g2 );");
    expect(LAWN_PARS).toContain("lawnSurface( vec2( w.x, - w.y ), vec2( dwx.x, - dwx.y ), vec2( dwy.x, - dwy.y ), 0.61, svk, a2, n2, g2 );");
    // the broad stands (not the clumps and tufts) weaken on a slope: full on the flat, eased out from ~14 to ~30 degrees
    expect(LAWN_PARS).toContain("float p = ( gvNoise( q * 0.14 + 5.1 ) - 0.5 ) * k;");
    expect(LAWN_PARS).toContain("float h = ( gvNoise( q * 0.07 + 1.9 ) - 0.5 ) * k;");
    expect(LAWN_PARS).toContain(`const float svk = ${LAWN.slopeVary.toFixed(2)};`);
    expect(LAWN_PARS).toContain("kt = mix( svk, 1.0, smoothstep( 0.86, 0.97, abs( ng.y ) ) );");
    expect(LAWN.slopeVary).toBeGreaterThan(0);
    expect(LAWN.slopeVary).toBeLessThan(1);
    // the far grain: the scan LAWN.farScale times larger, only where a pixel spans more than ~2.5 cm, as a change around the scan's mean
    expect(surface).toContain("float wf = smoothstep( 0.025, 0.06, fp ) * uLawnFar;");
    expect(surface).toContain(`const float fs = ${(1 / LAWN.farScale).toFixed(4)};`);
    expect(surface).toContain("a *= mix( vec3( 1.0 ), af / max( lawnMean, vec3( 0.02 ) ), wf );");
    expect(LAWN_PARS).toContain("lawnMean = textureLod( map, vec2( 0.5 ), 16.0 ).rgb;");
    // its grain is taken before the variation (the west hill's earth reads it), the slopes' blended like the albedo
    expect(surface.indexOf("g = dot( a, luma )")).toBeLessThan(surface.indexOf("a *= lawnVary"));
    expect(LAWN_PARS).toContain("g = mix( sg, g, top );");
    expect(LAWN_PARS).toContain("lawnGrain = g;");
    expect(LAWN.farScale).toBeGreaterThan(1);
    expect(LAWN.far).toBeGreaterThan(0);
    expect(LAWN.far).toBeLessThanOrEqual(1);
    // the tufts fade out by the pixel's footprint (no shimmer far off)
    expect(LAWN_PARS).toContain("( 1.0 - smoothstep( 0.12, 0.35, fp ) )");
    expect(LAWN_PARS).toContain("( 1.0 - smoothstep( 0.05, 0.14, fp ) )");
    // the mown swaths' sheen: on flat ground, faded by the footprint, off where a material says LAWN_NO_SHEEN (the park's own passes)
    const sheen = LAWN_PARS.slice(LAWN_PARS.indexOf("#ifndef LAWN_NO_SHEEN"));
    expect(sheen).toContain("lawnAlb *= 1.0 + uLawnSheen * sh * sk * vec3( 1.0, 0.92, 0.7 );");
    // (inside the LAWN_NO_SHEEN block: its end is the last #endif before the tilt is handed out)
    expect(sheen.indexOf("uLawnSheen * sh")).toBeLessThan(sheen.indexOf("#endif\n  lawnTilt = tilt;"));
    expect(sheen.indexOf("#endif\n  lawnTilt = tilt;")).toBeGreaterThan(0);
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
