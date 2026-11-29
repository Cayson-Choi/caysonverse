import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Group, PerspectiveCamera, Sprite, Vector3 } from "three";
import { SPEECH_BUBBLE_MS, TYPING_TTL_MS } from "@caysonverse/shared/constants";
import { bubbleRegistry } from "./bubbleRegistry";
import {
  BUBBLE_GAP_M,
  DECLUTTER,
  NAMETAG_BASE_HEIGHT_M,
  NAMETAG_CAP,
  NAMETAG_HEIGHT,
  NAMETAG_HIGHLIGHT_MS,
  NAMETAG_OCCLUDED_OPACITY,
  NAMETAG_OCCLUSION_PER_FRAME,
  NAMETAG_SELECT_INTERVAL_MS,
  NAMETAG_TEXT_FRACTION,
  NAMETAG_TEXT_PX,
} from "./constants";
import {
  getNametagCostMs,
  labelEntries,
  nametagProbe,
  registerLabel,
  resetNametagCost,
  setNametagMode,
  type LabelEntry,
} from "./labelRegistry";
import type { Nametag } from "./nametag";
import { createNametagFrame, type NametagFrame } from "./nametagFrame";
import { distanceFade, nametagWorldHeight, pixelsPerMetre, viewDepth } from "./nametagLayout";
import { typingRegistry } from "./typing";
import { VILLAGE_ACTIVE_MAP, setActiveMap } from "./activeMap";
import { villageGeometry } from "@caysonverse/shared/village/villageLayout";

/**
 * The occlusion tests below cast against the active map's camera boxes: a plain test map with one 4 m divider wall at
 * x = 0 (north of its door gap) stands in for any wall (a wall is a camera box; only its place and height matter here).
 */
const DIVIDER_MAP = {
  geometry: {
    ...villageGeometry,
    cameraBoxes: [
      { minX: -0.25, maxX: 0.25, minZ: -18, maxZ: -2 },
      { minX: -0.25, maxX: 0.25, minZ: 2, maxZ: 18 },
    ],
  },
  zoneLabel: () => "",
};

const W = 1280;
const H = 720;
const FOV_RAD = (55 * Math.PI) / 180;
const DT = 1 / 60;

/** A Nametag stand-in: the real sprite geometry rules (centre-origin, scale = h × aspect), no canvas. */
interface FakeTag extends Nametag {
  opacity: number;
  highlight: boolean;
  typing: boolean;
  offsetM: number;
  /** The last text height (device px) the system asked the tag to rasterize at (NaN: never). */
  textDevicePx: number;
  /** How many times each per-frame setter has been called — a tag the system leaves alone shows no change. */
  calls: { opacity: number; height: number; offset: number; typing: number; highlight: number };
}
function fakeTag(aspect = 3, restY = NAMETAG_HEIGHT): FakeTag {
  const sprite = new Sprite();
  sprite.position.set(0, restY, 0);
  sprite.scale.set(NAMETAG_BASE_HEIGHT_M * aspect, NAMETAG_BASE_HEIGHT_M, 1);
  const tag: FakeTag = {
    sprite,
    opacity: 0,
    highlight: false,
    typing: false,
    offsetM: 0,
    textDevicePx: Number.NaN,
    calls: { opacity: 0, height: 0, offset: 0, typing: 0, highlight: 0 },
    setHeight(h) {
      tag.calls.height++;
      sprite.scale.set(h * aspect, h, 1);
    },
    setOpacity(o) {
      tag.calls.opacity++;
      tag.opacity = o;
      sprite.visible = o > 0.01;
    },
    setOffsetY(o) {
      tag.calls.offset++;
      tag.offsetM = o;
      sprite.position.y = restY + o;
    },
    setOffsetXZ(x, z) {
      sprite.position.x = x;
      sprite.position.z = z;
    },
    setHighlight(on) {
      tag.calls.highlight++;
      tag.highlight = on;
    },
    setTyping(on) {
      tag.calls.typing++;
      tag.typing = on;
    },
    setTextDevicePx(px) {
      tag.textDevicePx = px;
    },
    dispose() {},
  };
  return tag;
}

/** A speech bubble anchor that counts how often the system writes it. */
interface CountingAnchor {
  y: number;
  writes: number;
}
function countingAnchor(): CountingAnchor {
  let y = 2.5;
  const anchor: CountingAnchor = {
    writes: 0,
    get y() {
      return y;
    },
    set y(v: number) {
      y = v;
      anchor.writes++;
    },
  };
  return anchor;
}

interface Avatar {
  id: string;
  group: Group;
  tag: FakeTag;
  entry: LabelEntry;
  anchor: CountingAnchor;
  unregister: () => void;
}

const avatars: Avatar[] = [];

/** `heightM`: the avatar registers its own tag rest height (LabelEntry.heightM); omitted, the NAMETAG_HEIGHT fallback. */
function addAvatar(
  id: string,
  x: number,
  z: number,
  pinned = false,
  y = 0,
  parent?: Group,
  heightM?: number,
): Avatar {
  const group = new Group();
  group.position.set(x, y, z);
  parent?.add(group);
  const tag = fakeTag(3, heightM ?? NAMETAG_HEIGHT);
  group.add(tag.sprite);
  const anchor = countingAnchor();
  const entry: LabelEntry = {
    id,
    anchor: group,
    tag,
    pinned,
    bubbleAnchor: anchor,
    ...(heightM === undefined ? {} : { heightM }),
  };
  const avatar: Avatar = { id, group, tag, entry, anchor, unregister: registerLabel(entry) };
  avatars.push(avatar);
  return avatar;
}

const NO_CALLS = { opacity: 0, height: 0, offset: 0, typing: 0, highlight: 0 };

/** Zero a tag's setter call counters. */
function resetCalls(tag: FakeTag): void {
  tag.calls = { ...NO_CALLS };
}

/** Camera in the lecture hall (east of the x = 0 divider), looking north (-z), at eye height 3 m. */
function makeCamera(): PerspectiveCamera {
  const cam = new PerspectiveCamera(55, W / H, 0.1, 200);
  cam.position.set(8, 3, 12);
  cam.lookAt(8, 2.5, -20);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

let cam: PerspectiveCamera;
let frame: NametagFrame;
let now: number;

/** Run `n` frames of DT seconds each. */
function run(n: number): void {
  for (let i = 0; i < n; i++) {
    now += DT * 1000;
    frame.update(cam, W, H, DT, now);
  }
}

beforeEach(() => {
  cam = makeCamera();
  frame = createNametagFrame();
  now = 10_000;
  setNametagMode("nearby");
  resetNametagCost();
  setActiveMap(DIVIDER_MAP);
});

afterEach(() => {
  setActiveMap(VILLAGE_ACTIVE_MAP);
  for (const a of avatars.splice(0)) a.unregister();
  frame.reset();
  bubbleRegistry.clear();
  typingRegistry.clear();
  setNametagMode("nearby");
});

/** Students strung out in front of the camera at increasing distance, all inside the hall. */
function addStudents(n: number, firstZ = 6, stepZ = 0.5): Avatar[] {
  return Array.from({ length: n }, (_, i) =>
    addAvatar(`s${String(i).padStart(2, "0")}`, 8 + ((i % 5) - 2) * 1.2, firstZ - i * stepZ),
  );
}

describe("selection", () => {
  it("shows only the nearest 15 of 40 on-screen students; the rest dissolve to nothing", () => {
    const students = addStudents(40);
    run(40);
    const shown = students.filter((s) => s.tag.opacity > 0.01);
    expect(shown.length).toBe(NAMETAG_CAP);
    expect(shown.map((s) => s.id).sort()).toEqual(students.slice(0, NAMETAG_CAP).map((s) => s.id));
    for (const s of shown) expect(s.tag.opacity).toBeCloseTo(1, 5);
    for (const s of students.slice(NAMETAG_CAP)) expect(s.tag.sprite.visible).toBe(false);
  });

  it("a newly registered tag starts hidden and fades in rather than popping", () => {
    const a = addAvatar("a", 8, 4);
    run(1);
    expect(a.tag.opacity).toBeGreaterThan(0);
    expect(a.tag.opacity).toBeLessThan(0.2);
    run(30);
    expect(a.tag.opacity).toBeCloseTo(1, 5);
  });

  it("the pinned teacher is added on top of the nearest 15, even from afar", () => {
    const students = addStudents(20, 6, 0.3);
    const teacher = addAvatar("teacher", 11, -10, true); // ~22 m from the camera
    run(40);
    const shown = [...students, teacher].filter((s) => s.tag.opacity > 0.01);
    expect(shown.length).toBe(NAMETAG_CAP + 1);
    expect(teacher.tag.opacity).toBeCloseTo(1, 5);
    expect(nametagProbe.get("teacher")?.selected).toBe(true);
  });

  it("a pinned tag that is off screen (behind the camera) or past 30 m is not shown", () => {
    const behind = addAvatar("behind", 8, 18, true);
    const far = addAvatar("far", 8, -25, true); // ~37 m ahead
    addStudents(3);
    run(30);
    expect(behind.tag.sprite.visible).toBe(false);
    expect(far.tag.sprite.visible).toBe(false);
    expect(nametagProbe.get("behind")?.selected).toBe(false);
    expect(nametagProbe.get("far")?.selected).toBe(false);
  });

  it("a speaker beyond the nearest 15 is shown too, and drops again when the bubble ends", () => {
    const students = addStudents(30, 6, 0.4);
    const speaker = students[25];
    bubbleRegistry.set(speaker.id, "hello", now);
    run(40);
    expect(speaker.tag.opacity).toBeGreaterThan(0.99);
    run(Math.ceil(((SPEECH_BUBBLE_MS + 500) / 1000) * 60));
    expect(speaker.tag.sprite.visible).toBe(false);
  });

  it("mode 'off' hides everything; 'all' shows every tag in range, not just 15", () => {
    const students = addStudents(30, 6, 0.4);
    setNametagMode("all");
    run(40);
    expect(students.filter((s) => s.tag.opacity > 0.99).length).toBe(30);
    setNametagMode("off");
    run(40);
    expect(students.every((s) => !s.tag.sprite.visible)).toBe(true);
  });

  it("re-selects only every NAMETAG_SELECT_INTERVAL_MS (5 Hz)", () => {
    expect(NAMETAG_SELECT_INTERVAL_MS).toBe(200);
    const a = addAvatar("a", 8, 4);
    run(1); // the first frame runs a selection: "a" is chosen
    setNametagMode("off"); // takes effect at the NEXT selection tick, not before
    run(10); // 183 ms in: still inside the 200 ms interval, so the tag keeps rising
    const peak = a.tag.opacity;
    expect(peak).toBeGreaterThan(0.5);
    run(10); // the tick at 200 ms has run: the tag is on its way out
    expect(a.tag.opacity).toBeLessThan(peak);
  });
});

describe("distance and occlusion", () => {
  it("fades with the camera distance: 1 up to 25 m, 0.6 at 27 m, hidden at 30 m+", () => {
    const near = addAvatar("near", 8, 12 - 10);
    const mid = addAvatar("mid", 8, 12 - 27); // x = 8 straight ahead: head 27.01 m away
    run(60);
    expect(near.tag.opacity).toBeCloseTo(1, 5);
    expect(mid.tag.opacity).toBeCloseTo(distanceFade(Math.hypot(27, 3 - NAMETAG_HEIGHT)), 2);
    expect(mid.tag.opacity).toBeGreaterThan(0.5);
    expect(mid.tag.opacity).toBeLessThan(0.7);
  });

  it("dims a tag behind a wall to 35 % while a clear one stays at full opacity", () => {
    // The lounge/hall divider is the wall at x = 0 (north of its door): the camera (x = 8)
    // looks across it at this avatar, who is on screen but stands in the lounge.
    const hidden = addAvatar("hidden", -1, -6);
    const clear = addAvatar("clear", 8, 4);
    run(40);
    expect(clear.tag.opacity).toBeCloseTo(1, 5);
    expect(hidden.tag.opacity).toBeCloseTo(NAMETAG_OCCLUDED_OPACITY, 5);
    expect(nametagProbe.get("hidden")?.occluded).toBe(true);
    expect(nametagProbe.get("clear")?.occluded).toBe(false);
  });

  it("undims once the wall is no longer in the way", () => {
    const walker = addAvatar("walker", -1, -6);
    run(40);
    expect(walker.tag.opacity).toBeCloseTo(NAMETAG_OCCLUDED_OPACITY, 5);
    walker.group.position.set(4, 0, -6); // stepped over to the hall side of the divider
    run(40);
    expect(walker.tag.opacity).toBeCloseTo(1, 5);
    expect(nametagProbe.get("walker")?.occluded).toBe(false);
  });

  it("visits NAMETAG_OCCLUSION_PER_FRAME tags a frame: every one is checked within a few frames", () => {
    expect(NAMETAG_OCCLUSION_PER_FRAME).toBe(8);
    const behind = Array.from({ length: 20 }, (_, i) => addAvatar(`w${i}`, -4 - (i % 5), 8 - i * 0.3));
    run(1);
    const checkedAfterOne = behind.filter((a) => nametagProbe.get(a.id)?.occluded).length;
    expect(checkedAfterOne).toBe(NAMETAG_OCCLUSION_PER_FRAME);
    run(2); // 3 frames × 8 ≥ 20 labels
    expect(behind.every((a) => nametagProbe.get(a.id)?.occluded)).toBe(true);
  });
});

describe("size", () => {
  /** Projected height of the tag's TEXT in px, from the sprite's real scale and its depth at its real height. */
  function textPx(a: Avatar): number {
    const depth = viewDepth(
      cam.matrixWorld.elements,
      a.group.position.x,
      a.group.position.y + a.tag.sprite.position.y,
      a.group.position.z,
    );
    return a.tag.sprite.scale.y * NAMETAG_TEXT_FRACTION * pixelsPerMetre(depth, FOV_RAD, H);
  }

  it("a pinned (NPC-style) tag reads 12–16 px at 8 m, 20 m and 27 m, and fades with distance", () => {
    const at8 = addAvatar("npc:near", 8, 4, true);
    const at20 = addAvatar("npc:mid", 9, -8, true);
    const at27 = addAvatar("npc:far", 7, -15, true);
    run(60);
    for (const a of [at8, at20, at27]) {
      expect(textPx(a)).toBeGreaterThanOrEqual(NAMETAG_TEXT_PX.min - 0.01);
      expect(textPx(a)).toBeLessThanOrEqual(NAMETAG_TEXT_PX.max + 0.01);
    }
    expect(at8.tag.opacity).toBeCloseTo(1, 5);
    expect(at20.tag.opacity).toBeCloseTo(1, 5);
    expect(at27.tag.opacity).toBeGreaterThan(0.4);
    expect(at27.tag.opacity).toBeLessThan(0.8);
  });

  it("tells a shown tag its text's on-screen height in DEVICE px (text px × dpr), the size it is rasterized at", () => {
    const a = addAvatar("npc:near", 8, 4, true);
    for (const dpr of [1, 1.5, 2]) {
      for (let i = 0; i < 30; i++) {
        now += DT * 1000;
        frame.update(cam, W, H, DT, now, dpr);
      }
      expect(a.tag.textDevicePx).toBeCloseTo(textPx(a) * dpr, 5);
    }
    // a frame that does not pass a dpr is a dpr-1 canvas
    run(30);
    expect(a.tag.textDevicePx).toBeCloseTo(textPx(a), 5);
  });

  it("a hidden tag is not told any size (it would rasterize a look nobody sees)", () => {
    const far = addAvatar("s-far", 8, -40); // past the 30 m fade: never shown
    run(30);
    expect(far.tag.opacity).toBe(0);
    expect(far.tag.textDevicePx).toBeNaN();
  });

  it("measures at the tag's actual height: a tag lifted by stacking still reads 12–16 px", () => {
    const front = addAvatar("front", 8, 0);
    const back = addAvatar("back", 8, -0.4); // right behind: stacks on top of the first
    run(80);
    expect(back.tag.offsetM).toBeGreaterThan(0.05);
    expect(back.tag.sprite.position.y).toBeCloseTo(NAMETAG_HEIGHT + back.tag.offsetM, 9);
    for (const a of [front, back]) {
      expect(textPx(a)).toBeGreaterThanOrEqual(NAMETAG_TEXT_PX.min - 0.01);
      expect(textPx(a)).toBeLessThanOrEqual(NAMETAG_TEXT_PX.max + 0.01);
    }
  });

});

describe("stacking", () => {
  it("overlapping tags: the nearer keeps its place, the farther steps up out of the way", () => {
    const nearer = addAvatar("nearer", 8, 2);
    const farther = addAvatar("farther", 8.1, 1.6);
    run(80);
    expect(nearer.tag.offsetM).toBeCloseTo(0, 3);
    expect(farther.tag.offsetM).toBeGreaterThan(0.05);
  });

  it("tags that do not overlap stay at rest height", () => {
    const left = addAvatar("left", 5, 2);
    const right = addAvatar("right", 11, 2);
    run(80);
    expect(left.tag.offsetM).toBeCloseTo(0, 3);
    expect(right.tag.offsetM).toBeCloseTo(0, 3);
  });

  it("the lift eases in instead of snapping", () => {
    addAvatar("nearer", 8, 2);
    const farther = addAvatar("farther", 8.1, 1.6);
    run(80);
    const settled = farther.tag.offsetM;
    expect(settled).toBeGreaterThan(0.05);
    farther.group.position.set(20, 0, 2); // clear of the other tag…
    run(80);
    expect(farther.tag.offsetM).toBeCloseTo(0, 3);
    farther.group.position.set(8.1, 0, 1.6); // …and overlapping again
    run(13); // a 5 Hz tick has certainly run, but the smoothing has not finished
    expect(farther.tag.offsetM).toBeGreaterThan(0);
    expect(farther.tag.offsetM).toBeLessThan(settled * 0.999);
  });
});

describe("bus v3 (owner 2026-11-16: the name tags flickered in the bus): a moving camera, nothing else moving relative to it", () => {
  it("a lifted tag stays put frame after frame though the 5 Hz pass is the only one that refreshes the camera's matrix", () => {
    // camera, a nearer tag and a farther stacked one all ride the way the camera looks (-z) at 4.4 m/s, as in the moving bus
    // looking forward; the camera's position is moved every frame but its world matrix is left as it was (in the game the
    // renderer refreshes it after the frame's work, and the 5 Hz pass refreshes it itself)
    const near = addAvatar("near", 8, 2);
    const far = addAvatar("far", 8.1, 1.6);
    const offsets: number[] = [];
    const sizes: number[] = [];
    for (let i = 0; i < 120; i++) {
      const dz = -4.4 * DT;
      cam.position.z += dz;
      near.group.position.z += dz;
      far.group.position.z += dz;
      now += DT * 1000;
      frame.update(cam, W, H, DT, now);
      if (i >= 60) {
        offsets.push(far.tag.offsetM);
        sizes.push(far.tag.sprite.scale.y);
      }
    }
    expect(Math.max(...offsets)).toBeGreaterThan(0.05); // it is lifted
    expect(Math.max(...offsets) - Math.min(...offsets)).toBeLessThan(0.002); // and steady
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(0.002); // its size too
  });
});

describe("stacking under a pitched camera", () => {
  /** Screen y (px, down) of the world point (x, y, z) through `camera`. */
  function screenY(camera: PerspectiveCamera, x: number, y: number, z: number): number {
    const p = new Vector3(x, y, z).project(camera);
    return (0.5 - p.y / 2) * H;
  }

  it("lifts the farther tag by exactly its overlap in SCREEN px, ending gapPx above the nearer, even when the camera looks steeply down", () => {
    // 59 degrees down from 12 m up: the camera's up axis has world-Y of only ~0.5, so a lift
    // computed as px / pixelsPerMetre would move the tag half as far on screen as asked.
    cam.position.set(8, 12, 8);
    cam.lookAt(8, 2, 2);
    cam.updateMatrixWorld();
    expect(cam.matrixWorld.elements[5]).toBeLessThan(0.6);

    const nearer = addAvatar("nearer", 8, 2);
    const farther = addAvatar("farther", 8.1, 1.6);
    run(120);
    expect(farther.tag.offsetM).toBeGreaterThan(0.01);
    expect(nearer.tag.offsetM).toBe(0);

    const e = cam.matrixWorld.elements;
    const halfPx = (a: typeof nearer, x: number, z: number) =>
      (a.tag.sprite.scale.y * pixelsPerMetre(viewDepth(e, x, a.tag.sprite.position.y, z), FOV_RAD, H)) / 2;
    const nearTop = screenY(cam, 8, NAMETAG_HEIGHT, 2) - halfPx(nearer, 8, 2);
    const farBottom = screenY(cam, 8.1, NAMETAG_HEIGHT + farther.tag.offsetM, 1.6) + halfPx(farther, 8.1, 1.6);
    // touching: the stacking gap between them, not a whole tag height more
    expect(nearTop - farBottom).toBeGreaterThan(DECLUTTER.gapPx - 0.6);
    expect(nearTop - farBottom).toBeLessThan(DECLUTTER.gapPx + 0.6);
  });
});

describe("speech bubble anchor", () => {
  it("sits just above the tag's top edge", () => {
    const a = addAvatar("a", 8, 4);
    run(30);
    const top = a.tag.sprite.position.y + a.tag.sprite.scale.y / 2;
    expect(a.entry.bubbleAnchor.y).toBeCloseTo(top + BUBBLE_GAP_M, 9);
  });

  it("tracks the tag when it is stacked and lifted", () => {
    addAvatar("nearer", 8, 2);
    const farther = addAvatar("farther", 8.1, 1.6);
    run(80);
    expect(farther.tag.offsetM).toBeGreaterThan(0.05);
    const top = farther.tag.sprite.position.y + farther.tag.sprite.scale.y / 2;
    expect(farther.entry.bubbleAnchor.y).toBeCloseTo(top + BUBBLE_GAP_M, 9);
    expect(farther.entry.bubbleAnchor.y).toBeGreaterThan(NAMETAG_HEIGHT + 0.05 + BUBBLE_GAP_M);
  });

  it("grows with the tag at distance (the tag gets taller to keep its 12 px text)", () => {
    const near = addAvatar("near", 8, 6);
    const far = addAvatar("far", 8, -12);
    run(40);
    expect(far.entry.bubbleAnchor.y).toBeGreaterThan(near.entry.bubbleAnchor.y);
  });
});

describe("per-avatar tag height (LabelEntry.heightM)", () => {
  /** The tag's text height in px, measured at the tag's real position. */
  function textPxOf(a: Avatar): number {
    const depth = viewDepth(
      cam.matrixWorld.elements,
      a.group.position.x,
      a.group.position.y + a.tag.sprite.position.y,
      a.group.position.z,
    );
    return a.tag.sprite.scale.y * NAMETAG_TEXT_FRACTION * pixelsPerMetre(depth, FOV_RAD, H);
  }

  /** A camera 12 m up looking down at the avatars: depth changes a lot with the tag's height. */
  function lookDown(): void {
    cam.position.set(8, 12, 8);
    cam.lookAt(8, 2, 2);
    cam.updateMatrixWorld();
  }

  it("rests the tag at the registered height and publishes the bubble anchor above THAT tag", () => {
    const plain = addAvatar("plain", 5, 4);
    const tall = addAvatar("tall", 11, 4, false, 0, undefined, 3.0);
    run(40);
    expect(plain.tag.sprite.position.y).toBe(NAMETAG_HEIGHT);
    expect(tall.tag.sprite.position.y).toBe(3.0);
    expect(tall.tag.offsetM).toBeCloseTo(0, 6);
    for (const a of [plain, tall]) {
      const top = a.tag.sprite.position.y + a.tag.sprite.scale.y / 2;
      expect(a.entry.bubbleAnchor.y).toBeCloseTo(top + BUBBLE_GAP_M, 9);
    }
    // same distance, same tag size: the bubble sits exactly as much higher as the tag does
    expect(tall.entry.bubbleAnchor.y - plain.entry.bubbleAnchor.y).toBeCloseTo(3.0 - NAMETAG_HEIGHT, 2);
    // the DEV probe reports the same numbers
    expect(nametagProbe.get("tall")?.tagTopM).toBeCloseTo(tall.tag.sprite.position.y + tall.tag.sprite.scale.y / 2, 9);
    expect(nametagProbe.get("tall")?.bubbleM).toBeCloseTo(tall.entry.bubbleAnchor.y, 9);
  });

  it("sizes the tag from its depth at the registered height, not at NAMETAG_HEIGHT", () => {
    lookDown();
    const plain = addAvatar("plain", 8, 2);
    const tall = addAvatar("tall", 12, 2, false, 0, undefined, 4.0);
    run(60);
    const e = cam.matrixWorld.elements;
    const wantTall = nametagWorldHeight(viewDepth(e, 12, 4.0, 2), FOV_RAD, H);
    const atFallback = nametagWorldHeight(viewDepth(e, 12, NAMETAG_HEIGHT, 2), FOV_RAD, H);
    expect(wantTall).not.toBeCloseTo(atFallback, 3); // the two depths really give different sizes here
    expect(tall.tag.sprite.scale.y).toBeCloseTo(wantTall, 9);
    expect(plain.tag.sprite.scale.y).toBeCloseTo(
      nametagWorldHeight(viewDepth(e, 8, NAMETAG_HEIGHT, 2), FOV_RAD, H),
      9,
    );
    for (const a of [plain, tall]) {
      expect(textPxOf(a)).toBeGreaterThanOrEqual(NAMETAG_TEXT_PX.min - 0.01);
      expect(textPxOf(a)).toBeLessThanOrEqual(NAMETAG_TEXT_PX.max + 0.01);
    }
  });

  it("declutters by the registered heads: a tall avatar's tag does not stack on a short one standing in line with it", () => {
    lookDown();
    addAvatar("short", 8, 2);
    const tall = addAvatar("tall", 8.05, 2, false, 0, undefined, 3.4); // same spot, head far above the other
    const same = addAvatar("same", 8.1, 1.95, false, 0, undefined, NAMETAG_HEIGHT); // registers the SAME head height
    run(120);
    // the control: a head at the same height as "short" overlaps it and steps up …
    expect(same.tag.offsetM).toBeGreaterThan(0.05);
    // … while the head a metre higher needs no lift
    expect(tall.tag.offsetM).toBeCloseTo(0, 3);
  });

  it("casts the occlusion ray to the registered head: a tag above the wall top is not dimmed", () => {
    // the hall/lounge divider (x = 0) is WALL_HEIGHT (4 m) tall; the camera (8, 3, 12) looks across it
    const low = addAvatar("low", -1, -6); // head at 2.1 m: behind the wall
    const high = addAvatar("high", -1, -6.2, false, 0, undefined, 7.5); // head over the wall's top edge
    run(40);
    expect(nametagProbe.get("low")?.occluded).toBe(true);
    expect(low.tag.opacity).toBeCloseTo(NAMETAG_OCCLUDED_OPACITY, 5);
    expect(nametagProbe.get("high")?.occluded).toBe(false);
    expect(high.tag.opacity).toBeCloseTo(1, 5);
  });

  it("a hidden speaker's bubble anchor follows the tag it would have at its registered height", () => {
    const far = addAvatar("far", 8, -25, false, 0, undefined, 3.1); // ~37 m ahead: never selected
    addStudents(3);
    run(10);
    expect(far.tag.sprite.visible).toBe(false);
    bubbleRegistry.set("far", "hello from afar", now);
    run(3);
    const depth = viewDepth(cam.matrixWorld.elements, 8, 3.1, -25);
    const h = nametagWorldHeight(depth, FOV_RAD, H);
    expect(far.entry.bubbleAnchor.y).toBeCloseTo(3.1 + h / 2 + BUBBLE_GAP_M, 9);
  });

  it("a tag that registers no height keeps the NAMETAG_HEIGHT fallback", () => {
    const a = addAvatar("a", 8, 4);
    expect(a.entry.heightM).toBeUndefined();
    run(40);
    expect(a.tag.sprite.position.y).toBe(NAMETAG_HEIGHT);
    expect(a.entry.bubbleAnchor.y).toBeCloseTo(NAMETAG_HEIGHT + a.tag.sprite.scale.y / 2 + BUBBLE_GAP_M, 9);
    expect(nametagProbe.get("a")?.tagTopM).toBeCloseTo(NAMETAG_HEIGHT + a.tag.sprite.scale.y / 2, 9);
  });
});

describe("typing and highlight", () => {
  it("shows the typing '…' on a visible tag while the player types, and clears it at the TTL", () => {
    const a = addAvatar("a", 8, 4);
    run(30);
    expect(a.tag.typing).toBe(false);
    typingRegistry.set("a", now);
    run(2);
    expect(a.tag.typing).toBe(true);
    now += TYPING_TTL_MS;
    run(2); // the jump can land on a selection pass, which leaves look changes to the next frame
    expect(a.tag.typing).toBe(false);
  });

  it("highlights the tag for NAMETAG_HIGHLIGHT_MS after its owner speaks", () => {
    const a = addAvatar("a", 8, 4);
    run(30);
    expect(a.tag.highlight).toBe(false);
    bubbleRegistry.set("a", "hi there", now);
    run(3);
    expect(a.tag.highlight).toBe(true);
    run(Math.floor((NAMETAG_HIGHLIGHT_MS / 1000) * 60) - 20);
    expect(a.tag.highlight).toBe(true); // ~0.7 s in
    run(30); // ~1.2 s in
    expect(a.tag.highlight).toBe(false);
  });

  it("a second message restarts the highlight", () => {
    const a = addAvatar("a", 8, 4);
    run(30);
    bubbleRegistry.set("a", "one", now);
    run(80); // 1.3 s: highlight over, bubble still up
    expect(a.tag.highlight).toBe(false);
    bubbleRegistry.set("a", "two", now);
    run(2);
    expect(a.tag.highlight).toBe(true);
  });

  it("a tag that only now comes into view does not light up for something said seconds ago", () => {
    const a = addAvatar("a", 8, 4);
    bubbleRegistry.set("a", "old news", now);
    setNametagMode("off");
    run(60 * 3); // 3 s with the tag hidden
    setNametagMode("nearby");
    run(40);
    expect(a.tag.opacity).toBeGreaterThan(0.99);
    expect(a.tag.highlight).toBe(false);
  });

  it("leaves a hidden tag's look alone (swapping looks rasterizes a texture)", () => {
    const far = addAvatar("far", 8, -25); // ~37 m: never shown
    typingRegistry.set("far", now);
    bubbleRegistry.set("far", "hi", now);
    run(30);
    expect(far.tag.typing).toBe(false);
    expect(far.tag.highlight).toBe(false);
  });
});

describe("dormant tags", () => {
  it("a tag that is hidden and at rest is not touched frame after frame", () => {
    const students = addStudents(40);
    run(40); // the nearest 15 are up; the other 25 never were
    const shown = students.slice(0, NAMETAG_CAP);
    const dormant = students.slice(NAMETAG_CAP);
    [...shown, ...dormant].forEach((a) => {
      resetCalls(a.tag);
      a.anchor.writes = 0;
    });
    run(30);
    for (const a of dormant) {
      expect(a.tag.calls).toEqual(NO_CALLS);
      expect(a.anchor.writes).toBe(0); // not even the bubble anchor: nobody is speaking
    }
    for (const a of shown) {
      expect(a.tag.calls.opacity).toBe(30);
      expect(a.tag.calls.height).toBe(30);
      expect(a.anchor.writes).toBe(30);
    }
  });

  it("with the tags off, nothing is touched once they have faded away", () => {
    const students = addStudents(30, 6, 0.4);
    run(30);
    setNametagMode("off");
    run(60); // the next selection pass drops everyone, then they dissolve
    expect(students.every((a) => !a.tag.sprite.visible)).toBe(true);
    students.forEach((a) => {
      resetCalls(a.tag);
      a.anchor.writes = 0;
    });
    run(30);
    for (const a of students) {
      expect(a.tag.calls).toEqual(NO_CALLS);
      expect(a.anchor.writes).toBe(0);
    }
  });

  it("a dormant tag wakes at the next selection pass, and sleeps again after it fades", () => {
    const students = addStudents(30, 6, 0.4);
    setNametagMode("off");
    run(40);
    const far = students[29];
    resetCalls(far.tag);
    run(10);
    expect(far.tag.calls.opacity).toBe(0);
    setNametagMode("all");
    run(30);
    expect(far.tag.opacity).toBeCloseTo(1, 5);
    expect(far.tag.calls.opacity).toBeGreaterThan(10);
    setNametagMode("off");
    run(80); // its stacking lift (in a 30-tag grid it may be several moves high) eases back to rest
    expect(far.tag.sprite.visible).toBe(false);
    resetCalls(far.tag);
    run(20);
    expect(far.tag.calls.opacity).toBe(0);
  });

  it("selection still sees where a dormant tag has moved to", () => {
    const students = addStudents(40);
    run(40);
    const walker = students[39]; // 20 m out: dormant
    expect(walker.tag.sprite.visible).toBe(false);
    walker.group.position.set(8, 0, 9); // now the nearest of all
    run(40);
    expect(nametagProbe.get(walker.id)?.selected).toBe(true);
    expect(walker.tag.opacity).toBeCloseTo(1, 5);
    expect(students.filter((a) => a.tag.opacity > 0.01).length).toBe(NAMETAG_CAP);
  });

  it("a hidden speaker's bubble anchor still follows the tag it would have", () => {
    const far = addAvatar("far", 8, -25); // ~37 m ahead: never selected
    addStudents(3);
    run(10);
    expect(far.tag.sprite.visible).toBe(false);
    bubbleRegistry.set("far", "hello from afar", now);
    run(3);
    const expectAnchor = (z: number): number => {
      const depth = viewDepth(cam.matrixWorld.elements, 8, NAMETAG_HEIGHT, z);
      const h = nametagWorldHeight(depth, FOV_RAD, H);
      return NAMETAG_HEIGHT + h / 2 + BUBBLE_GAP_M;
    };
    expect(far.entry.bubbleAnchor.y).toBeCloseTo(expectAnchor(-25), 9);
    far.group.position.set(8, 0, -40); // walks off: the tag would grow to keep its text readable
    run(3);
    expect(far.entry.bubbleAnchor.y).toBeCloseTo(expectAnchor(-40), 9);
    expect(far.entry.bubbleAnchor.y).toBeGreaterThan(expectAnchor(-25));
    expect(far.tag.sprite.visible).toBe(false);
    expect(nametagProbe.get("far")?.selected).toBe(false);
  });

  it("a lifted tag returns exactly to rest, and then needs no more updates", () => {
    addAvatar("nearer", 8, 2);
    const farther = addAvatar("farther", 8.1, 1.6);
    run(80);
    expect(farther.tag.offsetM).toBeGreaterThan(0.05);
    farther.group.position.set(20, 0, 2); // clear of the other tag
    run(80);
    expect(farther.tag.offsetM).toBe(0);
    expect(farther.tag.sprite.position.y).toBe(NAMETAG_HEIGHT);
    setNametagMode("off");
    run(60);
    resetCalls(farther.tag);
    run(10);
    expect(farther.tag.calls.offset).toBe(0);
  });

  it("every tag still gets its wall check, hidden ones too (8 a frame, round-robin)", () => {
    const behind = Array.from({ length: 20 }, (_, i) => addAvatar(`w${i}`, -4 - (i % 5), 8 - i * 0.3));
    setNametagMode("off"); // nobody is shown, so every tag is dormant
    run(3);
    expect(behind.every((a) => nametagProbe.get(a.id)?.occluded)).toBe(true);
    behind.forEach((a, i) => a.group.position.set(4 + (i % 5), 0, 6)); // the hall side of the divider
    run(3);
    expect(behind.every((a) => !nametagProbe.get(a.id)?.occluded)).toBe(true);
  });
});

describe("heads under a parent group", () => {
  it("uses the parent's world transform, the same frame the parent moves", () => {
    const parent = new Group();
    const kid = addAvatar("kid", 8, -5, false, 0, parent);
    addAvatar("other", 8.5, 3);
    run(40);
    expect(kid.tag.opacity).toBeCloseTo(1, 5);
    parent.position.set(0, 0, -40); // world z = -45: ~57 m from the camera
    run(40);
    expect(nametagProbe.get("kid")?.selected).toBe(false);
    expect(kid.tag.sprite.visible).toBe(false);
    parent.position.set(0, 0, 0);
    parent.rotation.y = Math.PI; // the local (8, -5) now lands at (-8, 5): well off to the left of the view
    run(40);
    expect(nametagProbe.get("kid")?.selected).toBe(false);
    expect(kid.tag.sprite.visible).toBe(false);
    parent.rotation.y = 0;
    run(40);
    expect(nametagProbe.get("kid")?.selected).toBe(true);
    expect(kid.tag.opacity).toBeCloseTo(1, 5);
  });

  it("a nested parent chain works, and the occlusion check uses the world position", () => {
    const outer = new Group();
    outer.position.set(-10, 0, 0);
    const inner = new Group();
    inner.position.set(9, 0, -6); // world (-1, 0, -6): the lounge, behind the divider wall
    outer.add(inner);
    const kid = addAvatar("kid", 0, 0, false, 0, inner);
    run(40);
    expect(nametagProbe.get("kid")?.occluded).toBe(true);
    expect(kid.tag.opacity).toBeCloseTo(NAMETAG_OCCLUDED_OPACITY, 5);
  });

  it("an anchor whose matrix is set by hand is read through three's own world position", () => {
    const hand = addAvatar("hand", 0, 0);
    hand.group.matrixAutoUpdate = false;
    hand.group.matrix.makeTranslation(8, 0, 4);
    hand.group.matrixWorld.copy(hand.group.matrix);
    addAvatar("other", 9, 3);
    run(40);
    expect(nametagProbe.get("hand")?.selected).toBe(true);
    expect(hand.tag.opacity).toBeCloseTo(1, 5);
  });
});

describe("look changes and the selection pass", () => {
  it("the typing '…' shows within two frames whatever the frame the selection pass falls on", () => {
    for (let phase = 0; phase < 13; phase++) {
      const a = addAvatar(`t${phase}`, 8 + (phase - 6) * 0.6, 4);
      run(30 + phase);
      expect(a.tag.typing).toBe(false);
      typingRegistry.set(a.id, now);
      run(2);
      expect(a.tag.typing).toBe(true);
    }
  });

  it("a look change waits out the frame that runs the selection pass", () => {
    const a = addAvatar("a", 8, 4);
    typingRegistry.set("a", now);
    run(1); // the very first frame runs a selection pass: the tag comes up, its look waits
    expect(a.tag.opacity).toBeGreaterThan(0.01);
    expect(a.tag.typing).toBe(false);
    run(1);
    expect(a.tag.typing).toBe(true);
  });

  it("a very low frame rate cannot starve look changes: with every frame a selection pass they still land", () => {
    const a = addAvatar("a", 8, 4);
    const slowFrame = (): void => {
      now += 500;
      frame.update(cam, W, H, 0.5, now);
    };
    for (let i = 0; i < 5; i++) slowFrame();
    expect(a.tag.typing).toBe(false);
    typingRegistry.set("a", now);
    slowFrame();
    slowFrame();
    expect(a.tag.typing).toBe(true);
  });
});

describe("registry and bookkeeping", () => {
  it("forgets a tag that unregisters, and picks up one that registers", () => {
    const a = addAvatar("a", 8, 4);
    run(10);
    expect(nametagProbe.has("a")).toBe(true);
    a.unregister();
    run(1);
    expect(nametagProbe.has("a")).toBe(false);
    const before = a.tag.opacity;
    run(10);
    expect(a.tag.opacity).toBe(before); // no longer driven
    addAvatar("b", 8, 4);
    run(1);
    expect(nametagProbe.has("b")).toBe(true);
    expect(labelEntries().length).toBe(1);
  });

  it("one label leaving as another joins in the same frame does not leak state", () => {
    const a = addAvatar("a", 8, 4);
    run(5);
    a.unregister();
    addAvatar("b", 8, 4);
    run(1);
    expect([...nametagProbe.keys()]).toEqual(["b"]);
  });

  it("reset() forgets everything; the next update starts afresh", () => {
    addAvatar("a", 8, 4);
    run(10);
    frame.reset();
    expect(nametagProbe.size).toBe(0);
    run(1);
    expect(nametagProbe.has("a")).toBe(true);
  });

  it("records the frame cost in a 120-frame average (DEV)", () => {
    addStudents(10);
    expect(getNametagCostMs()).toBe(0);
    run(5);
    expect(Number.isFinite(getNametagCostMs())).toBe(true);
    expect(getNametagCostMs()).toBeGreaterThanOrEqual(0);
  });

  it("does nothing, and does not throw, with no labels", () => {
    expect(() => run(5)).not.toThrow();
  });
});
