/**
 * e2e/approach-flicker.mjs — walking up to a building while looking at it must be visually stable (owner 2026-11-30: walking from the plaza
 * to 케이슨 카페 at night on his phone, the café's rooms seemed to switch their lights on and off and the whole screen kept flashing).
 *
 *   CV_CLIENT_URL=http://localhost:5641 node e2e/approach-flicker.mjs [--out=D:/ClaudeCode/tmpshots/fix1130/cafeflicker] [--label=after]
 *       [--only=phone-night-cafe] [--strip]
 *
 * For each case (phone 390x844 / PC 1280x800, night / day; the café, and the memorial hall and a house) the avatar walks toward the building
 * at walking speed while the camera follows it. An in-page recorder samples every frame: the renderer's program count (a growth after the
 * warm-up = a shader compile in the walk: a hitch and, when the lights' count changed, every lit material re-lit at once), the scene's
 * lights in force (count and the set of them: a light that appears or leaves = a lighting pop over the whole scene), the drawing buffer's
 * pixel ratio and size (a quality / resolution tier step), and the café facade's state. Meanwhile screenshots (~5-8 fps) give the mean
 * luma of the whole frame and of the building's region on screen; the frame-to-frame jumps are measured.
 * Asserts, per case: no program growth after warm-up, no change in the lights in force, no pixel-ratio change, no brightness jump above
 * JUMP (luma 0..255) in the building region, nor over the whole frame.
 * --strip also writes a frame strip (every 4th screenshot) per case to --out.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DESKTOP, IPHONE_UA, createRun, launchBrowser, openPlayer, pos, sleep, walkAndWait, walkTo } from "./lib/common.mjs";
import { joinVillage } from "./lib/village.mjs";

const require = createRequire(import.meta.url);
const { PNG } = require("playwright-core/lib/utilsBundle");

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const OUT = arg("out", "D:/ClaudeCode/tmpshots/fix1130/cafeflicker");
const LABEL = arg("label", "run");
const ONLY = arg("only", "");
const STRIP = process.argv.includes("--strip");
mkdirSync(OUT, { recursive: true });

const PHONE_390 = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: IPHONE_UA };
const NIGHT = "2026-11-20T22:30";
const DAY = "2026-11-20T12:30";
/** A brightness step (mean luma 0..255) between two screenshots (up to 250 ms apart) that reads as a flash. Walking changes the view smoothly. */
const JUMP_REGION = 12;
const JUMP_FRAME = 25;
/**
 * A room streamed in behind a building's glass brings its own programs; they are compiled off the main thread before its panes fade clear
 * (portal/showFade.ts `whenDrawable`). Program steps within this long (ms) after a showcase starts reading a room are those; any other
 * growth (a light-count change re-lighting every material, a material swap) is the failure.
 */
const SHOWCASE_COMPILE_MS = 6000;
/** Program steps allowed outside the showcases' windows (the warm-up's tail). */
const STRAY_PROGRAMS = 2;

/** Buildings: the approach route (the last leg is the measured walk) and the building's box (village frame) for its screen region. */
const BUILDINGS = {
  // from the plaza's spawn (58 m from the café: its rooms not drawn yet) across the plaza and the road toward the café (door at 46.6, -15.1;
  // the building x 46.6..60.2, z -21.9..-8.3), short of the bus stop's banners (they sweep across the camera: not a flicker). The measured
  // region is the front's upper-window band (where the lit glow met the room): above the bus, the terrace parasols and the banners
  cafe: { route: [], walk: [[20, -8], [31, -12]], box: { x0: 46.2, x1: 47.0, y0: 4.3, y1: 7.7, z0: -21.9, z1: -8.3 } },
  // the memorial hall, south of the plaza (DOOR_ROUTE's end at the door 0, -50.8)
  hall: { route: [[-14, -20]], walk: [[0, -33], [0, -46]], box: { x0: -14, x1: 14, y0: 0, y1: 12, z0: -70, z1: -51 } },
};
const CASES = [
  ["phone-night-cafe", PHONE_390, NIGHT, "cafe"],
  ["phone-day-cafe", PHONE_390, DAY, "cafe"],
  ["pc-night-cafe", DESKTOP, NIGHT, "cafe"],
  ["pc-day-cafe", DESKTOP, DAY, "cafe"],
  ["phone-night-hall", PHONE_390, NIGHT, "hall"],
].filter(([n]) => !ONLY || ONLY.split(",").includes(n));

/** The in-page recorder: one row per frame (rAF), the lights read from the scene's light list every frame. */
async function startRecorder(p, box) {
  await p.page.evaluate((box) => {
    const { gl, scene } = window.__cvThree();
    const rows = (window.__flickRows = []);
    const corners = [];
    const face = [(box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2];
    for (const x of [box.x0, box.x1]) for (const y of [box.y0, box.y1]) for (const z of [box.z0, box.z1]) corners.push([x, y, z]);
    window.__flickRegion = () => {
      const { camera } = window.__cvThree();
      const c = gl.domElement.getBoundingClientRect();
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, behind = 0;
      const v = camera.position.clone();
      for (const [x, y, z] of corners) {
        v.set(x, y, z).project(camera);
        if (v.z > 1) behind++;
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      }
      if (behind) return null;
      const cl = (a) => Math.max(-1, Math.min(1, a));
      return { x0: ((cl(x0) + 1) / 2) * c.width, x1: ((cl(x1) + 1) / 2) * c.width, y0: ((1 - cl(y1)) / 2) * c.height, y1: ((1 - cl(y0)) / 2) * c.height };
    };
    let lights = [];
    let lightsAt = -1;
    const t0 = performance.now();
    const tick = () => {
      if (window.__flickStop) return;
      const now = performance.now();
      // the camera looks at the building all the way (the owner was looking at the café as he walked)
      const orbit = window.__cvOrbitLive?.();
      const me = window.__cv?.getPos?.();
      if (orbit && me) orbit.yaw = Math.atan2(-(face[0] - me.x), -(face[1] - me.z));
      // the scene's lights (re-listed twice a second: a light added later is caught), their state read every frame
      if (now - lightsAt > 500) {
        lights = [];
        scene.traverse((o) => o.isLight && lights.push(o));
        lightsAt = now;
      }
      let on = 0;
      const ids = [];
      for (const l of lights) {
        let vis = l.visible && l.intensity > 0;
        for (let q = l.parent; vis && q; q = q.parent) vis = q.visible;
        if (vis && l.parent) {
          on++;
          if (!l.isAmbientLight && !l.isHemisphereLight) ids.push(l.type[0] + l.id);
        }
      }
      const cafe = window.__cvCafeFacade?.();
      rows.push({
        t: Math.round(now - t0),
        dt: Math.round(now - (window.__flickLast ?? now)),
        prog: gl.info.programs?.length ?? -1,
        lights: on,
        set: ids.join(","),
        dpr: gl.getPixelRatio(),
        w: gl.domElement.width,
        cafeNear: cafe ? (cafe.near ? 1 : 0) : -1,
        cafeRooms: cafe ? cafe.rooms.length : -1,
        cafeOpaque: cafe ? Math.round(cafe.opaque * 100) / 100 : -1,
        kitchen: cafe ? (cafe.kitchen.shown ? 1 : 0) : -1,
        rooms: (() => { const r = window.__cvRoomShowcase?.(); return r ? `${r.shown.join("+")}|${r.wanted.join("+")}` : ""; })(),
        house: (() => { const h = window.__cvHouseShowcase?.(); return h ? `${h.shown}|${h.wanted}` : ""; })(),
        memorial: window.__cvMemorialShown ? 1 : 0,
      });
      window.__flickLast = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, box);
}

function luma(png, r) {
  const { width, height, data } = png;
  const x0 = Math.max(0, Math.floor(r?.x0 ?? 0)), x1 = Math.min(width, Math.ceil(r?.x1 ?? width));
  const y0 = Math.max(0, Math.floor(r?.y0 ?? 0)), y1 = Math.min(height, Math.ceil(r?.y1 ?? height));
  let s = 0, n = 0;
  for (let y = y0; y < y1; y += 2)
    for (let x = x0; x < x1; x += 2) {
      const i = (y * width + x) * 4;
      s += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      n++;
    }
  return n ? s / n : 0;
}

function stripOf(frames, file) {
  const pick = frames.filter((_, i) => i % 4 === 0).slice(0, 12);
  if (!pick.length) return;
  const sc = 2; // every frame down-sampled by 2
  const w = Math.floor(pick[0].png.width / sc), h = Math.floor(pick[0].png.height / sc);
  const out = new PNG({ width: w * pick.length + 4 * (pick.length - 1), height: h });
  pick.forEach((f, k) => {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const si = (y * sc * f.png.width + x * sc) * 4;
        const di = (y * out.width + k * (w + 4) + x) * 4;
        for (let c = 0; c < 4; c++) out.data[di + c] = f.png.data[si + c];
      }
  });
  writeFileSync(file, PNG.sync.write(out));
}

const run = createRun("approach-flicker");
const browser = await launchBrowser();
const results = [];
let failures = 0;
for (const [name, device, time, which] of CASES) {
  const b = BUILDINGS[which];
  const p = await openPlayer(browser, run, { tag: name, device, settings: device === DESKTOP ? { graphics: "high" } : {} });
  await joinVillage(p, "flk", time);
  // the entry's loading screen lifted (it covers the first compiles), then a warm-up: what the start of the walk needs is compiled
  await p.page.waitForFunction(() => !document.querySelector("[data-testid='village-loader']"), null, { timeout: 120000, polling: 300 });
  for (const [x, z] of b.route) await walkAndWait(p, x, z, 80000, 1.3);
  await sleep(6000); // warm-up: what the start of the walk needs is compiled
  await startRecorder(p, b.box);
  await sleep(600);
  const frames = [];
  const legs = [...b.walk];
  await walkTo(p, ...legs.shift());
  const t0 = Date.now();
  let idleSince = 0;
  while (Date.now() - t0 < 60000) {
    const region = await p.page.evaluate(() => window.__flickRegion());
    const buf = await p.page.screenshot({ scale: "css" });
    const png = PNG.sync.read(buf);
    frames.push({ t: Date.now() - t0, png, region, whole: luma(png), area: region ? luma(png, region) : null, buf });
    const target = await p.page.evaluate(() => window.__cvClickTarget());
    if (target === null) {
      if (legs.length) await walkTo(p, ...legs.shift());
      else if (!idleSince) idleSince = Date.now();
      else if (Date.now() - idleSince > 2500) break;
    }
  }
  console.log(name, 'regions', JSON.stringify(frames.filter((_, i) => i % 30 === 0).map((f) => f.region)));
  const rows = await p.page.evaluate(() => ((window.__flickStop = true), window.__flickRows));
  const at = await pos(p);
  await p.ctx.close();
  // the numbers
  const progs = rows.map((r) => r.prog);
  const progGrowth = Math.max(...progs) - progs[0];
  // the showcases' reads (the café's rooms wanted, a lot's or a house's rooms wanted, the memorial hall drawn)
  const reads = rows.filter((r, i) => i && (r.cafeNear !== rows[i - 1].cafeNear || r.rooms.split("|")[1] !== rows[i - 1].rooms.split("|")[1] || r.house.split("|")[1] !== rows[i - 1].house.split("|")[1] || r.memorial !== rows[i - 1].memorial)).map((r) => r.t);
  const stray = rows.reduce((n, r, i) => n + (i && r.prog > rows[i - 1].prog && !reads.some((t) => r.t >= t && r.t - t <= SHOWCASE_COMPILE_MS) ? r.prog - rows[i - 1].prog : 0), 0);
  const lightChanges = rows.filter((r, i) => i && (r.lights !== rows[i - 1].lights || r.set !== rows[i - 1].set)).length;
  const lightCounts = [...new Set(rows.map((r) => r.lights))];
  const dprChanges = rows.filter((r, i) => i && (r.dpr !== rows[i - 1].dpr || r.w !== rows[i - 1].w)).length;
  const nearFlips = rows.filter((r, i) => i && r.cafeNear !== rows[i - 1].cafeNear).length;
  // the café's panes: the biggest change of their opacity between two frames (a pop = a whole swing in one frame; the fade: ~0.05)
  const opaqueStep = Math.max(0, ...rows.map((r, i) => (i && r.cafeOpaque >= 0 && rows[i - 1].cafeOpaque >= 0 ? Math.abs(r.cafeOpaque - rows[i - 1].cafeOpaque) : 0)));
  // a jump, scaled to a 250 ms shot interval: a slow page (a PC's 1280x800 shots take ~500 ms) sees more of the walk's own change between
  // two shots, a pop is a pop at any interval (the scale is capped at 2.5)
  const jumps = (key) =>
    frames.slice(1).map((f, i) => (f[key] == null || frames[i][key] == null ? 0 : Math.abs(f[key] - frames[i][key]) / Math.min(2.5, Math.max(1, (f.t - frames[i].t) / 250))));
  const areaJ = jumps("area"), wholeJ = jumps("whole");
  const maxArea = Math.max(0, ...areaJ), maxWhole = Math.max(0, ...wholeJ);
  const res = {
    name, frames: rows.length, shots: frames.length, end: { x: Math.round(at.x * 10) / 10, z: Math.round(at.z * 10) / 10 },
    programs: { start: progs[0], end: progs.at(-1), growth: progGrowth, stray, steps: rows.filter((r, i) => i && r.prog !== rows[i - 1].prog).map((r) => [r.t, r.prog]).slice(0, 12) },
    lights: { counts: lightCounts, changes: lightChanges, at: rows.filter((r, i) => i && r.lights !== rows[i - 1].lights).map((r) => [r.t, r.lights]).slice(0, 16) },
    hitches: rows.filter((r) => r.dt > 100).map((r) => [r.t, r.dt]).slice(0, 20),
    showcases: ["rooms", "house", "memorial"].map((k) => [k, rows.filter((r, i) => i && r[k] !== rows[i - 1][k]).map((r) => [r.t, r[k]]).slice(0, 16)]),
    dpr: { values: [...new Set(rows.map((r) => `${r.dpr}/${r.w}`))], changes: dprChanges },
    cafe: { nearFlips, opaqueStep: Math.round(opaqueStep * 100) / 100, near: rows.filter((r, i) => i && r.cafeNear !== rows[i - 1].cafeNear).map((r) => [r.t, r.cafeNear]).slice(0, 12) },
    luma: { maxAreaJump: Math.round(maxArea * 10) / 10, maxWholeJump: Math.round(maxWhole * 10) / 10, areaJumpsOver: areaJ.filter((j) => j > JUMP_REGION).length, wholeJumpsOver: wholeJ.filter((j) => j > JUMP_FRAME).length,
      series: frames.map((f) => [f.t, Math.round(f.whole), f.area == null ? null : Math.round(f.area)]) },
  };
  results.push(res);
  if (STRIP) {
    stripOf(frames, `${OUT}/strip-${LABEL}-${name}.png`);
    const dir = `${OUT}/frames-${LABEL}-${name}`;
    mkdirSync(dir, { recursive: true });
    frames.forEach((f, i) => writeFileSync(`${dir}/f${String(i).padStart(4, "0")}.png`, f.buf));
  }
  const fails = [];
  if (stray > STRAY_PROGRAMS) fails.push(`shader programs grew by ${stray} outside the showcases' reads (${JSON.stringify(res.programs.steps)})`);
  if (lightChanges > 0) fails.push(`the lights in force changed ${lightChanges} times (${JSON.stringify(res.lights.at)})`);
  if (dprChanges > 0) fails.push(`the pixel ratio / size changed ${dprChanges} times (${res.dpr.values.join(" ")})`);
  if (nearFlips > 1) fails.push(`the café's rooms were shown / hidden ${nearFlips} times`);
  if (opaqueStep > 0.25) fails.push(`the café's panes popped (opacity step ${res.cafe.opaqueStep} in one frame)`);
  if (res.luma.areaJumpsOver) fails.push(`building region: ${res.luma.areaJumpsOver} brightness jumps over ${JUMP_REGION} (max ${res.luma.maxAreaJump})`);
  if (res.luma.wholeJumpsOver) fails.push(`whole frame: ${res.luma.wholeJumpsOver} brightness jumps over ${JUMP_FRAME} (max ${res.luma.maxWholeJump})`);
  const { series, ...short } = res.luma;
  console.log(`${fails.length ? "FAIL" : "PASS"} ${name}: ${JSON.stringify({ ...res, luma: short })}`);
  for (const f of fails) console.log(`FAIL ${name}: ${f}`);
  failures += fails.length;
}
writeFileSync(`${OUT}/numbers-${LABEL}.json`, JSON.stringify(results, null, 1));
await browser.close();
console.log(`${failures ? "FAILED" : "OK"} approach-flicker: ${CASES.length} cases, ${failures} failures; errors ${JSON.stringify(run.errors.slice(0, 4))}`);
process.exit(failures || run.errors.length ? 1 : 0);
