/**
 * e2e/map-zoom.mjs — 지도 확대·축소 (2026-11-29, owner): 왼쪽의 [+] [축척 "200 m"] [−] 버튼, PC 마우스 휠, 폰 두 손가락(핀치)이 같은
 * 단계로 움직이고, 가장 멀리서는 중요한 곳(광장·추모관·성당·교회·절·도서관·학교·카페·버스정류장·케이슨 낚시터·케이슨랜드)만 이름이
 * 보이며, 가까이 갈수록 1~10번 집과 작은 곳이 나타난다. 이름표는 서로 겹치지 않고 "내 위치" 표시를 덮지 않는다.
 *
 *   server:  CV_DATA_DIR=<빈 폴더> PORT=2891 npx tsx src/index.ts                       (in server/)
 *   client:  VITE_SERVER_URL=http://localhost:2891 npx vite --port 5491 --strictPort   (in client/)
 *   CV_CLIENT_URL=http://localhost:5491 node e2e/map-zoom.mjs [--out=<증거 폴더>] [--only=<case 이름>]
 *
 * Cases: PC 1280x800, 폰 세로 390x844, 폰 가로 844x390 — 낮과 밤, 그리고 왼손잡이 모드(폰 세로 낮, 폰 가로 밤).
 * Each case: open the map; the zoom controls are on screen, >= 44 px, clear of every other HUD control; + and − step the
 * zoom smoothly (animating, then settled) and change the scale; disabled at the limits; the wheel (PC) / a pinch (phone)
 * moves along the same steps; at the farthest step exactly the important places are named, at the nearest every place in
 * view is; no two names overlap, none sits on "내 위치" (its red disc, found by hue as in village-hud.mjs) or on the zoom
 * controls; the map closes and opens again. Console errors 0.
 *
 * Test contract (feat/map-zoom-1129): [data-testid=map-view], buttons [data-testid=map-zoom-in|map-zoom-out] (disabled at the
 * limits), [data-testid=map-zoom-scale]; labels [data-place-id][data-place-name] (hidden: removed, data-hidden="1" or
 * display:none); window.__cvMapZoom() => { step, minStep, maxStep, metresPerPx, scaleText, animating };
 * window.__cvMapSetZoomStep(n). minStep = farthest out.
 */
import { mkdirSync } from "node:fs";
import { DESKTOP, PHONE, createRun, launchBrowser, openPlayer, press, sleep, visibleButtons } from "./lib/common.mjs";
import { NOON, joinVillage } from "./lib/village.mjs";

const NIGHT = "2026-11-03T23:30";
const args = process.argv.slice(2);
const opt = (n) => (args.find((a) => a.startsWith(`--${n}=`)) ?? "").slice(n.length + 3);
const run = createRun("map-zoom");
run.evidence = opt("out") || "D:/ClaudeCode/tmpshots/fix1129/mapzoom-e2e";
mkdirSync(run.evidence, { recursive: true });
run.allow("D3D shader warning X3595 (high tier)", /X3595/);
run.allow("THREE.WebGLProgram info log of that shader", /THREE.WebGLProgram: Program Info Log/);

/** The places named at the farthest zoom (owner 2026-11-29), by their shown name. */
const IMPORTANT = ["광장", "추모관", "성당", "교회", "절", "도서관", "학교", "카페", "버스정류장", "케이슨 낚시터", "케이슨랜드"];

const PORTRAIT = { ...PHONE, viewport: { width: 390, height: 844 } };
const LANDSCAPE = { ...PHONE, viewport: { width: 844, height: 390 } };
const CASES = [
  { name: "pc-day", device: DESKTOP, time: NOON },
  { name: "pc-night", device: DESKTOP, time: NIGHT },
  { name: "portrait-day", device: PORTRAIT, time: NOON },
  { name: "portrait-night", device: PORTRAIT, time: NIGHT },
  { name: "landscape-day", device: LANDSCAPE, time: NOON },
  { name: "landscape-night", device: LANDSCAPE, time: NIGHT },
  { name: "portrait-left-day", device: PORTRAIT, time: NOON, leftHanded: true },
  { name: "landscape-left-night", device: LANDSCAPE, time: NIGHT, leftHanded: true },
];

const zoom = (p) => p.page.evaluate(() => window.__cvMapZoom?.() ?? null);
const IN = '[data-testid="map-zoom-in"]';
const OUT = '[data-testid="map-zoom-out"]';
const SCALE = '[data-testid="map-zoom-scale"]';
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-9);

/** Wait until the zoom has settled (not animating), then a little for the labels' layout pass. */
async function settle(p, ms = 4000) {
  await p.page.waitForFunction(() => window.__cvMapZoom && !window.__cvMapZoom().animating, null, { timeout: ms }).catch(() => {});
  await sleep(500);
}

/** Press a zoom button and sample the zoom every ~40 ms until settled: was it animated (in-between values), where did it end. */
async function pressAndWatch(p, sel) {
  const before = await zoom(p);
  const loc = p.page.locator(sel);
  if (p.touch) await loc.tap();
  else await loc.click();
  const samples = await p.page.evaluate(async () => {
    const out = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 3000) {
      const z = window.__cvMapZoom();
      out.push({ t: Math.round(performance.now() - t0), m: z.metresPerPx, a: !!z.animating, s: z.step });
      if (out.length > 3 && !z.animating) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  });
  await settle(p);
  const after = await zoom(p);
  const lo = Math.min(before.metresPerPx, after.metresPerPx);
  const hi = Math.max(before.metresPerPx, after.metresPerPx);
  const between = samples.filter((s) => s.m > lo * 1.005 && s.m < hi * 0.995).length;
  return { before, after, animated: samples.some((s) => s.a), between, settledMs: samples.at(-1)?.t, n: samples.length };
}

/** Every place label shown on screen now: id, name, rect (its chip when it has one). */
const labels = (p) =>
  p.page.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll("[data-place-id]")) {
      if (!e.isConnected || e.dataset.hidden === "1") continue;
      const chip = e.querySelector(".cv-map-place-tag") ?? e;
      let shown = true;
      for (let n = chip; n && n !== document.documentElement; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.05) {
          shown = false;
          break;
        }
      }
      const r = chip.getBoundingClientRect();
      if (!shown || r.width < 1 || r.height < 1) continue;
      out.push({ id: e.dataset.placeId, name: e.dataset.placeName, r: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } });
    }
    return out;
  });

/** The places whose names the zoom level hides (display:none on the .cv-map-place; a name moved out of the way by another is
 *  visibility:hidden instead, not zoom-hidden). */
const zoomHidden = (p) =>
  p.page.evaluate(() => [...document.querySelectorAll(".cv-map-place[data-place-id]")].filter((e) => getComputedStyle(e).display === "none").map((e) => e.dataset.placeName));

/** Every map place (villagePlaces.ts) with its label point on screen now (inside = within the viewport, 24 px in). */
const placesOnScreen = (p) =>
  p.page.evaluate(async () => {
    const { MAP_PLACES } = await window.__imp("/src/village/villagePlaces.ts");
    const { camera } = window.__cvThree();
    return MAP_PLACES.map((m) => {
      const v = camera.position.clone().set(m.label.x, 1, m.label.z).project(camera);
      const x = ((v.x + 1) / 2) * innerWidth;
      const y = ((1 - v.y) / 2) * innerHeight;
      return { id: m.id, name: m.name, x, y, inside: x > 60 && x < innerWidth - 60 && y > 50 && y < innerHeight - 50 };
    });
  });

/** The player's marker on screen and the map's real scale there (px per metre, from the camera). */
const playerScreen = (p) =>
  p.page.evaluate(() => {
    const { camera } = window.__cvThree();
    const pp = window.__cv.getPos();
    const a = camera.position.clone().set(pp.x, 0, pp.z).project(camera);
    const b = camera.position.clone().set(pp.x + 50, 0, pp.z).project(camera);
    const sx = (v) => ((v.x + 1) / 2) * innerWidth;
    const sy = (v) => ((1 - v.y) / 2) * innerHeight;
    return { x: sx(a), y: sy(a), pxPerM: Math.hypot(sx(b) - sx(a), sy(b) - sy(a)) / 50 };
  });

/** Red / yellow pixels (by hue, as e2e/village-hud.mjs) in a square of half-size r around (cx, cy), the `skip` rects left out. */
async function colourCount(p, cx, cy, r, skip = []) {
  const b64 = (await p.page.screenshot()).toString("base64");
  return p.page.evaluate(
    async ([b64, cx, cy, r, skip]) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const k = img.width / innerWidth;
      const x0 = Math.max(0, Math.round((cx - r) * k));
      const y0 = Math.max(0, Math.round((cy - r) * k));
      const w = Math.max(1, Math.min(Math.round(2 * r * k), img.width - x0));
      const h = Math.max(1, Math.min(Math.round(2 * r * k), img.height - y0));
      const d = g.getImageData(x0, y0, w, h).data;
      let red = 0;
      let yellow = 0;
      for (let i = 0; i < d.length; i += 4) {
        const px = x0 + ((i / 4) % w);
        const py = y0 + Math.floor(i / 4 / w);
        if (skip.some((s) => px >= s.left * k && px < s.right * k && py >= s.top * k && py < s.bottom * k)) continue;
        const [R, G, B] = [d[i], d[i + 1], d[i + 2]];
        if (R > 150 && R - G > 100 && R - B > 80) red++;
        else if (R > 170 && G > 140 && B < 90 && R - B > 100) yellow++;
      }
      return { red: Math.round(red / (k * k)), yellow: Math.round(yellow / (k * k)) };
    },
    [b64, cx, cy, r, skip],
  );
}

const hit = (a, b, pad = 0) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
const rectOf = (b) => (b ? { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height } : null);

/** The ground point (y = 0) under a screen point now. */
const groundAt = (p, x, y) =>
  p.page.evaluate(
    ([x, y]) => {
      const { camera } = window.__cvThree();
      const nx = (x / innerWidth) * 2 - 1;
      const ny = 1 - (y / innerHeight) * 2;
      const a = camera.position.clone().set(nx, ny, -1).unproject(camera);
      const b = camera.position.clone().set(nx, ny, 1).unproject(camera);
      const t = a.y / (a.y - b.y);
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    },
    [x, y],
  );
/** Where a ground point is on screen now. */
const screenOfGround = (p, g) =>
  p.page.evaluate((g) => {
    const { camera } = window.__cvThree();
    const v = camera.position.clone().set(g.x, 0, g.z).project(camera);
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
  }, g);

/** The zoom controls' boxes (buttons + scale), or null when one is missing. */
async function controls(p) {
  const get = async (sel) => {
    const loc = p.page.locator(sel).first();
    if (!(await loc.count()) || !(await loc.isVisible())) return null;
    return loc.boundingBox();
  };
  return { plus: await get(IN), minus: await get(OUT), scale: await get(SCALE) };
}

/** Every other HUD control on screen now (joystick, chat, emoji, menu, compass, map button, …): name + rect. */
const hudOthers = async (p) => {
  const btns = (await visibleButtons(p)).filter((b) => !/map-zoom|cv-map-place/.test(b.cls) && !["map-zoom-in", "map-zoom-out"].includes(b.testid));
  const extra = await p.page.evaluate(() => {
    const out = [];
    for (const sel of [".cv-stick", ".cv-stick-base", ".cv-compass", ".cv-chat-field", ".cv-chat-toggle", ".cv-chat-rows", ".cv-emoji-fan", ".cv-emoji-palette", ".cv-hud-zone", ".cv-hud-people", ".cv-hud-right", ".cv-action-btn"]) {
      for (const e of document.querySelectorAll(sel)) {
        const cs = getComputedStyle(e);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.05) continue;
        const r = e.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        out.push({ name: sel, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
      }
    }
    return out;
  });
  // the zoom controls' own nodes (and the place chips, which are map content) are not "other HUD"
  const own = await p.page.evaluate(() => {
    const z = [...document.querySelectorAll('[data-testid^="map-zoom"]')];
    return z.map((e) => e.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
  });
  const isOwn = (r) => own.some((o) => Math.abs(o.left - r.left) < 0.5 && Math.abs(o.top - r.top) < 0.5 && Math.abs(o.right - r.right) < 0.5);
  return [...btns.map((b) => ({ name: b.name, left: b.x, right: b.x + b.w, top: b.y, bottom: b.y + b.h })), ...extra].filter((r) => !isOwn(r));
};

async function openMap(p) {
  await press(p, p.page.locator('[aria-label="지도 보기"]'));
  await p.page.waitForFunction(() => window.__cv.getView().ovBlend > 0.99, null, { timeout: 8000 }).catch(() => {});
  await p.page.locator('[data-testid="map-view"]').first().waitFor({ state: "attached", timeout: 8000 }).catch(() => {});
  await sleep(1200);
}
async function closeMap(p) {
  await press(p, p.page.locator('[aria-label="지도 보기"]'));
  await p.page.waitForFunction(() => window.__cv.getView().mode !== "ov", null, { timeout: 8000 }).catch(() => {});
  await sleep(1500);
}

/** One settled zoom step: labels, overlaps, the marker, the scale's truth. Returns the labels seen. */
async function stepAudit(p, label, z, table, opts = {}) {
  const vp = p.page.viewportSize();
  const shown = await labels(p);
  const hud = await hudOthers(p);
  // a place whose point is on screen and clear of the HUD (a name may rightly keep off the chat bar or a button)
  const onScreen = (await placesOnScreen(p)).map((o) => ({ ...o, inside: o.inside && !hud.some((h) => o.x > h.left - 50 && o.x < h.right + 50 && o.y > h.top - 30 && o.y < h.bottom + 30) }));
  const at = await playerScreen(p);
  table[z.step] = { metresPerPx: z.metresPerPx, scaleText: z.scaleText, shown: shown.map((l) => l.name) };

  // the scale tells the truth: the map's real px per metre at the player, against 1 / metresPerPx
  run.check(
    `${label} 단계 ${z.step}: 축척이 실제 지도와 맞음 (실제 ${(1 / at.pxPerM).toFixed(3)} m/px, 표시 ${z.metresPerPx.toFixed(3)} m/px, "${z.scaleText}")`,
    near(1 / at.pxPerM, z.metresPerPx, 0.12),
    { at, z },
  );
  const scaleDom = ((await p.page.locator(SCALE).first().textContent().catch(() => "")) ?? "").trim();
  const m = /^([\d.,]+)\s*(cm|m|km)$/.exec(z.scaleText ?? "");
  const metres = m ? parseFloat(m[1].replace(",", "")) * { cm: 0.01, m: 1, km: 1000 }[m[2]] : NaN;
  const barPx = metres / z.metresPerPx;
  run.check(
    `${label} 단계 ${z.step}: 축척 글자 "${scaleDom}" (= __cvMapZoom "${z.scaleText}"), 막대 약 ${Math.round(barPx)}px`,
    !!m && scaleDom.replace(/\s+/g, " ").includes(z.scaleText.replace(/\s+/g, " ")) && barPx >= 15 && barPx <= 260,
    { scaleDom, scaleText: z.scaleText, barPx },
  );

  // no two names overlap
  const pairs = [];
  for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) if (hit(shown[i].r, shown[j].r, -0.5)) pairs.push(`${shown[i].name}/${shown[j].name}`);
  run.check(`${label} 단계 ${z.step}: 이름표 ${shown.length}개, 서로 겹치지 않음`, pairs.length === 0, pairs);

  // names are not under (or over) any other HUD control: the compass, the chat bar, the buttons
  const underHud = [];
  for (const l of shown) for (const h of hud) if (hit(l.r, h)) underHud.push(`${l.name} × ${h.name}`);
  run.check(`${label} 단계 ${z.step}: 이름표가 다른 화면 버튼(나침반·채팅·메뉴 등)과 겹치지 않음`, underHud.length === 0, underHud);

  // names are not under the zoom controls (a press there would not reach the name)
  const c = await controls(p);
  const ctl = [c.plus, c.minus, c.scale].filter(Boolean).map(rectOf);
  const underCtl = shown.filter((l) => ctl.some((r) => hit(l.r, r))).map((l) => l.name);
  run.check(`${label} 단계 ${z.step}: 확대·축소 버튼 밑에 이름표 없음`, underCtl.length === 0, underCtl);

  // "내 위치": its red disc is on screen, and no name covers it (nor its "내 위치" tag)
  const me = await p.page.evaluate(() => {
    const e = document.querySelector(".cv-map-me:not(.cv-lake-map-label)");
    if (!e || getComputedStyle(e).display === "none") return null;
    const r = e.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  });
  const samples = [];
  for (let i = 0; i < 6; i++) {
    samples.push(await colourCount(p, at.x, at.y, 70, me ? [me] : []));
    await sleep(110);
  }
  const maxRed = Math.max(...samples.map((s) => s.red));
  const discR = Math.max(7, Math.sqrt(maxRed / Math.PI) + 2);
  const disc = { left: at.x - discR, right: at.x + discR, top: at.y - discR, bottom: at.y + discR };
  const onDisc = shown.filter((l) => hit(l.r, disc)).map((l) => l.name);
  const onTag = me ? shown.filter((l) => hit(l.r, me)).map((l) => l.name) : [];
  // the marker can leave the screen when zoomed in (the map zooms about its centre): checked wherever it is on screen, and always
  // at the farthest step (the whole village)
  const inView = at.x > 8 && at.y > 8 && at.x < vp.width - 8 && at.y < vp.height - 8;
  if (opts.follow) {
    // after + the map is centred on the player: the marker near the screen's centre, no HUD control on it
    const off = Math.hypot(at.x - vp.width / 2, at.y - vp.height / 2);
    const hudOn = hud.filter((h) => hit(h, disc)).map((h) => h.name);
    run.check(`${label} 단계 ${z.step}: [+] 뒤 내 위치가 화면 가운데 (${off.toFixed(0)}px 떨어짐), 그 위에 화면 버튼 없음`, off < 0.08 * Math.min(vp.width, vp.height) && hudOn.length === 0, { at, off, hudOn });
  }
  if (inView || opts.min || opts.follow)
    run.check(
      `${label} 단계 ${z.step}: 내 위치 표시가 보임 (붉은 원 ${maxRed}px²), 그 위에 이름표 없음, "내 위치" 이름표도 가리지 않음`,
      inView && maxRed > 60 && onDisc.length === 0 && onTag.length === 0 && !!me,
      { at, maxRed, onDisc, onTag, me, samples: samples.slice(0, 3) },
    );
  if (inView && me) {
    // the "내 위치" tag sits next to its marker (touching the ring), never on it
    const dx = Math.max(0, me.left - at.x, at.x - me.right);
    const dy = Math.max(0, me.top - at.y, at.y - me.bottom);
    const ringR = Math.max(discR, Math.sqrt(Math.max(...samples.map((q) => q.red + q.yellow)) / Math.PI));
    const gapPx = Math.hypot(dx, dy) - ringR;
    const core = { left: at.x - discR * 0.6, right: at.x + discR * 0.6, top: at.y - discR * 0.6, bottom: at.y + discR * 0.6 };
    run.check(`${label} 단계 ${z.step}: "내 위치" 이름표가 표시 바로 옆 (고리에서 ${gapPx.toFixed(1)}px), 표시를 가리지 않음`, gapPx <= 12 && !hit(me, core), { me, at, discR, ringR, gapPx });
  }
  if (!inView && !opts.min && !opts.follow) console.log(`   ${label} 단계 ${z.step}: 내 위치가 화면 밖 (${Math.round(at.x)}, ${Math.round(at.y)}) — 표시 검사 건너뜀`);

  const zh = await zoomHidden(p);
  if (opts.min) {
    // the whole map: only important names (a phone may set some aside where they would collide — implementer note 2026-11-29),
    // the first ones always
    const names = shown.map((l) => l.name);
    const missing = IMPORTANT.filter((n) => !names.includes(n));
    const extra = names.filter((n) => !IMPORTANT.includes(n));
    run.check(
      `${label} 가장 멀리(단계 ${z.step}): 중요한 곳 이름만 보임 (${names.length}/${IMPORTANT.length}, 그 밖 ${extra.length}, 비켜 숨은 것 ${missing.join(",") || "없음"})`,
      extra.length === 0 && names.includes("광장") && names.includes("추모관"),
      { missing, extra },
    );
    if (p.touch) run.check(`${label} 폰 가장 멀리: 중요한 곳 이름 ${IMPORTANT.length - missing.length}/${IMPORTANT.length} (9곳 이상)`, IMPORTANT.length - missing.length >= 9, { missing });
    run.check(`${label} 가장 멀리: 집 이름표(N번 집) 없음`, !names.some((n) => /번 집/.test(n)), names);
    const zhImportant = IMPORTANT.filter((n) => zh.includes(n));
    run.check(`${label} 가장 멀리: 중요한 곳은 확대 단계로 숨지 않고, 집은 모두 단계로 숨음`, zhImportant.length === 0 && zh.filter((n) => /번 집/.test(n)).length === 10, { zhImportant, zh });
  }
  if (opts.max) {
    const span = z.metresPerPx * Math.min(vp.width, vp.height);
    run.check(`${label} 가장 가까이(단계 ${z.step}): 짧은 쪽이 약 55 m (${span.toFixed(1)} m)`, span >= 45 && span <= 65, { span, z });
  }
  if (opts.max) run.check(`${label} 가장 가까이(단계 ${z.step}): 확대 단계로 숨은 이름 없음 (모든 이름이 나올 수 있음)`, zh.length === 0, zh);
  table[z.step].zoomHidden = zh;
  return { shown, onScreen };
}

async function zoomCase(p, cs) {
  const L = cs.name;
  const vp = p.page.viewportSize();
  await openMap(p);
  const z0 = await zoom(p);
  run.check(`${L} 지도를 열면 확대 단계 정보가 있음 (${JSON.stringify(z0)})`, !!z0 && Number.isInteger(z0.step) && z0.minStep < z0.maxStep && z0.step >= z0.minStep && z0.step <= z0.maxStep, z0);
  if (!z0) return;
  run.check(`${L} 지도 화면(map-view)이 있음`, (await p.page.locator('[data-testid="map-view"]').count()) > 0);

  // ── the controls: on screen, big enough, on the left (not in 왼손잡이), in order, clear of the other HUD ──
  const c = await controls(p);
  run.check(`${L} [+] [축척] [−] 모두 보임`, !!(c.plus && c.minus && c.scale), c);
  if (c.plus && c.minus && c.scale) {
    const btn = [c.plus, c.minus];
    run.check(`${L} 버튼 크기 44px 이상 (+ ${Math.round(c.plus.width)}×${Math.round(c.plus.height)}, − ${Math.round(c.minus.width)}×${Math.round(c.minus.height)})`, btn.every((b) => b.width >= 44 - 0.01 && b.height >= 44 - 0.01), btn);
    const all = [c.plus, c.minus, c.scale];
    run.check(`${L} 확대·축소 버튼이 화면 안`, all.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width && b.y + b.height <= vp.height), all);
    const cx = (c.plus.x + c.plus.width / 2 + c.minus.x + c.minus.width / 2) / 2;
    if (!cs.leftHanded) run.check(`${L} 버튼이 화면 왼쪽 (가운데 x ${Math.round(cx)} < ${vp.width / 2})`, cx < vp.width / 2, { cx });
    else console.log(`   ${L}: 왼손잡이 모드 — 확대 버튼 가운데 x ${Math.round(cx)} (${cx < vp.width / 2 ? "왼쪽" : "오른쪽"})`);
    const mid = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const vert = mid(c.plus).y < mid(c.scale).y && mid(c.scale).y < mid(c.minus).y;
    const horiz = mid(c.plus).x < mid(c.scale).x && mid(c.scale).x < mid(c.minus).x;
    run.check(`${L} 순서가 [+] [축척] [−]`, vert || horiz, { plus: mid(c.plus), scale: mid(c.scale), minus: mid(c.minus) });
    const others = await hudOthers(p);
    const clash = [];
    for (const [nm, b] of [["+", c.plus], ["축척", c.scale], ["−", c.minus]]) for (const o of others) if (hit(rectOf(b), o)) clash.push(`${nm} × ${o.name}`);
    run.check(`${L} 확대·축소 버튼이 다른 화면 버튼(조이스틱·채팅·이모지·메뉴·나침반·지도 버튼 등 ${others.length}개)과 겹치지 않음`, clash.length === 0, clash);
    if (p.touch) {
      const tight = [];
      for (const [nm, b] of [["+", c.plus], ["−", c.minus]])
        for (const o of others) {
          const r = rectOf(b);
          const dx = Math.max(0, o.left - r.right, r.left - o.right);
          const dy = Math.max(0, o.top - r.bottom, r.top - o.bottom);
          if (Math.hypot(dx, dy) < 4) tight.push(`${nm} × ${o.name} ${Math.hypot(dx, dy).toFixed(1)}px`);
        }
      run.check(`${L} 폰: 확대·축소 버튼과 다른 버튼 사이 4px 이상`, tight.length === 0, tight);
    }
  }
  await run.shot(p, `${L}-open.png`);

  // ── the farthest step: buttons, smoothness, the important names only ──
  const table = {};
  await p.page.evaluate((n) => window.__cvMapSetZoomStep(n), z0.minStep);
  await settle(p, 6000);
  let z = await zoom(p);
  run.check(`${L} __cvMapSetZoomStep(${z0.minStep}) → 단계 ${z.step}`, z.step === z0.minStep, z);
  run.check(`${L} 가장 멀리: [−] 잠김, [+] 쓸 수 있음`, (await p.page.locator(OUT).isDisabled()) && !(await p.page.locator(IN).isDisabled()));
  await p.page.locator(OUT).dispatchEvent("click").catch(() => {});
  await sleep(600);
  run.check(`${L} 가장 멀리에서 [−]를 눌러도 그대로`, (await zoom(p)).step === z0.minStep);
  await stepAudit(p, L, z, table, { min: true });
  await run.shot(p, `${L}-step-min.png`);

  // + through every step to the nearest: + / − zoom around the player (its marker glides to the screen's centre), each press
  // one step in, animated, scale changes
  let prevShown = new Set(IMPORTANT);
  const lodBreaks = [];
  for (let s = z0.minStep; s < z0.maxStep; s++) {
    const w = await pressAndWatch(p, IN);
    run.check(
      `${L} [+] ${s}→${w.after.step}: 한 단계 확대, 부드럽게 (움직이는 중 ${w.animated}, 사이 값 ${w.between}개, ${w.settledMs}ms에 멈춤), 축척 ${w.before.scaleText}→${w.after.scaleText}`,
      w.after.step === s + 1 && w.after.metresPerPx < w.before.metresPerPx && w.animated && w.between >= 1 && !w.after.animating,
      w,
    );
    z = await zoom(p);
    const { shown, onScreen } = await stepAudit(p, L, z, table, { max: z.step === z0.maxStep, follow: true });
    // what was named stays named while its place is on screen (houses only ever appear as you zoom in)
    // a name the zoom showed stays shown as you zoom in (houses only ever appear)
    const hiddenNow = new Set(table[z.step].zoomHidden);
    const lost = [...prevShown].filter((n) => hiddenNow.has(n));
    if (lost.length) lodBreaks.push(`단계 ${z.step}: ${lost.join(",")}`);
    prevShown = new Set(onScreen.map((o) => o.name).filter((n) => !hiddenNow.has(n)));
    if (z.step === Math.round((z0.minStep + z0.maxStep) / 2)) await run.shot(p, `${L}-step-mid.png`);
  }
  run.check(`${L} 확대할수록 이름이 늘기만 함 (단계로 나온 이름이 다시 숨지 않음)`, lodBreaks.length === 0, lodBreaks);
  const scales = [...new Set(Object.values(table).map((t) => t.scaleText))];
  run.check(`${L} 단계마다 축척 글자가 바뀜 (${scales.join(", ")})`, scales.length >= Math.min(3, z0.maxStep - z0.minStep + 1), table);
  const houseAt = Object.entries(table).find(([, t]) => t.zoomHidden && !t.zoomHidden.some((n) => /번 집/.test(n)));
  run.check(`${L} 확대하면 집 이름표(N번 집)가 나타남 (단계 ${houseAt?.[0]})`, !!houseAt);
  z = await zoom(p);
  run.check(`${L} 가장 가까이: [+] 잠김, [−] 쓸 수 있음`, z.step === z0.maxStep && (await p.page.locator(IN).isDisabled()) && !(await p.page.locator(OUT).isDisabled()), z);
  await run.shot(p, `${L}-step-max.png`);

  // − back down two steps (the same values as on the way in)
  for (let k = 0; k < 2 && z.step > z0.minStep; k++) {
    const w = await pressAndWatch(p, OUT);
    const t = table[w.after.step];
    run.check(`${L} [−] ${w.before.step}→${w.after.step}: 한 단계 축소, 부드럽게, 같은 단계 값 (${w.after.scaleText})`, w.after.step === w.before.step - 1 && w.animated && !!t && near(t.metresPerPx, w.after.metresPerPx), { w, t });
    z = await zoom(p);
  }

  // ── the wheel (PC) / a pinch (phone): the same steps ──
  const midStep = Math.round((z0.minStep + z0.maxStep) / 2);
  await p.page.evaluate((n) => window.__cvMapSetZoomStep(n), midStep);
  await settle(p, 6000);
  const cx = vp.width / 2;
  const cy = vp.height / 2;
  // The wheel and a pinch move the zoom freely (a fractional level, design of feat/map-zoom-1129); "the same steps" = the same
  // scale: the level they leave is read back by __cvMapZoom (step = the nearest whole one), its metres-per-px sits between the
  // neighbouring steps', the labels follow it, and the next + / − press glides on to a whole step of the same table.
  const between = (z, want) => {
    const lo = Math.floor(z.level + 1e-6);
    const a = table[lo];
    const b = table[Math.min(z0.maxStep, lo + 1)];
    return z.step === Math.round(z.level) && !!a && !!b && z.metresPerPx <= a.metresPerPx * 1.02 && z.metresPerPx >= b.metresPerPx * 0.98 && (want === 0 || Math.sign(want) !== 0);
  };
  const thenStep = async (word) => {
    const a = await zoom(p);
    const w = await pressAndWatch(p, a.level < z0.maxStep - 0.05 ? IN : OUT);
    const t = table[w.after.step];
    run.check(
      `${L} ${word} 뒤 버튼을 누르면 다음 정수 단계로 (${a.level.toFixed(2)} → ${w.after.step}), 같은 단계 값 (${w.after.scaleText})`,
      Number.isInteger(w.after.step) && Math.abs(w.after.level - w.after.step) < 0.03 && !!t && near(t.metresPerPx, w.after.metresPerPx) && Math.abs(w.after.step - a.level) <= 1.03,
      { a, after: w.after, t },
    );
  };
  if (!p.touch) {
    await p.page.mouse.move(cx, cy);
    for (const [dy, want, word] of [[-100, +1, "휠 위로: 확대"], [100, -1, "휠 아래로: 축소"]]) {
      const a = await zoom(p);
      await p.page.mouse.wheel(0, dy);
      await sleep(150);
      await settle(p);
      const b = await zoom(p);
      run.check(
        `${L} ${word} (단계 ${a.level.toFixed(2)} → ${b.level.toFixed(2)}, 축척 ${b.scaleText})`,
        Math.sign(b.level - a.level) === want && Math.sign(a.metresPerPx - b.metresPerPx) === want && between(b, want),
        { a, b },
      );
    }
    {
      // the wheel zooms about the cursor: the ground under an off-centre cursor stays under it
      const qx = Math.round(vp.width * 0.68);
      const qy = Math.round(vp.height * 0.36);
      await p.page.mouse.move(qx, qy);
      const g = await groundAt(p, qx, qy);
      await p.page.mouse.wheel(0, -100);
      await sleep(150);
      await settle(p);
      const s2 = await screenOfGround(p, g);
      const off = Math.hypot(s2.x - qx, s2.y - qy);
      run.check(`${L} 휠은 마우스 자리를 중심으로 확대 (그 자리 땅이 ${off.toFixed(1)}px 움직임)`, off < 8, { g, s2, qx, qy });
      await p.page.mouse.move(cx, cy);
    }
    await thenStep("휠");
    // a fast spin of the wheel stays inside the steps (the press moved the mouse onto the button: back over the map)
    await p.page.mouse.move(cx, cy);
    for (let i = 0; i < 14; i++) {
      await p.page.mouse.wheel(0, 120);
      await sleep(30);
    }
    await settle(p, 6000);
    const far = await zoom(p);
    run.check(`${L} 휠을 많이 돌려도 가장 먼 단계에서 멈춤 (${far.level.toFixed(2)}, [−] 잠김)`, far.step === z0.minStep && near(table[0].metresPerPx, far.metresPerPx) && (await p.page.locator(OUT).isDisabled()), far);
    for (let i = 0; i < 30; i++) {
      await p.page.mouse.wheel(0, -120);
      await sleep(30);
    }
    await settle(p, 6000);
    const close = await zoom(p);
    run.check(`${L} 휠로 끝까지 확대해도 가장 가까운 단계에서 멈춤 (${close.level.toFixed(2)}, [+] 잠김)`, close.step === z0.maxStep && near(table[z0.maxStep].metresPerPx, close.metresPerPx) && (await p.page.locator(IN).isDisabled()), close);
    await run.shot(p, `${L}-wheel.png`);
  } else {
    const s = await p.ctx.newCDPSession(p.page);
    const pinch = async (from, to, px = cx, py = cy) => {
      const pts = (d) => [
        { x: px - d, y: py, id: 1, radiusX: 4, radiusY: 4, force: 1 },
        { x: px + d, y: py, id: 2, radiusX: 4, radiusY: 4, force: 1 },
      ];
      await s.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
      for (let i = 1; i <= 12; i++) {
        await s.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + ((to - from) * i) / 12) });
        await sleep(25);
      }
      await s.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await sleep(200);
      await settle(p, 5000);
    };
    const span = Math.min(vp.width, vp.height) / 2 - 40;
    const near1 = Math.max(60, span * 0.55);
    for (const [from, to, dir, word] of [[40, near1, +1, "두 손가락 벌리기: 확대"], [near1, 40, -1, "두 손가락 오므리기: 축소"]]) {
      const a = await zoom(p);
      await pinch(from, to);
      const b = await zoom(p);
      run.check(
        `${L} ${word} (단계 ${a.level.toFixed(2)} → ${b.level.toFixed(2)}, 축척 ${b.scaleText})`,
        Math.sign(b.level - a.level) === dir && !b.animating && between(b, dir),
        { a, b },
      );
    }
    {
      // a pinch zooms about the fingers' midpoint: the ground under an off-centre pinch stays under it
      const mx = Math.round(vp.width * 0.6);
      const my = Math.round(vp.height * 0.45);
      const g = await groundAt(p, mx, my);
      await pinch(30, 70, mx, my);
      const s2 = await screenOfGround(p, g);
      const off = Math.hypot(s2.x - mx, s2.y - my);
      run.check(`${L} 두 손가락 가운데를 중심으로 확대 (그 자리 땅이 ${off.toFixed(1)}px 움직임)`, off < 10, { g, s2, mx, my });
    }
    await thenStep("핀치");
    await run.shot(p, `${L}-pinch.png`);
    await s.detach().catch(() => {});
  }

  // ── close / open again ──
  await closeMap(p);
  const after = await p.page.evaluate(() => {
    const z = document.querySelector('[data-testid="map-zoom-in"]');
    const shown = (e) => !!e && e.isConnected && getComputedStyle(e).display !== "none" && e.getBoundingClientRect().width > 0;
    return { zoomBtn: shown(z), labels: [...document.querySelectorAll("[data-place-id]")].filter((e) => e.dataset.hidden !== "1" && shown(e.querySelector(".cv-map-place-tag") ?? e)).length };
  });
  run.check(`${L} 지도를 닫으면 확대 버튼과 이름표가 사라짐`, !after.zoomBtn && after.labels === 0, after);
  await run.shot(p, `${L}-closed.png`);
  await openMap(p);
  const z2 = await zoom(p);
  const c2 = await controls(p);
  const l2 = await labels(p);
  run.check(`${L} 다시 열면 버튼·축척·이름표가 돌아옴 (단계 ${z2?.step}, 이름표 ${l2.length}개)`, !!(c2.plus && c2.minus && c2.scale) && !!z2 && z2.step >= z2.minStep && z2.step <= z2.maxStep && l2.length >= 5, { z2, n: l2.length });
  const w = await pressAndWatch(p, z2.step < z2.maxStep ? IN : OUT);
  run.check(`${L} 다시 연 지도에서도 버튼이 동작`, w.after.step !== w.before.step, w);
  await run.shot(p, `${L}-reopen.png`);
  await closeMap(p);
}

const browser = await launchBrowser();
try {
  for (const cs of CASES) {
    if (opt("only") && !cs.name.startsWith(opt("only"))) continue;
    const settings = { graphics: "low", ...(cs.leftHanded ? { leftHanded: true } : {}) };
    const A = await openPlayer(browser, run, { tag: cs.name, device: cs.device, settings });
    await run.step(`${cs.name}: 입장`, async () => {
      await joinVillage(A, "지도", cs.time);
      await sleep(4000);
      if (cs.leftHanded) run.check(`${cs.name}: 왼손잡이 설정이 켜짐`, (await A.page.evaluate(() => JSON.parse(localStorage.getItem("cv-settings-v1") || "{}").leftHanded)) === true);
    });
    await run.step(`${cs.name}: 지도 확대·축소`, async () => zoomCase(A, cs));
    await A.ctx.close();
  }
} finally {
  await browser.close();
}
process.exit(run.finish());
