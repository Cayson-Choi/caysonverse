import { fileURLToPath } from "node:url";
import { Group, Mesh, MeshBasicMaterial, type BufferGeometry } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { decodePrimitive, loadDraco, readGlb } from "./glbFixture.testutil";
import { LIFT_MIN, LIFT_R, LIFT_SINK, liftedBase } from "./lakeLift";
import { seamOf, type LakeSeam } from "./lakeModelPrep";
import { patchVillage } from "./lakeVillagePatch";

/**
 * The village patch on the REAL models: village.glb's lawn cell at the lake (village_lm_11, LM_grass: 18k triangles) and lake.glb's seam,
 * lawn and plants.
 */
const VILLAGE = fileURLToPath(new URL("../../public/models/village/village.glb", import.meta.url));
const LAKE = fileURLToPath(new URL("../../public/models/lake/lake.glb", import.meta.url));

describe("the village patch on the real lawn", () => {
  let lawn: BufferGeometry;
  let seam: LakeSeam;
  const plants: Array<{ name: string; x: number; y: number; z: number }> = [];
  beforeAll(async () => {
    await loadDraco();
    const L = readGlb(LAKE);
    const grass = L.json.meshes
      .filter((m: { name: string }) => m.name === "lake_ground")
      .flatMap((m: { primitives: unknown[] }) => m.primitives)
      .filter((p: { material: number }) => L.json.materials[p.material].name === "LM_grass")
      .map((p: unknown) => new Mesh(decodePrimitive(L.json, L.bin, p)));
    seam = seamOf(L.json.scenes[0].extras, null, grass);
    // the lake's instanced plants (their world bases: the instance's translation plus its node's)
    for (const n of L.json.nodes) {
      const inst = n.extensions?.EXT_mesh_gpu_instancing;
      if (!inst) continue;
      const t = n.translation ?? [0, 0, 0];
      const acc = L.json.accessors[inst.attributes.TRANSLATION];
      const view = L.json.bufferViews[acc.bufferView];
      const at = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
      for (let i = 0; i < acc.count; i++) {
        const o = at + i * (view.byteStride ?? 12);
        plants.push({ name: n.name, x: L.bin.readFloatLE(o) + t[0], y: L.bin.readFloatLE(o + 4) + t[1], z: L.bin.readFloatLE(o + 8) + t[2] });
      }
    }
    const V = readGlb(VILLAGE);
    const cell = V.json.meshes.find((m: { name: string }) => m.name === "village_lm_11");
    lawn = decodePrimitive(V.json, V.bin, cell.primitives.find((p: { material: number }) => V.json.materials[p.material].name === "LM_grass"), true);
  }, 60_000);

  const patched = () => {
    const root = new Group();
    const m = new MeshBasicMaterial();
    m.name = "LM_grass";
    const mesh = new Mesh(lawn, m);
    mesh.name = "village_lm_11_8";
    root.add(mesh);
    return { root, mesh };
  };

  it("costs milliseconds, not hundreds of them: only the triangles near the outline are walked (review 2026-12-04: ~400 ms)", () => {
    expect(lawn.index!.count / 3).toBeGreaterThan(15000);
    expect(seam.lawnTop).toBeDefined();
    const times: number[] = [];
    for (let r = 0; r < 7; r++) {
      const { root, mesh } = patched();
      const t0 = performance.now();
      const patch = patchVillage(root, seam);
      times.push(performance.now() - t0);
      expect(mesh.geometry).not.toBe(lawn);
      patch.restore();
      expect(mesh.geometry).toBe(lawn);
    }
    // ~15 ms on a desktop (a20bfa7c: ~15 ms; the string-keyed walk over every triangle: 170-460 ms); the best of 7, a loaded machine's
    // spikes left out
    expect(Math.min(...times)).toBeLessThan(120);
  });

  it("no apron face draws the light map between two of its charts (review 2026-12-05: fine bands down the south-west bank's end)", () => {
    // the bank's end at x 112, z -69.5: the lawn's two corners there a millimetre apart, one from each of two charts of the light map (u
    // 0.007 and 0.323); the fan round it ran from one to the other, its faces sweeping the atlas between them
    const { root, mesh } = patched();
    const patch = patchVillage(root, seam);
    const g = mesh.geometry, pos = g.getAttribute("position"), uv1 = g.getAttribute("uv1"), idx = g.index!;
    const was = lawn.getAttribute("position").count;
    let apron = 0;
    const bad: string[] = [];
    for (let t = 0; t < idx.count; t += 3) {
      const v = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      if (!v.some((i) => i >= was)) continue;
      apron++;
      for (let a = 0; a < 3; a++) {
        const i = v[a]!, j = v[(a + 1) % 3]!;
        const len = Math.hypot(pos.getX(i) - pos.getX(j), pos.getZ(i) - pos.getZ(j));
        if (len < 1e-3) continue;
        // the lawn's own light map: about 0.005 of it a metre; across two charts it jumps by 0.1-0.3 in a few cm
        const jump = Math.hypot(uv1.getX(i) - uv1.getX(j), uv1.getY(i) - uv1.getY(j)) / len;
        if (jump > 0.05 && bad.length < 6) bad.push(`(${pos.getX(i).toFixed(3)}, ${pos.getZ(i).toFixed(3)}) - (${pos.getX(j).toFixed(3)}, ${pos.getZ(j).toFixed(3)}): ${jump.toFixed(2)} a metre`);
      }
    }
    expect(apron).toBeGreaterThan(100);
    expect(bad).toEqual([]);
    patch.restore();
  });

  it("no plant of the lake stays buried in the bank's ends once lifted onto the lawn there (review 2026-12-04: up to 2.3 m)", () => {
    const { root } = patched();
    const patch = patchVillage(root, seam);
    const cover = patch.cover!;
    expect(cover).toBeDefined();
    let lifted = 0;
    const bad: string[] = [];
    for (const p of plants) {
      const c = cover(p.x, p.z);
      if (c === null) continue;
      const y = liftedBase(cover, p.x, p.y, p.z);
      if (y > p.y) lifted++;
      // its foot touches the lawn: somewhere round it (a trunk's radius) the lawn is no higher than its base, just into it; on the bank's
      // steep east face (up to 70 degrees) its uphill side is in the slope, never more than that slope over that radius
      let low = c;
      for (let k = 0; k < 6; k++) low = Math.min(low, cover(p.x + LIFT_R * Math.cos((k * Math.PI) / 3), p.z + LIFT_R * Math.sin((k * Math.PI) / 3)) ?? low);
      if ((low - y > LIFT_SINK + 1e-3 || c - y > LIFT_MIN + 3 * LIFT_R) && bad.length < 8)
        bad.push(`${p.name} (${p.x.toFixed(1)}, ${p.z.toFixed(1)}): ${(c - y).toFixed(2)} m under, ${(low - y).toFixed(2)} m at the lowest round it`);
    }
    expect(bad).toEqual([]);
    // the review's: a forest tree at (112.4, -68.4) 1.4 m under, shrubs at (111.8, -69.4) 2.3 m, (112.7, 45.8) 0.5 m and (115.4, -68.4)
    // under the hipped end's foot (the apron 0.83, the lake's lawn 0.48)
    expect(lifted).toBeGreaterThanOrEqual(4);
    for (const [x, z] of [[112.4, -68.4], [111.8, -69.4], [112.7, 45.8], [115.4, -68.4]] as const) {
      const p = plants.find((q) => Math.hypot(q.x - x, q.z - z) < 0.1)!;
      expect(p, `(${x}, ${z})`).toBeDefined();
      expect(liftedBase(cover, p.x, p.y, p.z) - p.y, `(${x}, ${z})`).toBeGreaterThan(0.1);
    }
    patch.restore();
  });
});
