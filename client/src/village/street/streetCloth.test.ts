import { describe, expect, it } from "vitest";
import { BoxGeometry, BufferGeometry, DataTexture, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, ShaderLib, Uint16BufferAttribute, UniformsUtils } from "three";
import { AWNINGS, AWNING_CELL, AWNING_LOOK, awningGeometry, stripeCount, trimOldAwnings, withoutAwnings } from "./awnings";
import { CLOTH_HARDWARE, ClothRecords } from "./clothRecords";
import { canvasClothMaterial } from "./canvasCloth";
import { planarMetreUv1 } from "./metreUv";
import { STREET_FABRIC, STREET_STEEL, bindStreetSet, streetBindings } from "./streetSurfaces";
import { terraceParasol, PARASOL_POLE } from "../cafe/terraceParasol";
import { SHELTER_PAINT, dressShelter } from "./shelterSurfaces";
import { TRIM_KEEP_FROM } from "./streetTrim";

/** One parasol's eight gores round a peak at (42.32, 3.6, z) (the café's, 1.5 m across). */
function parasolSails(z = -17.617): BufferGeometry {
  const p: number[] = [];
  const r = 1.5;
  for (let k = 0; k < 8; k++) {
    const a0 = (k * Math.PI) / 4;
    const a1 = ((k + 1) * Math.PI) / 4;
    p.push(42.32, 3.6, z, 42.32 + r * Math.cos(a0), 2.95, z + r * Math.sin(a0), 42.32 + r * Math.cos(a1), 2.95, z + r * Math.sin(a1));
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(p, 3));
  return g;
}

describe("ClothRecords", () => {
  it("gives each corner its record through the builder's uv, and the unrecorded corners are hardware", () => {
    const g = new BufferGeometry();
    const recs = new ClothRecords();
    const a = recs.rec([1, 2], [0.1, 0.2, 0.3, 0.4]);
    const b = recs.rec([3, 4], [0.5, 0.6, 0.7, 0.8]);
    g.setAttribute("uv", new Float32BufferAttribute([...b, 0, 0, ...a], 2));
    g.setAttribute("aMat", new Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
    recs.finish(g);
    expect(g.getAttribute("uv")).toBeUndefined();
    expect(g.getAttribute("aMat")).toBeUndefined();
    expect([...g.getAttribute("uv1").array]).toEqual([3, 4, 0, 0, 1, 2]);
    expect(g.getAttribute("aFab").getW(1)).toBe(CLOTH_HARDWARE);
    expect(g.getAttribute("aFab").getX(0)).toBeCloseTo(0.5);
    expect(g.getAttribute("aFab").getW(2)).toBeCloseTo(0.4);
  });
});

describe("terraceParasol: the cloth's seams and the pole", () => {
  const g = terraceParasol(parasolSails());
  const fab = g.getAttribute("aFab");
  const pos = g.getAttribute("position");
  it("carries uv1 (metres) and aFab, no atlas uv", () => {
    expect(g.getAttribute("uv")).toBeUndefined();
    expect(g.getAttribute("uv1").count).toBe(pos.count);
    expect(fab.count).toBe(pos.count);
    expect([...g.getAttribute("uv1").array, ...fab.array].every(Number.isFinite)).toBe(true);
  });
  it("the cloth's seam distances add up to the gore's width, the valance's hem is where z = -w", () => {
    let cloth = 0;
    let valance = 0;
    for (let i = 0; i < fab.count; i++) {
      const w = fab.getW(i);
      if (w < 0) continue;
      cloth++;
      expect(fab.getX(i)).toBeGreaterThanOrEqual(-1e-6);
      expect(fab.getY(i)).toBeGreaterThanOrEqual(-1e-6);
      // a gore of a 1.5 m parasol is at most ~1.15 m wide at its edge
      expect(fab.getX(i) + fab.getY(i)).toBeLessThan(1.2);
      if (fab.getZ(i) < 0) {
        valance++;
        expect(fab.getZ(i)).toBeGreaterThanOrEqual(-w - 1e-6);
      }
    }
    expect(cloth).toBeGreaterThan(0);
    expect(valance).toBeGreaterThan(0);
  });
  it("one pole per parasol, over the baked one (20 mm) and down into the table top", () => {
    let low = Infinity;
    for (let i = 0; i < pos.count; i++) if (fab.getW(i) === CLOTH_HARDWARE) low = Math.min(low, pos.getY(i));
    expect(low).toBeCloseTo(PARASOL_POLE.foot, 3);
    expect(PARASOL_POLE.radius * Math.cos(Math.PI / 10)).toBeGreaterThan(0.02);
    // the cloth stays above head height
    let clothLow = Infinity;
    for (let i = 0; i < pos.count; i++) if (fab.getW(i) >= 0) clothLow = Math.min(clothLow, pos.getY(i));
    expect(clothLow).toBeGreaterThan(2.75);
  });
});

describe("awnings", () => {
  it("an odd stripe count (teal at both ends), about the stripe's width", () => {
    for (const a of AWNINGS) {
      const w = a.z1 - a.z0;
      const n = stripeCount(w);
      expect(n % 2).toBe(1);
      expect(Math.abs(w / n - AWNING_LOOK.stripe)).toBeLessThan(0.05);
    }
  });
  it("the canvas stays inside the baked awnings' place (the café's wall, the walk under it) and is finite", () => {
    const g = awningGeometry();
    const pos = g.getAttribute("position");
    const fab = g.getAttribute("aFab");
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const a = AWNINGS.find((q) => z > q.z0 - 0.05 && z < q.z1 + 0.05 && x > q.front.x - 0.05 && x < q.back.x + 0.05);
      expect(a, `${x} ${y} ${z}`).toBeDefined();
      expect(y).toBeGreaterThan(a!.front.y - a!.valance - 0.001);
      expect(y).toBeLessThan(a!.back.y + 0.001);
      if (fab.getW(i) >= 0) expect(fab.getX(i) + fab.getY(i)).toBeLessThan(1.25);
    }
    expect([...g.getAttribute("uv1").array, ...fab.array, ...g.getAttribute("normal").array].every(Number.isFinite)).toBe(true);
    // a few thousand triangles for all four (one draw)
    expect(pos.count / 3).toBeLessThan(6000);
  });
  it("takes out only the baked awnings' triangles (their box AND their atlas cell), keeping the trim mark", () => {
    const [u0, v0, u1, v1] = AWNING_CELL;
    const a = AWNINGS[0]!;
    const cu = (u0 + u1) / 2;
    const cv = (v0 + v1) / 2;
    // tri 0: an awning's (in box, in cell); tri 1: in box, other cell; tri 2: in cell, far away; tri 3: an appended (kept) one
    const P = [a.front.x + 0.1, a.front.y, a.z0 + 0.5, a.front.x + 0.2, a.front.y, a.z0 + 0.5, a.front.x + 0.1, a.front.y - 0.1, a.z0 + 0.6];
    const far = P.map((v, i) => (i % 3 === 2 ? v + 30 : v));
    const geo = new BufferGeometry();
    geo.setAttribute("position", new Float32BufferAttribute([...P, ...P, ...far, ...P], 3));
    const uv: number[] = [];
    for (let t = 0; t < 4; t++) for (let k = 0; k < 3; k++) uv.push(t === 1 ? 0.01 : cu, t === 1 ? 0.5 : cv);
    geo.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    geo.setIndex(new Uint16BufferAttribute([...Array(12).keys()], 1));
    geo.userData[TRIM_KEEP_FROM] = 3;
    const mat = new MeshStandardMaterial();
    mat.name = "LM_atlas";
    const mesh = new Mesh(geo, mat);
    mesh.name = "village_lm_21_5";
    const r = withoutAwnings(mesh)!;
    expect(r.removed).toBe(1);
    expect(r.geometry.index!.count).toBe(9);
    expect(r.geometry.userData[TRIM_KEEP_FROM]).toBe(2);
    // the clone's own geometry is never edited; restore puts it back
    const root = new Group();
    root.add(mesh);
    const t = trimOldAwnings(root);
    expect(t.removed).toBe(1);
    expect(mesh.geometry).not.toBe(geo);
    expect(geo.index!.count).toBe(12);
    t.restore();
    expect(mesh.geometry).toBe(geo);
  });
});

describe("planarMetreUv1", () => {
  it("projects each face on its nearest plane, in metres, on a copy", () => {
    const box = new BoxGeometry(2, 1, 0.5);
    const g = planarMetreUv1(box);
    expect(g).not.toBe(box);
    expect(g.index).toBeNull();
    const uv = g.getAttribute("uv1");
    const pos = g.getAttribute("position");
    expect(uv.count).toBe(pos.count);
    let spanU = 0;
    for (let i = 0; i < uv.count; i++) spanU = Math.max(spanU, Math.abs(uv.getX(i)));
    expect(spanU).toBeCloseTo(1, 5);
    expect(box.getAttribute("uv1")).toBeUndefined();
  });
});

describe("the street sets' binding", () => {
  it("binds stand-ins on the asked channel at once, unbinds when the material goes", () => {
    const before = streetBindings(STREET_STEEL);
    const m = bindStreetSet(new MeshStandardMaterial(), STREET_STEEL, { channel: 1, normal: 0.5 });
    expect(m.normalMap?.channel).toBe(1);
    expect(m.roughnessMap).toBe(m.aoMap);
    expect(m.map).toBeNull();
    expect(m.normalScale.x).toBeCloseTo(0.5);
    expect(m.normalScale.y).toBeCloseTo(-0.5);
    expect(streetBindings(STREET_STEEL)).toBe(before + 1);
    m.dispose();
    expect(streetBindings(STREET_STEEL)).toBe(before);
  });
  it("keeps a material's own map as its albedo stand-in, else the set's mean", () => {
    const own = new DataTexture(new Uint8Array([90, 90, 90, 255]), 1, 1);
    own.channel = 1;
    const m = bindStreetSet(new MeshStandardMaterial({ map: own }), STREET_FABRIC, { map: true });
    expect(m.map).toBe(own);
    const plain = bindStreetSet(new MeshStandardMaterial(), STREET_FABRIC, { map: true });
    expect(plain.map?.channel).toBe(1);
    m.dispose();
    plain.dispose();
  });
});

describe("canvasClothMaterial's shader", () => {
  it("every anchor it rewrites is in three's standard shader (with the houses' light)", () => {
    const m = canvasClothMaterial({ key: "test-cloth", roughness: 0.9, glow: { over: [0.01, 0.01, 0.01], under: [0.05, 0.03, 0.01] } });
    const shader = { uniforms: UniformsUtils.clone(ShaderLib.physical.uniforms), vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader };
    m.onBeforeCompile(shader as never, {} as never);
    expect(shader.vertexShader).toContain("vFab = aFab;");
    const f = shader.fragmentShader;
    for (const s of ["pcCloth = step(", "streetBump( normal,", "pcThrough += directLight.color", "streetNightLight( directLight.color )", "uPcThrough * ( 1.0 - 0.5 * pcBand )", "roughnessFactor = mix("])
      expect(f, s).toContain(s);
    // the light through comes before the houses' lamps (added after three's lights end)
    expect(f.indexOf("uPcThrough * (")).toBeLessThan(f.indexOf("uVillageLit > 0.001"));
    expect(shader.uniforms).toHaveProperty("uPcThrough");
    // the night glow lights the albedo from before the night's fade, on the side facing the light
    expect(f.indexOf("vec3 pcAlbedo = diffuseColor.rgb;")).toBeGreaterThan(-1);
    expect(f.indexOf("vec3 pcAlbedo = diffuseColor.rgb;")).toBeLessThan(f.indexOf("uHouseNight", f.indexOf("vec3 pcAlbedo")));
    expect(f).toContain("totalEmissiveRadiance += pcAlbedo * ( gl_FrontFacing ? uPcGlowOver : uPcGlowUnder )");
    const u = shader.uniforms as unknown as Record<string, { value: { x: number } }>;
    expect(u.uPcGlowUnder!.value.x).toBeCloseTo(0.05);
    expect(u).toHaveProperty("uPcLit");
    // the scan's occlusion on the cloth only (the hardware's uv1 is one point), after pcCloth is set
    expect(f).not.toContain("#include <aomap_fragment>");
    expect(f).toContain("mix( 1.0, texture2D( aoMap, vAoMapUv ).r, pcCloth )");
    expect(f.indexOf("vAoMapUv ).r, pcCloth )")).toBeGreaterThan(f.indexOf("pcCloth = step("));
    m.dispose();
  });
});

describe("the bus shelter's coats", () => {
  it("paints only the metal (dielectric, the scan bound on metre UVs) and gives everything back", () => {
    const root = new Group();
    const mk = (name: string, mat: string) => {
      const m = new MeshStandardMaterial({ metalness: 0.6 });
      m.name = mat;
      const mesh = new Mesh(new BoxGeometry(), m);
      mesh.name = name;
      root.add(mesh);
      return mesh;
    };
    const frame = mk("stop_frame", "M_stop_frame");
    const glass = mk("stop_glass", "M_stop_glass");
    const g0 = frame.geometry;
    const m0 = frame.material;
    const undo = dressShelter(root);
    const coat = frame.material as MeshStandardMaterial;
    expect(coat).not.toBe(m0);
    expect(coat.metalness).toBe(0);
    expect(coat.normalMap?.channel).toBe(1);
    expect(frame.geometry.getAttribute("uv1")).toBeDefined();
    expect((glass.material as MeshStandardMaterial).name).toBe("M_stop_glass");
    expect(Object.keys(SHELTER_PAINT)).toContain("M_stop_frame");
    undo();
    expect(frame.geometry).toBe(g0);
    expect(frame.material).toBe(m0);
  });
});
