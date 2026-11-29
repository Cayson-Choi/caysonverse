/**
 * e2e/map-labels-phone.mjs — 폰 지도를 끝까지 줄였을 때(가장 멀리) 장소 이름표가 하나도 숨지 않고, 서로 겹치지 않는지 (2026-11-29).
 *
 *   server:  PORT=2611 npx tsx src/index.ts                                          (in server/)
 *   client:  VITE_SERVER_URL=http://localhost:2611 npx vite --port 5211 --strictPort  (in client/)
 *   CV_CLIENT_URL=http://localhost:5211 node e2e/map-labels-phone.mjs [--out=<증거 폴더>] [--only=portrait|landscape|pc]
 *
 * 폰 세로 375x812, 폰 가로 812x375, PC 1280x800 에서: 지도를 열고 휠로 끝까지 줄인 뒤, 모든 장소 칩(MAP_PLACES)이 보이고(숨김 0),
 * 이름이 읽히며(글자 9px 이상), 칩끼리·"내 위치"와 겹치지 않는지 확인한다. 콘솔 오류 0.
 */
import { mkdirSync } from "node:fs";
import { DESKTOP, PHONE, createRun, launchBrowser, openPlayer, press, sleep } from "./lib/common.mjs";
import { NOON, joinVillage } from "./lib/village.mjs";

const args = process.argv.slice(2);
const opt = (n) => (args.find((a) => a.startsWith(`--${n}=`)) ?? "").slice(n.length + 3);
const run = createRun("map-labels-phone");
if (opt("out")) run.evidence = opt("out");
mkdirSync(run.evidence, { recursive: true });
run.allow("D3D shader warning X3595 (high tier)", /X3595/);
run.allow("THREE.WebGLProgram info log of that shader", /THREE.WebGLProgram: Program Info Log/);

const LANDSCAPE = { ...PHONE, viewport: { width: 812, height: 375 } };
const DEVICES = [
  ["portrait", PHONE],
  ["landscape", LANDSCAPE],
  ["pc", DESKTOP],
];

/** Every place chip and "내 위치": shown?, its rect, its font size, the text a viewer reads. */
const chips = (p) =>
  p.page.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll(".cv-map-place")) {
      const tag = e.querySelector(".cv-map-place-tag");
      const r = tag.getBoundingClientRect();
      const cs = getComputedStyle(e);
      const name = e.querySelector(".cv-map-place-name");
      const short = e.querySelector(".cv-map-place-short");
      const shown = (el) => !!el && getComputedStyle(el).display !== "none";
      out.push({
        id: e.dataset.mapPlace,
        visible: cs.display !== "none" && cs.visibility !== "hidden",
        compact: e.classList.contains("is-compact"),
        text: shown(name) ? name.textContent : shown(short) ? short.textContent : "",
        font: parseFloat(getComputedStyle(tag).fontSize),
        r: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
      });
    }
    const me = document.querySelector(".cv-map-me:not(.cv-lake-map-label)");
    const mr = me?.getBoundingClientRect();
    return { chips: out, me: me && getComputedStyle(me).display !== "none" ? { left: mr.left, right: mr.right, top: mr.top, bottom: mr.bottom } : null };
  });

const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

async function zoomAllOut(p, vp) {
  // the wheel zooms the map's height (clamped at fit×1.1): enough notches to reach the ceiling
  for (let i = 0; i < 12; i++) {
    await p.page.evaluate(([x, y]) => {
      const c = document.querySelector("canvas");
      c.dispatchEvent(new WheelEvent("wheel", { deltaY: 400, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    }, [vp.width / 2, vp.height / 2]);
    await sleep(60);
  }
  await sleep(1500);
}

async function check(p, dev) {
  const vp = p.page.viewportSize();
  await press(p, p.page.locator('[aria-label="지도 보기"]'));
  await p.page.waitForFunction(() => window.__cv.getView().ovBlend > 0.99, null, { timeout: 8000 }).catch(() => {});
  await sleep(1200);
  const h0 = await p.page.evaluate(() => window.__cv.getView().ovHeight);
  await zoomAllOut(p, vp);
  const h1 = await p.page.evaluate(() => window.__cv.getView().ovHeight);
  run.check(`${dev}: 지도를 끝까지 줄임 (높이 ${h0.toFixed(0)} → ${h1.toFixed(0)} m)`, h1 > h0 * 1.05, { h0, h1 });
  await sleep(800);
  const { chips: cs, me } = await chips(p);
  const hidden = cs.filter((c) => !c.visible).map((c) => c.id);
  run.check(`${dev}: 장소 이름표 ${cs.length}개 모두 보임 (숨김 ${hidden.length})`, cs.length >= 8 && hidden.length === 0, hidden);
  const unread = cs.filter((c) => c.visible && (!c.text || c.font < 9)).map((c) => `${c.id}:${c.text}/${c.font}`);
  run.check(`${dev}: 이름표마다 글자가 보임 (9px 이상)`, unread.length === 0, unread);
  const vis = cs.filter((c) => c.visible);
  const pairs = [];
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) if (hit(vis[i].r, vis[j].r)) pairs.push(`${vis[i].id}/${vis[j].id}`);
  run.check(`${dev}: 이름표끼리 겹치지 않음`, pairs.length === 0, pairs);
  const onMe = me ? vis.filter((c) => hit(c.r, me)).map((c) => c.id) : [];
  run.check(`${dev}: "내 위치"와 겹치는 이름표 없음`, onMe.length === 0, { onMe, me });
  const off = vis.filter((c) => c.r.left < 0 || c.r.top < 0 || c.r.right > vp.width || c.r.bottom > vp.height).map((c) => c.id);
  run.log?.(`${dev}: 화면 밖 칩 ${off.join(",") || "없음"}; 짧은 이름 ${vis.filter((c) => c.compact).map((c) => c.id).join(",") || "없음"}`);
  console.log(`  ${dev}:`, JSON.stringify(cs.map((c) => [c.id, c.visible ? (c.compact ? "short" : "full") : "HIDDEN", c.text, c.font])));
  await run.shot(p, `${dev}-map-zoomed-out.png`);
  // zoomed back in (a phone: the big chips again, their 48 px presses) — still every name, none on another
  // to about a third of the whole-village height (a phone's chips are big again from about 2.8 px per metre)
  for (let i = 0; i < 40 && (await p.page.evaluate(() => window.__cv.getView().ovHeight)) > 0.33 * h1; i++) {
    await p.page.evaluate(() => document.querySelector("canvas").dispatchEvent(new WheelEvent("wheel", { deltaY: -300, bubbles: true, cancelable: true })));
    await sleep(60);
  }
  await sleep(1800);
  const h2 = await p.page.evaluate(() => window.__cv.getView().ovHeight);
  const z = await chips(p);
  const zv = z.chips.filter((c) => c.visible);
  const zp = [];
  for (let i = 0; i < zv.length; i++) for (let j = i + 1; j < zv.length; j++) if (hit(zv[i].r, zv[j].r)) zp.push(`${zv[i].id}/${zv[j].id}`);
  const big = p.touch ? zv.every((c) => c.font >= 13) : true;
  run.check(`${dev}: 확대(높이 ${h2.toFixed(0)} m)하면 ${p.touch ? "큰 이름표로 돌아오고 " : ""}겹침 없음 (보임 ${zv.length}/${z.chips.length})`, zp.length === 0 && big, { zp, fonts: zv.map((c) => c.font) });
  await run.shot(p, `${dev}-map-zoomed-in.png`);
}

const browser = await launchBrowser();
try {
  for (const [dev, device] of DEVICES) {
    if (opt("only") && opt("only") !== dev) continue;
    const A = await openPlayer(browser, run, { tag: dev, device, settings: { graphics: "low" } });
    await run.step(`${dev}: 입장`, async () => {
      await joinVillage(A, "지도", NOON);
      await sleep(4000);
    });
    await run.step(`${dev}: 끝까지 줄인 지도의 이름표`, async () => check(A, dev));
    await A.ctx.close();
  }
} finally {
  await browser.close();
}
process.exit(run.finish());
