import { isLotSeat } from "@caysonverse/shared/village/benchSeats";
import { describe, it, expect, beforeEach, vi } from "vitest";

// lakeNet reaches the room through net/connection (it builds the SDK client on import) and the room clock through transitSync
vi.mock("../net/connection", () => ({ getRoom: () => null }));
vi.mock("../net/transitSync", () => ({ transitNowMs: () => Date.now() }));
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { AnimationClip, BufferAttribute, BufferGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, VectorKeyframeTrack, QuaternionKeyframeTrack } from "three";
import { LAKE_AREA, LAKE_FISHING_SPOTS, LAKE_RENTAL_PAD, lakeSeats } from "@caysonverse/shared/village/lakeLayout";
import { LAKE_SEAT_BASE } from "@caysonverse/shared/village/benchSeats";
import { VILLAGE_SEATS } from "@caysonverse/shared/village/benchSeats";
import { FISHING_CLIPS, RIGHT_ARM_BONES } from "@caysonverse/shared/village/fishingAnims";
import { LAKE_PRESENT, LAKE_URLS } from "./lakeAssets";
import { isRightArmTrack, withoutRightArm } from "./fishAnims";
import { FISHING_CHAIRS, chairSpotOfSeat, inLakeZone, nearestFreeChair, onRentalPad } from "./lakeNearby";
import { SEAM_UNCOVERED_MOVE, patchVillage, sinkUnderLake, trimGeometry } from "./lakeVillagePatch";
import { DEFAULT_SEAM, lawnTopOf } from "./lakeModelPrep";
import { FISH_PHASE } from "./lakeProtocol";
import { clipForPhase, rodBend } from "./fishingRig";
import { createRod, ROD_FOLDED_M, ROD_OPEN_M } from "./lakeProps";
import { fishingYaw, FISHING_VIEW } from "./lakeCamera";
import { koreaDay, recordCatch } from "./lakeDex";
import { expireLakeUi, useLakeStore, CARD_MS } from "./lakeStore";
import { elapsedSince } from "./lakeNet";

describe("the files the client may ask for (a 404 is a console error)", () => {
  it("the flags equal what is in public/models/lake", () => {
    for (const [name, present] of Object.entries(LAKE_PRESENT)) {
      const file = (LAKE_URLS as Record<string, string>)[name]!.split("?")[0]!;
      expect(existsSync(resolve(__dirname, "../../public", "." + file)), `${name} (${file})`).toBe(present);
    }
  });
});

describe("the seats of the room", () => {
  it("the village list keeps its indexes and the lake follows: the 30 chairs first", () => {
    expect(lakeSeats().length).toBe(56);
    expect(VILLAGE_SEATS.slice(0, LAKE_SEAT_BASE).every((s) => s.lake === undefined)).toBe(true);
    // the lake's seats, then only (release 2) the waterfall rest area's stones and, last, the plaza zelkova deck's six (UX 2026-11-16)
    const lakeEnd = VILLAGE_SEATS.findIndex((s, i) => i >= LAKE_SEAT_BASE && s.lake === undefined);
    expect(VILLAGE_SEATS.slice(LAKE_SEAT_BASE, lakeEnd).every((s) => s.lake !== undefined)).toBe(true);
    // (release 3: then the deck, and last the house seats the art brought back — LATE_HOUSE_SEATS)
    expect(VILLAGE_SEATS.slice(lakeEnd).every((s) => s.bench.startsWith("falls_seat_") || s.id.startsWith("zelkova_deck:") || /^h\d+_/.test(s.bench) || isLotSeat(s) || s.area === "park")).toBe(true); // (lots v2's after those)
    for (let i = 0; i < 30; i++) expect((VILLAGE_SEATS[LAKE_SEAT_BASE + i] as unknown as { spot: string }).spot).toBe(LAKE_FISHING_SPOTS[i]!.id);
    expect(FISHING_CHAIRS).toHaveLength(30);
  });
  it("a seat index maps back to its spot", () => {
    expect(chairSpotOfSeat(LAKE_SEAT_BASE)).toBe(0);
    expect(chairSpotOfSeat(LAKE_SEAT_BASE + 29)).toBe(29);
    expect(chairSpotOfSeat(LAKE_SEAT_BASE + 30)).toBe(-1);
    expect(chairSpotOfSeat(3)).toBe(-1);
  });
});

describe("where the angler stands", () => {
  it("the rental pad is the yellow circle", () => {
    expect(onRentalPad(LAKE_RENTAL_PAD.x, LAKE_RENTAL_PAD.z)).toBe(true);
    expect(onRentalPad(LAKE_RENTAL_PAD.x + LAKE_RENTAL_PAD.radius + 0.1, LAKE_RENTAL_PAD.z)).toBe(false);
  });
  it("the zone", () => {
    expect(inLakeZone(100, -10)).toBe(true);
    expect(inLakeZone(60, 0)).toBe(false);
    expect(inLakeZone(150, LAKE_AREA.maxZ + 1)).toBe(false);
  });
  it("beside each of the 30 chairs it is offered (free), and not when taken", () => {
    for (let i = 0; i < 30; i++) {
      const c = FISHING_CHAIRS[i]!;
      const got = nearestFreeChair(c.standX, c.standZ, new Set());
      expect(got, `chair ${i} from its get-up spot`).toBe(i);
      expect(nearestFreeChair(c.standX, c.standZ, new Set([i]))).not.toBe(i);
    }
  });
});

describe("the fishing clips and the rod carrier's arm", () => {
  it("right-arm tracks are found by node name, with or without the dots", () => {
    for (const b of RIGHT_ARM_BONES) {
      expect(isRightArmTrack(`${b}.quaternion`)).toBe(true);
      expect(isRightArmTrack(`${b.replace(".", "")}.quaternion`)).toBe(true);
    }
    expect(isRightArmTrack("upperarm.l.quaternion")).toBe(false);
    expect(isRightArmTrack("upperarml.quaternion")).toBe(false);
    expect(isRightArmTrack("hips.position")).toBe(false);
  });
  it("withoutRightArm keeps every other track and the clip's name and length", () => {
    const q = (n: string) => new QuaternionKeyframeTrack(`${n}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]);
    const clip = new AnimationClip("Walking_A", 1, [q("upperarmr"), q("lowerarmr"), q("handslotr"), q("upperarml"), q("hips"), new VectorKeyframeTrack("hips.position", [0, 1], [0, 0, 0, 0, 1, 0])]);
    const out = withoutRightArm(clip);
    expect(out.name).toBe("Walking_A");
    expect(out.duration).toBe(1);
    expect(out.tracks.map((t) => t.name)).toEqual(["upperarml.quaternion", "hips.quaternion", "hips.position"]);
    expect(clip.tracks).toHaveLength(6);
  });
  it("each phase names its clip (or leaves the body to the held sit)", () => {
    const names = Object.keys(FISHING_CLIPS);
    for (const p of Object.values(FISH_PHASE)) {
      const c = clipForPhase(p);
      if (c) expect(names).toContain(c);
    }
    expect(clipForPhase(FISH_PHASE.casting)).toBe("Fish_Sit_Cast");
    expect(clipForPhase(FISH_PHASE.hooked)).toBe("Fish_Sit_Strike");
    expect(clipForPhase(FISH_PHASE.fighting)).toBe("Fish_Sit_Fight");
    expect(clipForPhase(FISH_PHASE.lifting, 2)).toBe("Fish_Sit_Lift"); // lake v2: after the reel-in
    expect(clipForPhase(FISH_PHASE.landed)).toBe("Fish_Stand_Show");
    expect(clipForPhase(FISH_PHASE.releasing)).toBe("Fish_Release");
    expect(clipForPhase(FISH_PHASE.none)).toBeNull();
    expect(clipForPhase(FISH_PHASE.carry)).toBeNull();
  });
  it("the rod bends only for a bite, a fight and a lift, within 0..1", () => {
    const v = { rod: 1, spot: 1, phase: 0, seq: 1, sig: 1, kind: 0, cm: 20, at: 0, reel: 128 };
    for (const p of Object.values(FISH_PHASE)) for (let t = 0; t < 4; t += 0.1) {
      const b = rodBend({ ...v, phase: p }, t);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
    }
    expect(rodBend({ ...v, phase: FISH_PHASE.waiting }, 1)).toBe(0);
    // the fight: the rod bends with the line's tension (fishReel bits 8..14), more while the angler pulls
    const tight = { ...v, phase: FISH_PHASE.fighting, reel: 128 | (80 << 8) };
    const slack = { ...v, phase: FISH_PHASE.fighting, reel: 0 };
    expect(rodBend(tight, 1)).toBeGreaterThan(0.6);
    expect(rodBend(tight, 1)).toBeGreaterThan(rodBend(slack, 1) + 0.3);
  });
  it("the rod folds to 1.15 m and opens to 3.6 m", () => {
    const rod = createRod();
    const length = () => {
      rod.root.updateMatrixWorld(true);
      return rod.tip.getWorldPosition(new (rod.tip.position.constructor as typeof import("three").Vector3)()).length();
    };
    rod.setUnfold(0);
    expect(length()).toBeCloseTo(ROD_FOLDED_M, 1);
    rod.setUnfold(1);
    expect(length()).toBeCloseTo(ROD_OPEN_M, 1);
    rod.dispose();
  });
});

describe("the fishing camera and the room clock", () => {
  it("over the shoulder, behind the body", () => {
    const y = fishingYaw(0);
    expect(Math.cos(y)).toBeLessThan(-0.9);
    expect(Math.abs(Math.abs(y) - Math.PI)).toBeCloseTo(FISHING_VIEW.shoulder, 5);
  });
  it("a phase stamp of 0 has no elapsed time, and a stamp in the future none either", () => {
    expect(elapsedSince(0)).toBe(0);
    expect(elapsedSince((Date.now() + 100000) >>> 0)).toBe(0);
    const past = elapsedSince((Date.now() - 2000) >>> 0);
    expect(past).toBeGreaterThan(1500);
    expect(past).toBeLessThan(4000);
  });
});

describe("the dex (kept on this device) and the card", () => {
  beforeEach(() => {
    useLakeStore.setState({ dex: {}, card: null, notice: null, toasts: [] });
  });
  it("the first catch of a species is new, a bigger one a record", () => {
    const a = recordCatch({}, 1, 24, Date.UTC(2026, 10, 16, 20));
    expect(a.first).toBe(true);
    expect(a.dex.crucian_carp).toEqual({ best: 24, count: 1, first: "2026-11-17" }); // Korea time is +9
    const b = recordCatch(a.dex, 1, 31, 0);
    expect(b).toMatchObject({ first: false, record: true });
    expect(b.dex.crucian_carp).toMatchObject({ best: 31, count: 2 });
    const c = recordCatch(b.dex, 1, 20, 0);
    expect(c.record).toBe(false);
    expect(recordCatch({}, 99, 1, 0).dex).toEqual({});
    expect(recordCatch({}, 0, 1, 0).dex).toEqual({});
    expect(koreaDay(0)).toBe("1970-01-01");
  });
  it("landing a fish shows the card with the badge and fills the dex", () => {
    useLakeStore.getState().landed(1, 31, Date.now());
    const s = useLakeStore.getState();
    expect(s.card).toMatchObject({ kind: 1, cm: 31, first: true, badge: "월척!" });
    expect(s.dex.crucian_carp?.best).toBe(31);
  });
  it("cards and notices time out", () => {
    useLakeStore.getState().landed(2, 12, Date.now());
    useLakeStore.getState().say("테스트", 1);
    expect(useLakeStore.getState().card).not.toBeNull();
    const t0 = performance.now();
    while (performance.now() - t0 < 5) {
      /* wait out the 1 ms notice */
    }
    expect(expireLakeUi()).toBe(true);
    expect(useLakeStore.getState().notice).toBeNull();
    expect(CARD_MS).toBeGreaterThan(3000);
  });
  it("a trophy toast names the angler, the species and the length", () => {
    useLakeStore.getState().trophy({ name: "가나", kind: 6, cm: 72.4 });
    expect(useLakeStore.getState().toasts[0]!.text).toBe("가나님이 잉어 72cm를 낚았어요!");
  });
});

describe("the village patch (design 11.1) works on positions inside the lake zone, never on names", () => {
  const tri = (x: number, z: number, s = 1): number[] => [x, 0, z, x + s, 0, z, x, 0, z + s];
  const geo = (positions: number[]) => {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    g.setIndex(Array.from({ length: positions.length / 3 }, (_, i) => i));
    return g;
  };
  it("trimGeometry drops only the triangles wholly inside the zone", () => {
    const g = geo([...tri(120, 0), ...tri(LAKE_AREA.minX - 0.5, 0, 1), ...tri(50, 0), ...tri(185, 0, 2)]);
    const t = trimGeometry(g, 0, 0, "wholly");
    expect(t?.removed).toBe(1);
    expect(t!.geometry.index!.count).toBe(9);
    expect(g.index!.count).toBe(12); // the original is not touched
    expect(trimGeometry(geo(tri(50, 0)), 0, 0, "wholly")).toBeNull();
  });
  it("the old water quads are cut by the triangle centre", () => {
    const quad = geo([...tri(90, -10, 30)]); // reaches in from outside: centre (100, -0), in the zone
    expect(trimGeometry(quad, 0, 0, "wholly")).toBeNull();
    expect(trimGeometry(quad, 0, 0, "centre")?.removed).toBe(1);
  });
  it("patchVillage trims meshes and forest instances inside the zone, skips the sky, and restore gives everything back", () => {
    const root = new Group();
    const mat = new MeshBasicMaterial();
    const lake = new Mesh(geo([...tri(120, 0), ...tri(50, 0)]), mat);
    lake.name = "village_lm_21";
    const water = new Mesh(geo(tri(90, -10, 30)), mat);
    water.name = "village_water_20";
    const sky = new Mesh(geo([...tri(120, 0)]), mat);
    sky.name = "village_sky";
    const forest = new InstancedMesh(new BufferGeometry(), mat, 3);
    forest.name = "inst__far_0_0";
    [[50, 0], [120, 0], [150, -20]].forEach(([x, z], i) => forest.setMatrixAt(i, new Matrix4().makeTranslation(x!, 0, z!)));
    root.add(lake, water, sky, forest);
    const original = lake.geometry;
    const patch = patchVillage(root);
    expect(patch.stats.meshes).toBe(2);
    expect(patch.stats.trianglesRemoved).toBe(2);
    expect(patch.stats.instancesRemoved).toBe(2);
    expect(lake.geometry).not.toBe(original);
    expect(lake.geometry.index!.count).toBe(3);
    expect(sky.geometry.index!.count).toBe(3);
    const m = new Matrix4();
    forest.getMatrixAt(0, m);
    expect(m.elements[12]).toBe(50);
    forest.getMatrixAt(1, m);
    expect(m.elements[0]).toBe(0); // scaled to nothing
    // a second patch of the same clone finds nothing more to take out
    expect(patchVillage(root).stats.trianglesRemoved).toBe(0);
    patch.restore();
    expect(lake.geometry).toBe(original);
    forest.getMatrixAt(1, m);
    expect(m.elements[12]).toBe(120);
    expect(m.elements[0]).toBe(1);
  });

  // the lake lawn flat at y 0 up to z 49 (its ground's own edge), nothing past it; the seam's backdrop hole ends there too
  const lawnTop = (_x: number, z: number) => (z <= 49 ? 0 : null);
  const cut = [{ minX: 112, maxX: 190, minZ: -70, maxZ: 49 }];
  it("sinkUnderLake: a village lawn triangle that straddles the lake ground's outline is cut at it; only the inside piece's corner sinks", () => {
    // the north edge's big triangle: two corners outside (z 50, 20 cm down), one inside (z 43, 50 cm up, over the lake's lawn): its
    // centre (z 47.7) is outside. On the outline (z 49) it is 10 cm under the lake's lawn
    const g = geo([120, -0.2, 50, 127, -0.2, 50, 127, 0.5, 43]);
    const s = sinkUnderLake(g, 0, 0, 0, lawnTop, cut)!;
    expect(s).not.toBeNull();
    expect(s.clipped).toBe(1);
    expect(s.sunk).toBe(1);
    expect(s.dropped).toBe(0);
    expect(s.apron).toBe(0);
    const p = s.geometry.getAttribute("position");
    expect(p).not.toBe(g.getAttribute("position")); // its own copy: the loader's geometry is never edited
    expect(g.getAttribute("position").getY(2)).toBeCloseTo(0.5, 6);
    // two new corners on the outline (z 49: x 121 on the long edge, x 127 on the short one), at the triangle's own height
    expect(p.count).toBe(5);
    const made = [3, 4].map((i) => [p.getX(i), p.getY(i), p.getZ(i)]).sort((a, b) => a[0]! - b[0]!);
    expect(made[0]![0]).toBeCloseTo(121, 5);
    expect(made[1]![0]).toBeCloseTo(127, 5);
    for (const m of made) {
      expect(m[1]).toBeCloseTo(-0.1, 6);
      expect(m[2]).toBeCloseTo(49, 6);
    }
    // nothing outside the outline moves; the inside corner sinks just under the lake's lawn (SINK_CLEAR), the piece with it
    expect(p.getY(0)).toBeCloseTo(-0.2, 6);
    expect(p.getY(1)).toBeCloseTo(-0.2, 6);
    expect(p.getY(2)).toBeCloseTo(-0.06, 5);
    // three triangles: the piece outside (a quad) and the piece inside, every one facing up as the original did
    const idx = s.geometry.index!;
    expect(idx.count).toBe(9);
    for (let t = 0; t < 3; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => idx.getX(t * 3 + k));
      const ux = p.getX(b!) - p.getX(a!), uz = p.getZ(b!) - p.getZ(a!), vx = p.getX(c!) - p.getX(a!), vz = p.getZ(c!) - p.getZ(a!);
      expect(uz * vx - ux * vz).toBeGreaterThan(0); // same winding (y of the cross product) as the triangle: (7,0,0) x (7,0,-7) = +49
    }
    // a triangle under the lake's ground, one outside the outline, and one where the lake's lawn is not: nothing to do
    expect(sinkUnderLake(geo([120, -1, 50, 127, -1, 50, 127, -1, 43]), 0, 0, 0, lawnTop, cut)).toBeNull();
    expect(sinkUnderLake(geo([120, 1, 60, 127, 1, 60, 127, 1, 53]), 0, 0, 0, lawnTop, cut)).toBeNull();
    expect(sinkUnderLake(geo([120, 1, 50, 127, 1, 50, 127, 1, 43]), 0, 0, 0, () => null, cut)).toBeNull();
    // the mesh's offset counts (a cell mesh at its own origin)
    expect(sinkUnderLake(geo([0, 0, 0, 7, 0, 0, 7, 0.7, -7]), 120, -0.2, 50, lawnTop, cut)!.geometry.getAttribute("position").getY(2) - 0.2).toBeCloseTo(-0.06, 5);
  });

  it("sinkUnderLake: an inside piece the lake's lawn covers all over that hangs from an edge a few cm over it goes, and a short apron takes the step under it", () => {
    // review 2026-12-04: such pieces lay 0-2 cm over the lake's lawn for metres from the outline (two lawns in the same pixels flicker).
    // The north edge's big triangle 5 cm over the lake's lawn: on the outline the step is 5 cm; within 2 cm of it the lawn is under
    const g = geo([120, 0.05, 50, 127, 0.05, 50, 127, 0.05, 43]);
    const s = sinkUnderLake(g, 0, 0, 0, lawnTop, cut)!;
    expect(s.clipped).toBe(1);
    expect(s.dropped).toBe(1);
    expect(s.apron).toBeGreaterThan(0);
    const p = s.geometry.getAttribute("position");
    for (const i of [0, 1]) expect(p.getY(i)).toBeCloseTo(0.05, 6);
    const surface = lawnTopOf([new Mesh(s.geometry)])!;
    for (let x = 121.25; x < 127; x += 0.5) {
      expect(surface(x, 49.1)).toBeCloseTo(0.05, 5); // the lawn outside, as it was
      expect(surface(x, 48.999), `(${x}, 48.999)`).not.toBeNull(); // no gap at the edge
      for (let z = 48.98; z > 46; z -= 0.02) {
        const y = surface(x, z);
        if (y !== null) expect(y, `(${x}, ${z})`).toBeLessThan(0);
      }
    }
  });

  it("sinkUnderLake: where the village stands a metre over the lake's lawn on the outline (a bank's end), the inside piece goes and an apron slopes from that edge down under the lake's lawn", () => {
    const g = geo([120, 1, 50, 127, 1, 50, 127, 1, 43]);
    const s = sinkUnderLake(g, 0, 0, 0, lawnTop, cut)!;
    expect(s.dropped).toBe(1); // the inside piece would hang from the 1 m edge over the lake: a slanted sheet
    expect(s.apron).toBeGreaterThan(0);
    const p = s.geometry.getAttribute("position");
    const idx = s.geometry.index!;
    // the original corners keep their places: nothing outside the outline moves
    for (const i of [0, 1]) expect(p.getY(i)).toBe(1);
    // every triangle faces up as the original did (the apron too: it runs the edge the other way round)
    let flat = 0;
    for (let t = 0; t < idx.count / 3; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => idx.getX(t * 3 + k));
      const ux = p.getX(b!) - p.getX(a!), uz = p.getZ(b!) - p.getZ(a!), vx = p.getX(c!) - p.getX(a!), vz = p.getZ(c!) - p.getZ(a!);
      const w = uz * vx - ux * vz;
      expect(w).toBeGreaterThan(-1e-9);
      if (w <= 1e-9) flat++;
    }
    expect(flat).toBe(0);
    // the apron: from the edge on the outline (x 121-127, z 49, 1 m up) down at APRON_SLOPE to under the lake's lawn (y 0), no gap on
    // the way, nothing of it outside the outline
    const surface = lawnTopOf([new Mesh(s.geometry)])!;
    for (let x = 121.25; x < 127; x += 0.5) {
      expect(surface(x, 49.1)).toBeCloseTo(1, 5); // the lawn outside, as it was
      let prev = 1;
      for (let z = 48.95; z > 46.5; z -= 0.05) {
        const y = surface(x, z);
        expect(y, `(${x}, ${z})`).not.toBeNull(); // no gap between the edge and where the apron is under the lake's lawn
        expect(y!).toBeLessThanOrEqual(prev + 1e-6);
        expect(1 - y!).toBeLessThanOrEqual(0.6 * (49 - z) + 0.12); // never steeper above the meadow than its slope (the last ring dips under it)
        prev = y!;
        if (y! < -0.02) break;
      }
      expect(prev, `(${x}): under the lake's lawn`).toBeLessThan(0);
    }
    for (let i = 0; i < p.count; i++) expect(p.getZ(i)).toBeLessThanOrEqual(50 + 1e-6);
  });

  it("sinkUnderLake: a corner shared with a triangle outside the outline never sinks (the old pits), and where the lake's lawn is not it moves a few cm at most", () => {
    // the bank's west face (x 108-112, z 45.5-50.5) and a triangle reaching into the hole from its corner on the outline (112, 45.5)
    const ridge = [{ minX: 95.5, maxX: 112, minZ: -69.5, maxZ: 45.5 }, { minX: 112, maxX: 190, minZ: -70, maxZ: 49 }];
    const low = () => 0.8;
    const g = geo([112, 3, 50.5, 112, 3, 45.5, 108, 1.61, 50.5]);
    // its corner on the outline is not strictly inside: it stays; its ridge edge (x 112) is on the outline from z 45.5 to 49 only, 2.2 m
    // over the lake's lawn there: an apron closes that part, none past z 49 (review 2026-12-04: the white triangle by the trees)
    const w = sinkUnderLake(g, 0, 0, 0, low, ridge)!;
    expect(w.sunk).toBe(0);
    expect(w.dropped).toBe(0);
    expect(w.apron).toBeGreaterThan(0);
    const wp = w.geometry.getAttribute("position");
    for (let i = 0; i < 3; i++) expect([wp.getX(i), wp.getY(i), wp.getZ(i)]).toEqual([g.getAttribute("position").getX(i), g.getAttribute("position").getY(i), g.getAttribute("position").getZ(i)]);
    for (let i = 3; i < wp.count; i++) {
      expect(wp.getZ(i)).toBeLessThanOrEqual(49 + 1e-6);
      expect(wp.getX(i)).toBeGreaterThanOrEqual(112 - 1e-6);
    }
    const ws = lawnTopOf([new Mesh(w.geometry)])!;
    for (let z = 45.6; z < 49; z += 0.2) {
      expect(ws(112.05, z), `(112.05, ${z})`).toBeGreaterThan(0.8);
      expect(ws(112.05, z)).toBeLessThan(3);
    }
    // a piece inside whose lake ground has a gap (a path): its corner sinks at most SEAM_UNCOVERED_MOVE where the gap is
    const gap = (x: number, z: number) => (z < 40 && x > 120 ? null : 0);
    const s = sinkUnderLake(geo([118, 1, 50, 126, 1, 50, 126, 1, 36]), 0, 0, 0, gap, ridge)!;
    expect(s.sunk).toBeGreaterThanOrEqual(1);
    const y = s.geometry.getAttribute("position").getY(2);
    expect(1 - y).toBeGreaterThan(0);
    expect(1 - y).toBeLessThanOrEqual(SEAM_UNCOVERED_MOVE + 1e-9);
  });

  it("patchVillage cuts and sinks the village lawn's straddling triangles with the seam's lawn height, and restore gives the original back", () => {
    const root = new Group();
    const lawnMat = new MeshBasicMaterial();
    lawnMat.name = "LM_grass";
    const cell = new Mesh(geo([120, -0.2, 50, 127, -0.2, 50, 127, 0.5, 43]), lawnMat);
    cell.name = "village_lm_11_8";
    root.add(cell);
    const original = cell.geometry;
    // without the lake lawn's height (the greybox's seam) nothing moves
    expect(patchVillage(root, DEFAULT_SEAM).stats.meshes).toBe(0);
    const patch = patchVillage(root, { ...DEFAULT_SEAM, holes: cut, lawnTop });
    expect(patch.stats.meshes).toBe(1);
    expect(patch.stats.trianglesRemoved).toBe(0);
    expect(cell.geometry).not.toBe(original);
    expect(cell.geometry.index!.count).toBe(9);
    expect(cell.geometry.getAttribute("position").getY(2)).toBeCloseTo(-0.06, 5);
    expect(original.getAttribute("position").getY(2)).toBeCloseTo(0.5, 6);
    patch.restore();
    expect(cell.geometry).toBe(original);
  });
});

describe("a tap on a fishing chair means that chair (seatTap)", () => {
  it("the tap lands on the chair's footprint: the walk goes to its own approach spot, from where it is offered", async () => {
    const { seatUnderTap, seatApproachGoal } = await import("../game/seatTap");
    const { villageGeometry, VILLAGE_LAYOUT } = await import("@caysonverse/shared/village/villageLayout");
    const { approachesSeat, SEAT_REACH } = await import("@caysonverse/shared/worldMap");
    const bad: string[] = [];
    for (let i = 0; i < 30; i++) {
      const idx = LAKE_SEAT_BASE + i;
      const s = VILLAGE_SEATS[idx]!;
      const f = { x: s.x - Math.sin(s.yaw) * 0.4, z: s.z - Math.cos(s.yaw) * 0.4 };
      const hit = seatUnderTap(VILLAGE_SEATS, f.x, 0.4, f.z);
      if (hit !== idx) bad.push(`${i}: tap -> ${hit}`);
      const goal = seatApproachGoal(VILLAGE_SEATS, idx, villageGeometry.obstacles, VILLAGE_LAYOUT.areas.village);
      if (!goal || !approachesSeat(s, goal.x, goal.z) || Math.hypot(goal.x - s.x, goal.z - s.z) > SEAT_REACH) bad.push(`${i}: goal ${JSON.stringify(goal)}`);
    }
    expect(bad).toEqual([]);
  }, 120_000);
});
