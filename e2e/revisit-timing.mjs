/**
 * e2e/revisit-timing.mjs — 첫 방문과 재방문: the press of 입장하기 to the first view, in one browser profile (its disk cache kept), visited twice;
 * how many requests went to the server each time (304 = "has it changed?", asked and answered no).
 *   CV_CLIENT_URL=https://www.cayson.xyz node e2e/revisit-timing.mjs [--only=pc|phone] [--visits=2] [--dwell=0]
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const URL0 = process.env.CV_CLIENT_URL || "http://localhost:5792";
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const PROFILES = {
  pc: { device: { viewport: { width: 1280, height: 800 } }, down: 30e6 / 8, up: 10e6 / 8, latency: 20, cpu: 1 },
  phone: { device: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" }, down: 9e6 / 8, up: 3e6 / 8, latency: 60, cpu: 4 },
};
for (const name of args.only ? [args.only] : ["pc", "phone"]) {
  const P = PROFILES[name];
  const dir = mkdtempSync(join(tmpdir(), "cv-revisit-"));
  for (let v = 1; v <= Number(args.visits ?? 2); v++) {
    const ctx = await chromium.launchPersistentContext(dir, { headless: true, ...P.device, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--disk-cache-size=1073741824"] });
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: P.latency, downloadThroughput: P.down, uploadThroughput: P.up });
    if (P.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: P.cpu });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const ids = new Map();
    let cached = 0, asked = 0, fetched = 0, bytes = 0;
    cdp.on("Network.responseReceived", ({ requestId, response: r }) => {
      if (!r.url.startsWith(new URL(URL0).origin)) return;
      ids.set(requestId, r);
      if (r.fromDiskCache || r.fromPrefetchCache) cached++;
      else fetched++;
    });
    cdp.on("Network.responseReceivedExtraInfo", ({ statusCode }) => { if (statusCode === 304) asked++; });
    cdp.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => { if (ids.has(requestId)) bytes += encodedDataLength; });
    await page.goto(URL0 + "/", { waitUntil: "domcontentloaded" });
    await page.locator("input.cv-input").first().waitFor({ state: "visible", timeout: 120000 });
    await page.locator("input.cv-input").first().fill("재기" + Math.floor(Math.random() * 90 + 10));
    if (Number(args.dwell) > 0) await page.waitForTimeout(Number(args.dwell));
    await page.evaluate(() => {
      const t0 = performance.now();
      const m = (window.__rv = { visible: null });
      const id = setInterval(() => {
        const veil = document.querySelector(".cv-veg-veil");
        const loader = document.querySelector("[data-testid='village-loader']");
        if (!document.querySelector("input.cv-input") && document.querySelector("canvas") && !(veil && (veil.getAttribute("data-covered") === "1" || parseFloat(getComputedStyle(veil).opacity) > 0.5)) && loader?.getAttribute("data-open") !== "1") {
          m.visible = Math.round(performance.now() - t0);
          clearInterval(id);
        }
      }, 50);
    });
    await page.locator(".cv-submit").click();
    await page.waitForFunction(() => window.__rv.visible !== null, null, { timeout: 180000, polling: 200 }).catch(() => {});
    const t = await page.evaluate(() => window.__rv.visible);
    console.log(`${name} 방문 ${v}: 첫 화면 ${t} ms, 서버에 간 요청 ${fetched} (그중 '안 바뀜' 확인 ${asked}), 저장된 것 ${cached}, 받은 ${(bytes / 1e6).toFixed(1)} MB, 오류 ${errors.length}${errors.length ? " " + errors[0].slice(0, 200) : ""}`);
    if (args.shots) await page.screenshot({ path: `${args.shots}/${name}-${v}-reveal.png` });
    await page.waitForTimeout(8000);
    if (args.shots) await page.screenshot({ path: `${args.shots}/${name}-${v}-later.png` });
    await ctx.close();
  }
  rmSync(dir, { recursive: true, force: true });
}
