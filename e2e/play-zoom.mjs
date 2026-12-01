/**
 * e2e/play-zoom.mjs — 플레이 화면 카메라 확대·축소 (2026-11-29, owner: "여기에도 + - 지도 표시가 있으면 좋겠어"): 지도와 같은 모양의
 * 왼쪽 [+] [단계 막대] [−] 버튼이 평소 3인칭 화면에도 있어, + 는 카메라를 가까이, − 는 멀리 한 단계씩 부드럽게 옮긴다. PC 마우스
 * 휠과 폰 두 손가락(핀치)도 같은 카메라 거리를 움직이고 막대·버튼이 따라간다.
 *
 *   server:  CV_DATA_DIR=<빈 폴더> PORT=2892 npx tsx src/index.ts                       (in server/)
 *   client:  VITE_SERVER_URL=http://localhost:2892 npx vite --port 5492 --strictPort   (in client/)
 *   CV_CLIENT_URL=http://localhost:5492 node e2e/play-zoom.mjs [--out=<증거 폴더>] [--only=<case 이름>]
 *
 * Cases: PC 1280x800, 폰 세로 390x844, 폰 가로 844x390 — 낮과 밤, 왼손잡이 모드(폰 세로, 폰 가로). Each case: the stack is on
 * screen, >= 44 px, clear of every other HUD control (phone: 4 px apart, the joystick's touch circle too); + / − change the real
 * camera distance by one step with a glide; disabled at the ends; the level bar follows; the wheel / a pinch move the same
 * distance and the buttons go on from there; a tap on the buttons neither moves the player nor starts a click-walk; the map
 * swaps it for the map's own stack and back; first person hides it; seated (a plaza bench) it stays and works. Console errors 0.
 *
 * Test contract (feat/play-zoom-1129): buttons [data-testid=play-zoom-in|play-zoom-out] (disabled at the ends),
 * [data-testid=play-zoom-level] (data-step, its knob .cv-play-zoom-knob); window.__cvPlayZoom() => { step, level, shownLevel,
 * minStep, maxStep, distance, animating, visible } (step 0 = the closest); window.__cvPlayZoomSetStep(n).
 */
import { mkdirSync } from "node:fs";
import { DESKTOP, PHONE, createRun, launchBrowser, openPlayer, pos, press, sleep, visibleButtons, waitIdle, walkTo } from "./lib/common.mjs";
import { NOON, act, joinVillage } from "./lib/village.mjs";

const NIGHT = "2026-11-03T23:30";
const args = process.argv.slice(2);
const opt = (n) => (args.find((a) => a.startsWith(`--${n}=`)) ?? "").slice(n.length + 3);
const run = createRun("play-zoom");
run.evidence = opt("out") || "D:/ClaudeCode/tmpshots/fix1129/playzoom";
mkdirSync(run.evidence, { recursive: true });
run.allow("D3D shader warning X3595 (high tier)", /X3595/);
run.allow("THREE.WebGLProgram info log of that shader", /THREE.WebGLProgram: Program Info Log/);

const PORTRAIT = { ...PHONE, viewport: { width: 390, height: 844 } };
const LANDSCAPE = { ...PHONE, viewport: { width: 844, height: 390 } };
const CASES = [
  { name: "pc-day", device: DESKTOP, time: NOON, seat: true },
  { name: "pc-night", device: DESKTOP, time: NIGHT },
  { name: "portrait-day", device: PORTRAIT, time: NOON, seat: true },
  { name: "portrait-night", device: PORTRAIT, time: NIGHT },
  { name: "landscape-day", device: LANDSCAPE, time: NOON },
  { name: "landscape-night", device: LANDSCAPE, time: NIGHT },
  { name: "portrait-left-day", device: PORTRAIT, time: NOON, leftHanded: true },
  { name: "landscape-left-night", device: LANDSCAPE, time: NIGHT, leftHanded: true },
];

const IN = '[data-testid="play-zoom-in"]';
const OUT = '[data-testid="play-zoom-out"]';
const LEVEL = '[data-testid="play-zoom-level"]';
const zoom = (p) => p.page.evaluate(() => window.__cvPlayZoom?.() ?? null);
const camDist = (p) => p.page.evaluate(() => window.__cvCamera?.().distance ?? NaN);
/** The step distances (m), from the app's own module. */
const stepDist = (p, n) => p.page.evaluate(async (n) => (await window.__imp("/src/game/playZoom.ts")).playStepDistance(n), n);
const hit = (a, b, pad = 0) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
const rectOf = (b) => (b ? { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height } : null);
const gapOf = (a, b) => Math.hypot(Math.max(0, b.left - a.right, a.left - b.right), Math.max(0, b.top - a.bottom, a.top - b.bottom));

async function settle(p, ms = 4000) {
  await p.page.waitForFunction(() => window.__cvPlayZoom && !window.__cvPlayZoom().animating, null, { timeout: ms }).catch(() => {});
  await sleep(400);
}

/** The stack's boxes, or nulls. */
async function controls(p) {
  const get = async (sel) => {
    const loc = p.page.locator(sel).first();
    if (!(await loc.count()) || !(await loc.isVisible())) return null;
    return loc.boundingBox();
  };
  return { plus: await get(IN), minus: await get(OUT), level: await get(LEVEL) };
}
const knobY = (p) =>
  p.page.evaluate(() => {
    const k = document.querySelector(".cv-play-zoom-knob");
    if (!k) return null;
    const r = k.getBoundingClientRect();
    return r.top + r.height / 2;
  });

/** Every other HUD control on screen now (joystick and its touch circle, chat, emoji, menu, compass, map button, …). */
const hudOthers = async (p) => {
  const btns = (await visibleButtons(p)).filter((b) => !/map-zoom/.test(b.cls));
  const extra = await p.page.evaluate(() => {
    const out = [];
    for (const sel of [".cv-stick-zone:not(.is-ov)", ".cv-stick-base", ".cv-compass", ".cv-chat-field", ".cv-chat-toggle", ".cv-chat-rows", ".cv-emoji-fan", ".cv-emoji-palette", ".cv-hud-zone", ".cv-hud-people", ".cv-hud-right", ".cv-ride", ".cv-action-btn"]) {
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
  return [...btns.map((b) => ({ name: b.name, left: b.x, right: b.x + b.w, top: b.y, bottom: b.y + b.h })), ...extra];
};

/** The stack on screen, sized, clear of the HUD. */
async function layoutAudit(p, L, cs) {
  const vp = p.page.viewportSize();
  const c = await controls(p);
  run.check(`${L} [+] [단계 막대] [−] 모두 보임`, !!(c.plus && c.minus && c.level), c);
  if (!(c.plus && c.minus && c.level)) return;
  run.check(
    `${L} 버튼 크기 44px 이상 (+ ${Math.round(c.plus.width)}×${Math.round(c.plus.height)}, − ${Math.round(c.minus.width)}×${Math.round(c.minus.height)})`,
    [c.plus, c.minus].every((b) => b.width >= 44 - 0.01 && b.height >= 44 - 0.01),
  );
  const all = [c.plus, c.minus, c.level];
  run.check(`${L} 버튼이 화면 안`, all.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width && b.y + b.height <= vp.height), all);
  const cx = c.plus.x + c.plus.width / 2;
  if (!cs.leftHanded) run.check(`${L} 화면 왼쪽 (x ${Math.round(cx)} < ${vp.width / 2})`, cx < vp.width / 2, { cx });
  else console.log(`   ${L}: 왼손잡이 — 버튼 가운데 x ${Math.round(cx)}, y ${Math.round(c.level.y + c.level.height / 2)}`);
  const mid = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  run.check(`${L} 순서가 위에서부터 [+] [막대] [−]`, mid(c.plus).y < mid(c.level).y && mid(c.level).y < mid(c.minus).y);
  if (!p.touch) {
    const my = mid(c.level).y;
    run.check(`${L} PC: 왼쪽 가운데쯤 (막대 y ${Math.round(my)}, 화면 ${vp.height})`, Math.abs(my - vp.height / 2) < vp.height * 0.2, { my });
  }
  const others = await hudOthers(p);
  const clash = [];
  const tight = [];
  for (const [nm, b] of [["+", c.plus], ["막대", c.level], ["−", c.minus]])
    for (const o of others) {
      const r = rectOf(b);
      if (hit(r, o)) clash.push(`${nm} × ${o.name}`);
      else if (p.touch && gapOf(r, o) < 4) tight.push(`${nm} × ${o.name} ${gapOf(r, o).toFixed(1)}px`);
    }
  run.check(`${L} 다른 화면 버튼(조이스틱·채팅·이모지·점프·메뉴·나침반 등 ${others.length}개)과 겹치지 않음`, clash.length === 0, clash);
  if (p.touch) run.check(`${L} 폰: 다른 버튼·조이스틱 터치 영역과 4px 이상 떨어짐`, tight.length === 0, tight);
  if (p.touch && !cs.leftHanded && vp.height > vp.width) {
    const stick = others.find((o) => o.name.startsWith(".cv-stick-zone"));
    const leftAbove = others.filter((o) => o.left < vp.width / 3 && o.bottom < c.plus.y && !o.name.startsWith(".cv-"));
    const lowest = leftAbove.sort((a, b) => b.bottom - a.bottom)[0];
    run.check(
      `${L} 폰 세로: 왼쪽 버튼들(${lowest?.name ?? "-"}) 아래, 조이스틱 위 (스택 ${Math.round(c.plus.y)}..${Math.round(c.minus.y + c.minus.height)}, 조이스틱 ${Math.round(stick?.top ?? -1)})`,
      !!stick && c.minus.y + c.minus.height <= stick.top && !!lowest,
      { stick, lowest },
    );
  }
}

/** Press a stack button and sample the real camera distance every frame until it has settled. */
async function pressAndWatch(p, sel) {
  const before = await zoom(p);
  const d0 = await camDist(p);
  const k0 = await knobY(p);
  const at0 = await pos(p);
  if (p.touch) await p.page.locator(sel).tap();
  else await p.page.locator(sel).click();
  const samples = await p.page.evaluate(async () => {
    const out = [];
    const t0 = performance.now();
    let still = 0;
    let last = NaN;
    while (performance.now() - t0 < 2500) {
      const d = window.__cvCamera().distance;
      out.push({ t: Math.round(performance.now() - t0), d });
      still = Math.abs(d - last) < 0.002 ? still + 1 : 0;
      last = d;
      if (still >= 6 && out.length > 8) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  });
  await settle(p);
  const after = await zoom(p);
  const d1 = await camDist(p);
  const k1 = await knobY(p);
  const at1 = await pos(p);
  const lo = Math.min(d0, d1);
  const hi = Math.max(d0, d1);
  const between = samples.filter((s) => s.d > lo + (hi - lo) * 0.05 && s.d < hi - (hi - lo) * 0.05);
  // the glide's length: the first sample within 3% of the end
  const end = samples.find((s) => Math.abs(s.d - d1) <= Math.abs(d1 - d0) * 0.03);
  const clickTarget = await p.page.evaluate(async () => (await window.__imp("/src/game/clickMove.ts")).peekClickTarget());
  return { before, after, d0, d1, k0, k1, between: between.length, glideMs: end?.t ?? null, moved: Math.hypot(at1.x - at0.x, at1.z - at0.z), clickTarget };
}

async function stepCase(p, L) {
  const z0 = await zoom(p);
  run.check(`${L} 카메라 확대 단계 정보 (${JSON.stringify(z0)})`, !!z0 && z0.visible && z0.minStep === 0 && z0.maxStep >= 4, z0);
  if (!z0) return;
  const N = z0.maxStep;
  const dists = [];
  for (let s = 0; s <= N; s++) dists.push(await stepDist(p, s));
  // the farthest step
  await p.page.evaluate((n) => window.__cvPlayZoomSetStep(n), N);
  await settle(p);
  let z = await zoom(p);
  run.check(`${L} 가장 멀리(단계 ${z.step}, ${z.distance.toFixed(1)} m): [−] 잠김, [+] 쓸 수 있음`, z.step === N && (await p.page.locator(OUT).isDisabled()) && !(await p.page.locator(IN).isDisabled()), z);
  await p.page.locator(OUT).dispatchEvent("click").catch(() => {});
  await sleep(400);
  run.check(`${L} 가장 멀리에서 [−]를 눌러도 그대로`, (await zoom(p)).step === N);
  await sleep(600);
  await run.shot(p, `${L}-step-max-far.png`);
  const camAt = {};
  camAt[N] = await camDist(p);
  for (let s = N; s > 0; s--) {
    const w = await pressAndWatch(p, IN);
    camAt[w.after.step] = w.d1;
    run.check(
      `${L} [+] ${s}→${w.after.step}: 한 단계 가까이 (${w.before.distance.toFixed(2)}→${w.after.distance.toFixed(2)} m = 단계 값 ${dists[s - 1].toFixed(2)}), 실제 카메라 ${w.d0.toFixed(2)}→${w.d1.toFixed(2)} m, 부드럽게 (사이 값 ${w.between}개, ${w.glideMs}ms)`,
      w.after.step === s - 1 && Math.abs(w.after.distance - dists[s - 1]) < 1e-3 && w.d1 < w.d0 - 0.05 && w.between >= 3 && w.glideMs !== null && w.glideMs >= 120 && w.glideMs <= 700,
      w,
    );
    run.check(
      `${L} [+] ${s}→${w.after.step}: 막대 표시가 따라감 (단계 ${await p.page.locator(LEVEL).getAttribute("data-step")}, 손잡이 ${w.k0?.toFixed(1)}→${w.k1?.toFixed(1)} 위로)`,
      Number(await p.page.locator(LEVEL).getAttribute("data-step")) === w.after.step && w.k1 < w.k0 - 1,
      w,
    );
    run.check(`${L} [+] 누름: 캐릭터가 움직이지 않음 (${w.moved.toFixed(3)} m), 눌러서 걷기 없음`, w.moved < 0.05 && !w.clickTarget, { moved: w.moved, clickTarget: w.clickTarget });
    if (s - 1 === Math.round(N / 2)) await run.shot(p, `${L}-step-mid.png`);
  }
  z = await zoom(p);
  run.check(`${L} 가장 가까이(단계 0, ${z.distance.toFixed(2)} m): [+] 잠김, [−] 쓸 수 있음, 아직 3인칭`, z.step === 0 && (await p.page.locator(IN).isDisabled()) && !(await p.page.locator(OUT).isDisabled()), z);
  await p.page.locator(IN).dispatchEvent("click").catch(() => {});
  await sleep(500);
  const v = await p.page.evaluate(() => window.__cv.getView().mode);
  run.check(`${L} 가장 가까이에서 [+]를 눌러도 그대로 (1인칭으로 넘어가지 않음: ${v})`, (await zoom(p)).step === 0 && v === "tp");
  await run.shot(p, `${L}-step-min-close.png`);
  const order = Object.keys(camAt).map(Number).sort((a, b) => a - b).map((k) => camAt[k]);
  run.check(`${L} 실제 카메라 거리가 단계마다 멀어짐 (${order.map((d) => d.toFixed(1)).join(", ")})`, order.every((d, i) => i === 0 || d > order[i - 1] + 0.05), camAt);
  for (let k = 0; k < 2; k++) {
    const w = await pressAndWatch(p, OUT);
    run.check(
      `${L} [−] ${w.before.step}→${w.after.step}: 한 단계 멀리, 부드럽게 (${w.glideMs}ms), 실제 카메라 ${w.d0.toFixed(2)}→${w.d1.toFixed(2)} m`,
      w.after.step === w.before.step + 1 && Math.abs(w.after.distance - dists[w.after.step]) < 1e-3 && w.d1 > w.d0 + 0.05 && w.between >= 3 && w.moved < 0.05 && !w.clickTarget,
      w,
    );
  }
}

/** The wheel (PC) / a pinch (phone) move the same distance; the stack follows and the buttons go on from there. */
async function gestureCase(p, L) {
  const vp = p.page.viewportSize();
  await p.page.evaluate(() => window.__cvPlayZoomSetStep(3));
  await settle(p);
  const thenStep = async (word) => {
    const a = await zoom(p);
    const w = await pressAndWatch(p, IN);
    const want = Math.max(0, Math.ceil(a.level - 0.02) - 1);
    run.check(`${L} ${word} 뒤 [+]: 다음 정수 단계로 (${a.level.toFixed(2)} → ${w.after.step}, 원하는 ${want})`, w.after.step === want && Math.abs(w.after.level - want) < 1e-3, { a, after: w.after });
  };
  if (!p.touch) {
    await p.page.mouse.move(vp.width * 0.6, vp.height * 0.45);
    for (const [dy, dir, word] of [[-100, -1, "휠 위로: 가까이"], [100, +1, "휠 아래로: 멀리"], [100, +1, "휠 아래로 한 번 더"]]) {
      const a = await zoom(p);
      const k0 = await knobY(p);
      await p.page.mouse.wheel(0, dy);
      await sleep(150);
      await settle(p);
      const b = await zoom(p);
      const k1 = await knobY(p);
      run.check(
        `${L} ${word} (단계 ${a.level.toFixed(2)} → ${b.level.toFixed(2)}, ${a.distance.toFixed(2)}→${b.distance.toFixed(2)} m), 막대 손잡이 ${dir < 0 ? "위로" : "아래로"} (${k0.toFixed(1)}→${k1.toFixed(1)})`,
        Math.sign(b.level - a.level) === dir && Math.sign(k1 - k0) === dir && Math.abs(b.shownLevel - b.level) < 0.02,
        { a, b, k0, k1 },
      );
    }
    await thenStep("휠");
    await p.page.mouse.move(vp.width * 0.6, vp.height * 0.45); // off the + button the click left the pointer on
    for (let i = 0; i < 20; i++) {
      await p.page.mouse.wheel(0, 120);
      await sleep(30);
    }
    await settle(p);
    const far = await zoom(p);
    run.check(`${L} 휠로 끝까지 멀리: 가장 먼 단계, [−] 잠김`, far.step === far.maxStep && (await p.page.locator(OUT).isDisabled()), far);
  } else {
    const s = await p.ctx.newCDPSession(p.page);
    const cx = vp.width * 0.58;
    const cy = vp.height * 0.42;
    const pinch = async (from, to) => {
      const pts = (d) => [
        { x: cx - d, y: cy, id: 1, radiusX: 4, radiusY: 4, force: 1 },
        { x: cx + d, y: cy, id: 2, radiusX: 4, radiusY: 4, force: 1 },
      ];
      await s.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(from) });
      for (let i = 1; i <= 12; i++) {
        await s.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(from + ((to - from) * i) / 12) });
        await sleep(25);
      }
      await s.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await sleep(200);
      await settle(p);
    };
    const span = Math.min(vp.width, vp.height) / 2 - 50;
    for (const [from, to, dir, word] of [[40, Math.min(span, 110), -1, "두 손가락 벌리기: 가까이"], [Math.min(span, 110), 40, +1, "두 손가락 오므리기: 멀리"]]) {
      const a = await zoom(p);
      const k0 = await knobY(p);
      await pinch(from, to);
      const b = await zoom(p);
      const k1 = await knobY(p);
      run.check(
        `${L} ${word} (단계 ${a.level.toFixed(2)} → ${b.level.toFixed(2)}, ${a.distance.toFixed(2)}→${b.distance.toFixed(2)} m), 막대 손잡이 따라감 (${k0.toFixed(1)}→${k1.toFixed(1)})`,
        Math.sign(b.level - a.level) === dir && Math.sign(k1 - k0) === dir && b.visible,
        { a, b, k0, k1 },
      );
    }
    await thenStep("핀치");
    await s.detach().catch(() => {});
  }
}

const mapOpen = async (p) => {
  await press(p, p.page.locator('[aria-label="지도 보기"]'));
  await p.page.waitForFunction(() => window.__cv.getView().ovBlend > 0.99, null, { timeout: 8000 }).catch(() => {});
  await sleep(1200);
};
const mapClose = async (p) => {
  await press(p, p.page.locator('[aria-label="지도 보기"]'));
  await p.page.waitForFunction(() => window.__cv.getView().mode !== "ov" && window.__cv.getView().ovBlend < 0.01, null, { timeout: 8000 }).catch(() => {});
  await sleep(1200);
};
const stacks = (p) =>
  p.page.evaluate(() => {
    const shown = (sel) => {
      const e = document.querySelector(sel);
      return !!e && e.isConnected && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().width > 0;
    };
    return { play: shown('[data-testid="play-zoom-in"]'), map: shown('[data-testid="map-zoom-in"]'), groups: document.querySelectorAll(".cv-map-zoom").length };
  });

async function modesCase(p, L) {
  const before = await zoom(p);
  await mapOpen(p);
  let s = await stacks(p);
  run.check(`${L} 지도를 열면 지도 버튼만 (플레이 ${s.play}, 지도 ${s.map}, 묶음 ${s.groups}개)`, !s.play && s.map && s.groups === 1, s);
  await run.shot(p, `${L}-map-open.png`);
  await mapClose(p);
  s = await stacks(p);
  const after = await zoom(p);
  run.check(`${L} 지도를 닫으면 플레이 버튼으로 돌아옴, 카메라 거리 그대로 (${before.distance.toFixed(2)} → ${after.distance.toFixed(2)} m)`, s.play && !s.map && s.groups === 1 && Math.abs(after.distance - before.distance) < 1e-3, { s, before, after });
  // first person: no follow distance, no stack
  const toggle = async () => {
    if (p.touch) await p.page.locator('[aria-label="1인칭/3인칭 전환"]').tap();
    else await p.page.keyboard.press("KeyV");
    await sleep(900);
  };
  await toggle();
  s = await stacks(p);
  const m = await p.page.evaluate(() => window.__cv.getView().mode);
  run.check(`${L} 1인칭(${m})에서는 확대 버튼이 숨음`, m === "fp" && !s.play && !s.map, s);
  await run.shot(p, `${L}-first-person.png`);
  await toggle();
  s = await stacks(p);
  run.check(`${L} 3인칭으로 돌아오면 다시 보임`, (await p.page.evaluate(() => window.__cv.getView().mode)) === "tp" && s.play, s);
  // the menu covers the screen: no stack over it
  await press(p, p.page.locator('[aria-label="메뉴 열기"]'));
  await sleep(700);
  s = await stacks(p);
  run.check(`${L} 메뉴가 열려 있으면 숨음`, !s.play, s);
  await p.page.keyboard.press("Escape");
  await sleep(700);
  if ((await stacks(p)).play === false) {
    const close = p.page.locator('[aria-label="메뉴 닫기"]');
    if (await close.count()) await press(p, close.first());
    await sleep(700);
  }
  run.check(`${L} 메뉴를 닫으면 다시 보임`, (await stacks(p)).play);
}

/** Seated on a plaza bench: the wheel zooms there, so the stack stays and works. */
async function seatCase(p, L) {
  const seat = await p.page.evaluate(async () => (await window.__imp("/village/benchSeats.ts")).VILLAGE_SEATS[0]);
  const RING = 13.6;
  const walk = async (x, z) => {
    await walkTo(p, x, z);
    await sleep(300);
    await waitIdle(p, 25000);
    await sleep(250);
  };
  const at = await pos(p);
  const a0 = Math.round(Math.atan2(at.x, at.z) / (Math.PI / 4)) * (Math.PI / 4);
  const a1 = Math.round(Math.atan2(seat.standX, seat.standZ) / (Math.PI / 4)) * (Math.PI / 4);
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const steps = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 8)));
  if (Math.hypot(at.x, at.z) < 11.9) await walk(RING * Math.sin(a0), RING * Math.cos(a0));
  for (let k = 1; k <= steps; k++) await walk(RING * Math.sin(a0 + (d * k) / steps), RING * Math.cos(a0 + (d * k) / steps));
  await walk(seat.standX, seat.standZ);
  await act(p);
  for (let k = 0; k < 60 && (await pos(p)).seatIndex < 0; k++) await sleep(200);
  const si = (await pos(p)).seatIndex;
  run.check(`${L} 광장 벤치에 앉음 (자리 ${si})`, si >= 0);
  if (si < 0) return;
  await sleep(1500);
  const s = await stacks(p);
  run.check(`${L} 앉아 있어도 확대 버튼이 보임`, s.play, s);
  const z = await zoom(p);
  const w = await pressAndWatch(p, z.step > 0 ? IN : OUT);
  run.check(
    `${L} 앉아서 [${z.step > 0 ? "+" : "−"}]: 한 단계 (${w.before.distance.toFixed(2)}→${w.after.distance.toFixed(2)} m, 실제 ${w.d0.toFixed(2)}→${w.d1.toFixed(2)}), 그대로 앉아 있음`,
    Math.abs(w.after.step - w.before.step) === 1 && Math.abs(w.d1 - w.d0) > 0.05 && (await pos(p)).seatIndex === si,
    w,
  );
  await run.shot(p, `${L}-seated.png`);
  await act(p);
  for (let k = 0; k < 30 && (await pos(p)).seatIndex >= 0; k++) await sleep(150);
}

const browser = await launchBrowser();
try {
  for (const cs of CASES) {
    if (opt("only") && !cs.name.startsWith(opt("only"))) continue;
    const settings = { graphics: "low", ...(cs.leftHanded ? { leftHanded: true } : {}) };
    const A = await openPlayer(browser, run, { tag: cs.name, device: cs.device, settings });
    await run.step(`${cs.name}: 입장`, async () => {
      await joinVillage(A, "줌", cs.time);
      // the entry's loading screen lifts (the HUD is under it until then)
      await A.page.waitForFunction(() => !document.querySelector("[data-testid='village-loader']"), null, { timeout: 120000, polling: 200 }).catch(() => {});
      await sleep(3000);
      if (cs.leftHanded) run.check(`${cs.name}: 왼손잡이 설정이 켜짐`, (await A.page.evaluate(() => JSON.parse(localStorage.getItem("cv-settings-v1") || "{}").leftHanded)) === true);
      await A.page.waitForFunction(() => window.__cvPlayZoom?.().visible, null, { timeout: 8000 }).catch(() => {});
      await sleep(900);
    });
    await run.step(`${cs.name}: 배치`, async () => {
      await layoutAudit(A, cs.name, cs);
      await run.shot(A, `${cs.name}-open.png`);
    });
    await run.step(`${cs.name}: + / − 단계`, async () => stepCase(A, cs.name));
    await run.step(`${cs.name}: 휠·핀치`, async () => gestureCase(A, cs.name));
    await run.step(`${cs.name}: 지도·1인칭·메뉴`, async () => modesCase(A, cs.name));
    if (cs.seat) await run.step(`${cs.name}: 앉아서`, async () => seatCase(A, cs.name));
    await A.ctx.close();
  }
} finally {
  await browser.close();
}
process.exit(run.finish());
