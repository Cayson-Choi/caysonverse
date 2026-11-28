/**
 * e2e/e2e-watchdog-selftest.mjs — the e2e harness fails instead of hanging (2026-11-28: lots2-walk sat 70 minutes in one step).
 * No game server needed (blank pages):  node e2e/e2e-watchdog-selftest.mjs
 *
 *  1. a page call that never comes back (a promise waiting on a frame that is never drawn) fails after the run's pageCallMs,
 *     naming the call, where it was made and what the page is doing;
 *  2. a step whose own code never ends fails at its watchdog (`{ minutes }`), and the run goes on to the next step;
 *  3. a page whose script is stuck in a loop: the step watchdog names the pending call and says the page's main thread is stuck.
 * Exit 0 when the harness behaved (each of the three failed fast and clearly).
 */
import { createRun, launchBrowser, openPlayer, sleep } from "./lib/common.mjs";

const inner = createRun("e2e-watchdog-selftest-inner", { pageCallMs: 4000 });
const browser = await launchBrowser();
const t = {};

let t0 = Date.now();
await inner.step("a page call that never comes back", async () => {
  const p = await openPlayer(browser, inner, { tag: "never" });
  await p.page.evaluate(() => new Promise(() => {}));
});
t.call = Date.now() - t0;

t0 = Date.now();
await inner.step("a step whose own code never ends", async () => {
  await new Promise(() => {});
}, { minutes: 0.1 });
t.step = Date.now() - t0;

t0 = Date.now();
const busy = createRun("e2e-watchdog-selftest-busy");
await busy.step("a page stuck in a loop", async () => {
  const p = await openPlayer(browser, busy, { tag: "loop" });
  await p.page.evaluate(() => {
    window.spinForever = function spinForever() {
      for (;;);
    };
    setTimeout(() => window.spinForever(), 200);
  });
  await sleep(500);
  await p.page.evaluate(() => 1);
}, { minutes: 0.25 });
t.loop = Date.now() - t0;
await browser.close().catch(() => {});

const row = (run, re) => run.results.find((r) => !r.ok && re.test(r.name + " " + JSON.stringify(r.detail)));
const checks = [
  ["the never-ending page call failed in ~4 s, naming the call and its caller", t.call < 30000 && !!row(inner, /did not come back in 4s.*e2e-watchdog-selftest\.mjs/)],
  ["the never-ending step failed at its 6 s watchdog", t.step < 30000 && !!row(inner, /step finished within its watchdog \(6s\).*no page call pending/)],
  ["the stuck page: the watchdog names the pending call and that the page's main thread is stuck", t.loop < 60000 && !!row(busy, /watchdog \(15s\).*page\.evaluate\(\(\) => 1\).*main thread is stuck/)],
];
console.log("\n── self-test");
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
console.log(JSON.stringify(t));
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
