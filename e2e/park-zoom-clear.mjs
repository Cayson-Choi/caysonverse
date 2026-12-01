/**
 * e2e/park-zoom-clear.mjs — 케이슨랜드: the camera's + / − stack never lies over the ride card or any other control (owner 2026-12-01),
 * on several PC and phone screens; on a phone with the card as it is, folded, and with the other rides open.
 *   CV_CLIENT_URL=http://localhost:5491 node e2e/park-zoom-clear.mjs --out=<folder>
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PHONE, createRun, launchBrowser, openPlayer, press, sleep, walkTo, waitIdle } from "./lib/common.mjs";
import { act, areaOf, joinVillage } from "./lib/village.mjs";

const run = createRun("park-zoom-clear");
run.evidence = (process.argv.find((a) => a.startsWith("--out=")) ?? "--out=tmp-parkzoom").slice(6);
mkdirSync(run.evidence, { recursive: true });
run.allow("D3D X3595", /X3595/);
run.allow("D3D shader info log", /THREE.WebGLProgram: Program Info Log/);
const browser = await launchBrowser();
const size = (w, h) => ({ width: w, height: h });

async function enterPark(p) {
  const g = await p.page.evaluate(async () => (await window.__imp("/village/parkArea.ts")).parkGateDoor().pad);
  for (let i = 0; i < 5 && (await areaOf(p)) !== "park"; i++) {
    await p.page.evaluate(async ([x, z]) => {
      const plan = await window.__imp("/src/game/clickPlan.ts");
      const move = await window.__imp("/src/game/clickMove.ts");
      const am = await window.__imp("/src/game/activeMap.ts");
      const me = window.__cv.getPos();
      move.setClickTarget(x, z, 0, plan.findDetour(me.x, me.z, x, z, am.getActiveMap().geometry.obstacles, am.activeBounds(), undefined, { ratio: 6, slack: 40, margin: 40 }) ?? undefined);
    }, [g.x, g.z - 0.5]);
    await sleep(500);
    await p.page.waitForFunction(() => (window.__cvClickTarget?.() ?? null) === null, null, { timeout: 120000 }).catch(() => {});
    await act(p);
    await sleep(5000);
  }
  await p.page.waitForFunction(() => !document.body.innerText.includes("케이슨랜드로 가는 중"), null, { timeout: 90000 });
  await sleep(1500);
  return (await areaOf(p)) === "park";
}
const audit = (p) =>
  p.page.evaluate(() => {
    const z = document.querySelector(".cv-play-zoom");
    if (!z) return { seen: false };
    const a = z.getBoundingClientRect();
    const hits = [];
    for (const e of document.querySelectorAll("button, input, .cv-ride, .cv-hud-zone, .cv-hud-people, .cv-compass, .cv-stick-zone:not(.is-ov), .cv-chat-rows")) {
      if (z.contains(e)) continue;
      const cs = getComputedStyle(e), b = e.getBoundingClientRect();
      if (b.width < 1 || b.height < 1 || cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.05) continue;
      if (a.left < b.right + 4 && a.right > b.left - 4 && a.top < b.bottom + 4 && a.bottom > b.top - 4) hits.push(e.className || e.tagName);
    }
    return { seen: getComputedStyle(z).visibility !== "hidden", inside: a.left >= 0 && a.top >= 0 && a.right <= innerWidth && a.bottom <= innerHeight, hits, at: [a.left, a.top, a.right, a.bottom].map(Math.round), card: !!document.querySelector(".cv-ride") };
  });

for (const [name, device, sizes] of [
  ["pc", DESKTOP, [size(1280, 800), size(1920, 1080), size(1366, 650), size(1280, 561), size(1024, 768)]],
  ["phone", PHONE, [size(390, 844), size(375, 667), size(360, 740), size(844, 390), size(667, 375)]],
]) {
  const p = await openPlayer(browser, run, { tag: name, device });
  await joinVillage(p, "겹침" + name.slice(0, 2), "2026-11-03T22:30");
  run.check(`${name} 케이슨랜드 입장`, await enterPark(p));
  for (const s of sizes) {
    await p.page.setViewportSize(s);
    await sleep(1500);
    const states = name === "pc" ? ["기본"] : ["기본", "접음", "목록"];
    for (const st of states) {
      if (st !== "기본") {
        const t = p.page.locator(`[data-testid=${st === "접음" ? "ride-fold" : "ride-more"}]`).first();
        if (!(await t.count())) continue;
        await t.evaluate((b) => b.click());
        await sleep(1200);
      }
      const r = await audit(p);
      run.check(`${name} ${s.width}x${s.height} ${st}: 카드·버튼과 4px 이상 떨어짐`, r.seen && r.card && r.inside && r.hits.length === 0, r);
      await p.page.screenshot({ path: join(run.evidence, `${name}-${s.width}x${s.height}-${st === "기본" ? "a" : st === "접음" ? "fold" : "list"}.png`) });
      if (st !== "기본") {
        await p.page.locator(`[data-testid=${st === "접음" ? "ride-fold" : "ride-more"}]`).first().evaluate((b) => b.click());
        await sleep(900);
      }
    }
  }
  await p.ctx?.close?.();
}
const code = run.finish();
await browser.close();
process.exit(code);
