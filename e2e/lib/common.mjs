// Shared helpers of the 케이슨 마을 E2E scripts (e2e/village-*.mjs and the camera / click / remote / chat scripts). Plain
// Playwright against the dev stack, in the style of the other e2e scripts:
//
//   server:  PORT=2811 npx tsx src/index.ts                                       (in server/)
//   client:  VITE_SERVER_URL=http://localhost:2811 npx vite --port 5411 --strictPort   (in client/)
//   CV_CLIENT_URL=http://localhost:5411 node e2e/village-desktop.mjs               # CV_CLIENT_URL defaults to http://localhost:5173
//
// Console policy (exit code 1 on anything else): the only console lines allowed are the known react-three-fiber
// THREE.Clock deprecation warning. Any other console error/warning or page error fails the run.
//
// Page code reaches the app's modules through `window.__imp(path)`: it imports the SAME module instance the app
// loaded (Vite appends ?t=… versions; a plain import("/src/…") would create a second copy with its own state).
//
// A step never hangs the run (2026-11-28: lots2-walk sat 70 minutes in its phone step on a page call that never came
// back): every step has a watchdog, and every page call is tracked (what, from where in the script, since when), so a
// step past its limit fails naming what it still waits on, and the pages it hung on are closed (see run.step).
//   CV_E2E_STEP_MINUTES=10   every step's limit (default 10 minutes; 0 = no watchdog), stretched by CV_E2E_SLOW;
//                            run.step(title, fn, { minutes }) gives one step its own
//   CV_E2E_WAIT_LOG=90       a page call pending this long (s, × CV_E2E_SLOW) is logged ("[wait] …") with what the page
//                            is doing (answering? drawing frames? its script busy where?), again every 5 minutes

import { chromium } from "playwright";
import { AsyncLocalStorage } from "node:async_hooks";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, "..", "..");
export const CLIENT_URL = process.env.CV_CLIENT_URL || "http://localhost:5173";
export const EVIDENCE = join(REPO, ".superpowers", "sdd", "evidence", "village");
mkdirSync(EVIDENCE, { recursive: true });

export const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
export const DESKTOP = { viewport: { width: 1280, height: 800 } };
export const PHONE = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: IPHONE_UA };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** CV_E2E_SLOW=3 stretches the load / join timeouts on an overloaded machine (the checks themselves are unchanged). */
export const SLOW = Math.max(1, Number(process.env.CV_E2E_SLOW || 1));
export const r2 = (n) => Math.round(n * 100) / 100;

// ───────────────────────────────────── the step watchdog (see the header) ─────────────────────────────────────

const envNumber = (key, fallback) => {
  const v = process.env[key];
  return v === undefined || v === "" || !Number.isFinite(Number(v)) ? fallback : Number(v);
};
/** Every step's watchdog in minutes (CV_E2E_STEP_MINUTES, 0 = none); run.step's `{ minutes }` gives one step its own. */
export const STEP_MINUTES = envNumber("CV_E2E_STEP_MINUTES", 10);
/** A page call pending this long (ms) is logged with what the page is doing. */
const WAIT_LOG_MS = envNumber("CV_E2E_WAIT_LOG", 90) * 1000 * SLOW;
const TIMED_OUT = Symbol("timed out");
/** The step a piece of script runs for (its checks are filed under it, its page calls too). */
const stepScope = new AsyncLocalStorage();

/** 38s, 4m05s. */
export const fmtMs = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
};
/** `promise`, or TIMED_OUT when it has not settled in `ms`. */
function within(promise, ms) {
  let t;
  return Promise.race([promise, new Promise((res) => (t = setTimeout(res, ms, TIMED_OUT)))]).finally(() => clearTimeout(t));
}

/** Where in the e2e scripts a call is made: "waitIdle (e2e/lib/common.mjs:269) < walkPlanned (e2e/lots2-walk.mjs:169) < …". */
function callSite() {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  const stack = new Error().stack ?? "";
  Error.stackTraceLimit = limit;
  const out = [];
  for (const line of stack.split("\n").slice(1)) {
    const m = /^at (?:async )?(?:(.+?) \()?(.+?):(\d+):\d+\)?$/.exec(line.trim());
    if (!m) continue;
    const file = m[2].replace(/\\/g, "/");
    const at = file.lastIndexOf("/e2e/");
    const fn = (m[1] ?? "<anonymous>").replace(/ \[as [^\]]+\]$/, "");
    if (at < 0 || /trackedCall|callSite/.test(fn)) continue;
    const where = file.slice(at + 1);
    if (where === "e2e/lib/common.mjs" && (fn === "<anonymous>" || fn.endsWith("step"))) continue; // run.step's own frames
    out.push(`${fn} (${where}:${m[3]})`);
  }
  return out.slice(0, 7).join(" < ") || "?";
}

/** The page calls that can wait, tracked for the watchdog (a locator's actions have their own timeouts). */
const TRACKED_CALLS = ["evaluate", "evaluateHandle", "waitForFunction", "waitForSelector", "waitForEvent", "waitForLoadState", "waitForURL", "waitForTimeout", "goto", "reload", "screenshot"];
function describeCall(name, args) {
  const a = args[0];
  let text = "";
  if (typeof a === "function" || typeof a === "string" || typeof a === "number") text = String(a);
  else if (a && typeof a === "object" && typeof a.path === "string") text = a.path.split(/[\\/]/).pop();
  text = text.replace(/\s+/g, " ").trim();
  return `page.${name}(${text.length > 150 ? text.slice(0, 150) + "…" : text})`;
}

/**
 * What a page that keeps a call waiting is doing: whether it answers (and draws frames), or — when it does not — where its
 * script is busy (a DevTools pause interrupts a page stuck in script; none comes when it is blocked outside script).
 */
export async function probePage(page) {
  if (page.isClosed()) return "the page is closed";
  const raw = Object.getPrototypeOf(page).evaluate; // the untracked call
  const state = await within(
    raw.call(page, () => ({
      visibility: document.visibilityState,
      screen: window.__cv?.getScreen?.() ?? null,
      contextLost: document.querySelector("canvas")?.getContext("webgl2")?.isContextLost?.() ?? null,
    })),
    4000,
  ).catch((e) => ({ error: String(e?.message ?? e).split("\n")[0].slice(0, 160) }));
  if (state?.error) return `the page is gone (${state.error})`;
  if (state !== TIMED_OUT) {
    const frame = await within(
      raw.call(page, () => new Promise((res) => { const t = setTimeout(() => res(false), 4000); requestAnimationFrame(() => { clearTimeout(t); res(true); }); })),
      6000,
    ).catch(() => false);
    return `the page answers ${JSON.stringify(state)} and ${frame === true ? "draws frames" : "draws NO frames (requestAnimationFrame does not fire)"}`;
  }
  let s = null;
  try {
    s = await within(page.context().newCDPSession(page), 5000);
    if (s === TIMED_OUT) return "the page does not answer, and DevTools does not attach";
    const paused = new Promise((res) => s.once("Debugger.paused", res));
    // (DevTools' debugger only switches on between tasks: a page spinning in one long script never lets it, nor one blocked outside script)
    if ((await within(s.send("Debugger.enable"), 5000)) === TIMED_OUT) return "the page does not answer: its main thread is stuck (a script that never ends, or blocked in the browser: GPU, native code)";
    await within(s.send("Debugger.pause"), 5000);
    const ev = await within(paused, 6000);
    if (ev === TIMED_OUT) return "the page does not answer and runs no script to pause in (blocked in the browser: GPU, native code)";
    const frames = ev.callFrames.slice(0, 8).map((f) => `${f.functionName || "<anonymous>"} (${String(f.url).replace(/^https?:\/\/[^/]+/, "").split("?")[0]}:${f.location.lineNumber + 1})`);
    await within(s.send("Debugger.resume"), 3000).catch(() => {});
    return `the page does not answer: its script is busy in ${frames.join(" < ")}`;
  } catch (e) {
    return `the page does not answer (probe: ${String(e?.message ?? e).split("\n")[0].slice(0, 160)})`;
  } finally {
    if (s && s !== TIMED_OUT) s.detach().catch(() => {});
  }
}

/** The last line the run printed (the watchdog's report quotes it). */
let lastLine = "";
let logWrapped = false;
function rememberLastLine() {
  if (logWrapped) return;
  logWrapped = true;
  const log = console.log;
  console.log = function (...a) {
    const s = a.map((x) => (typeof x === "string" ? x : String(x))).join(" ").trim();
    if (s && !s.startsWith("[wait]")) lastLine = s;
    return log.apply(this, a);
  };
}

// ───────────────────────────────────── a run: checks, errors, evidence ─────────────────────────────────────

/** Console lines that are expected (the known Clock warning). */
const ALLOWED_CONSOLE = [
  { name: "THREE.Clock deprecation", re: /THREE\.Clock/ },
  // ANGLE/D3D's HLSL compiler (the PC tier's GPU path) notes a gradient in three.js's own shadow-sampling loop the first time a
  // lit program compiles: a driver notice about stock three.js shader code, not an app error (seen in e2e/village-bus-stop.mjs
  // with the bus parked and nobody aboard).
  // Leaving the park (its scene is torn down while a program is still compiling): a driver notice, the app keeps working.
  { name: "ANGLE glGetProgramiv notice", re: /glGetProgramiv: Program object expected/ },
  { name: "ANGLE X3595 shader-compile notice", re: /X3595|THREE\.WebGLProgram: Program Info Log/ },
];

/**
 * A run: its checks, the console watch, the evidence. `pageCallMs`: every page.evaluate of the run fails when it has not
 * come back in this long (× CV_E2E_SLOW) — a run whose page calls are all short asks for it (lots2-walk); the step
 * watchdog stands behind every run.
 */
export function createRun(name, { pageCallMs = 0 } = {}) {
  rememberLastLine();
  const results = [];
  const errors = [];
  const allowed = {};
  /** Temporary allowances (see run.allow). */
  const extraAllowed = [];
  let currentStep = "setup";
  /** The page calls not yet back: { tag, page, what, from, t0, scope, warned, overdue }. */
  const pending = new Set();
  /** Every tracked page → { tag, scope } (the step it was opened in). */
  const pages = new Map();
  /** Each step's time: { title, ms, timedOut? }. */
  const steps = [];
  const record = (step, label, ok, detail) => {
    results.push({ step, name: label, ok: !!ok, detail: detail === undefined ? null : detail });
    const text = detail === undefined ? "" : "  " + (typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400);
    console.log(`${ok ? "PASS" : "FAIL"}  [${step}] ${label}${text}`);
    return !!ok;
  };
  const run = {
    name,
    results,
    errors,
    allowed,
    steps,
    pageCallMs: pageCallMs > 0 ? pageCallMs * SLOW : 0,
    evidence: join(EVIDENCE, name),
    check(label, ok, detail) {
      const scope = stepScope.getStore();
      if (scope?.abandoned) {
        // a step its watchdog gave up on, still winding down: not counted (the watchdog's own check stands for it)
        console.log(`(late)  [${scope.title}] ${ok ? "pass" : "fail"}: ${label} (after the watchdog, not counted)`);
        return !!ok;
      }
      return record(scope?.title ?? currentStep, label, ok, detail);
    },
    /**
     * One step: `fn` runs to its end, or fails. Its watchdog (CV_E2E_STEP_MINUTES, default 10 min, or `{ minutes }` for this
     * step; both × CV_E2E_SLOW): a step still running after it fails with what it still waits on, and the pages it hung on
     * (and the ones it opened) are closed so the run goes on. A step that throws closes the pages it left a call overdue on.
     */
    async step(title, fn, { minutes } = {}) {
      currentStep = title;
      console.log(`\n── ${title}`);
      const scope = { title, t0: Date.now(), abandoned: false };
      const limit = STEP_MINUTES > 0 && (minutes ?? STEP_MINUTES) > 0 ? (minutes ?? STEP_MINUTES) * 60000 * SLOW : 0;
      const work = stepScope.run(scope, async () => fn());
      let timer;
      try {
        const out = limit ? await Promise.race([work, new Promise((res) => (timer = setTimeout(res, limit, TIMED_OUT)))]) : await work;
        if (out === TIMED_OUT) {
          scope.abandoned = true;
          work.catch(() => {}); // it ends once the pages it waits on are closed
          await stuck(scope, limit);
        }
      } catch (err) {
        record(title, "step ran to the end", false, String(err && err.stack ? err.stack : err).slice(0, 900));
        await closePages((page) => [...pending].some((op) => op.page === page && op.overdue));
      } finally {
        clearTimeout(timer);
        const ms = Date.now() - scope.t0;
        steps.push(scope.abandoned ? { title, ms, timedOut: true } : { title, ms });
        console.log(`   (step: ${fmtMs(ms)}${limit ? ` of its ${fmtMs(limit)}` : ""})`);
      }
    },
    /**
     * Allow one more console line for a while: the Colyseus SDK logs "Room connection was closed unexpectedly (4002)" when the
     * server refuses a join. Returns the function that ends the allowance.
     */
    allow(label, re) {
      const entry = { name: label, re };
      extraAllowed.push(entry);
      return () => extraAllowed.splice(extraAllowed.indexOf(entry), 1);
    },
    /** Console + page error watcher for one page; its calls are tracked for the step watchdog too. */
    watch(page, tag) {
      track(page, tag);
      page.on("pageerror", (e) => errors.push(`[${tag}] pageerror: ${e.message}`));
      page.on("console", (m) => {
        const type = m.type();
        if (process.env.CV_GLTRACE && m.text().startsWith("[gltrace]")) console.log(`[${tag}] ${m.text()}`);
        if (type !== "error" && type !== "warning") return;
        const text = m.text();
        const hit = [...ALLOWED_CONSOLE, ...extraAllowed].find((a) => a.re.test(text));
        if (hit) {
          allowed[hit.name] = (allowed[hit.name] ?? 0) + 1;
          return;
        }
        errors.push(`[${tag}] console.${type}: ${text.slice(0, 300)}`);
      });
    },
    /** Screenshot into the evidence folder (never fails the run). */
    async shot(player, file) {
      const page = player.page ?? player;
      mkdirSync(run.evidence, { recursive: true });
      await page.screenshot({ path: join(run.evidence, file) }).catch(() => {});
    },
    /** Write the evidence JSON, print the totals, return the exit code. */
    finish(extra = {}) {
      mkdirSync(run.evidence, { recursive: true });
      const failed = results.filter((r) => !r.ok).length;
      if (errors.length) results.push({ step: "end", name: "no unexpected console/page errors", ok: false, detail: errors.slice(0, 12) });
      else results.push({ step: "end", name: "no unexpected console/page errors", ok: true, detail: { allowedConsole: allowed } });
      console.log(errors.length ? `FAIL  [end] no unexpected console/page errors` : `PASS  [end] no unexpected console/page errors  ${JSON.stringify(allowed)}`);
      for (const e of errors.slice(0, 12)) console.log("   " + e);
      writeFileSync(join(run.evidence, `assertions-${name}.json`), JSON.stringify({ results, errors, allowedConsole: allowed, steps, ...extra }, null, 2));
      clearInterval(beat);
      const bad = results.filter((r) => !r.ok).length;
      console.log(`\n${results.length - bad}/${results.length} passed${failed !== bad ? " (console errors counted)" : ""}; unexpected console/page errors: ${errors.length}`);
      return bad === 0 ? 0 : 1;
    },
  };

  /** A page's calls tracked: each one in `pending` from the moment it is made to its end (and limited: pageCallMs). */
  function track(page, tag) {
    if (pages.has(page)) return;
    pages.set(page, { tag, scope: stepScope.getStore() ?? null });
    page.on("close", () => pages.delete(page));
    for (const callName of TRACKED_CALLS) {
      const orig = page[callName];
      if (typeof orig !== "function") continue;
      page[callName] = function trackedCall(...args) {
        const op = { tag, page, what: describeCall(callName, args), from: callSite(), t0: Date.now(), scope: stepScope.getStore() ?? null, warned: 0, overdue: false };
        pending.add(op);
        let out;
        try {
          out = orig.apply(page, args);
        } catch (e) {
          pending.delete(op);
          throw e;
        }
        const done = Promise.resolve(out).finally(() => {
          pending.delete(op);
          if (op.scope) op.scope.lastDone = { tag, what: op.what, from: op.from, ms: Date.now() - op.t0, at: Date.now() };
        });
        const limit = callName === "evaluate" || callName === "evaluateHandle" ? run.pageCallMs : 0;
        if (!limit) return done;
        let t;
        const over = new Promise((_, reject) => {
          t = setTimeout(async () => {
            op.overdue = true;
            // what the page is doing while it keeps the call (it answers but its promise never ends? no frames? script busy?)
            const doing = await probePage(page).catch((e) => `probe failed: ${String(e?.message ?? e).slice(0, 120)}`);
            reject(new Error(`[${tag}] ${op.what} did not come back in ${fmtMs(limit)} (called from ${op.from}); ${doing}`));
          }, limit);
        });
        return Promise.race([done, over]).finally(() => clearTimeout(t));
      };
    }
  }

  /** Close the pages (their contexts) `pick` names: the calls waiting on them end. */
  async function closePages(pick) {
    const shut = [...pages].filter(([page, info]) => !page.isClosed() && pick(page, info));
    if (!shut.length) return;
    await Promise.all(shut.map(([page]) => within(page.context().close(), 20000).catch(() => {})));
    console.log(`   (closed ${shut.length} page${shut.length > 1 ? "s" : ""} the step left waiting: ${shut.map(([, i]) => i.tag).join(", ")})`);
  }

  /** The watchdog's report: the step, what it still waits on (oldest first), what those pages are doing; then they are closed. */
  async function stuck(scope, limit) {
    const now = Date.now();
    const mine = [...pending].filter((op) => op.scope === scope).sort((a, b) => a.t0 - b.t0);
    const waits = mine.slice(0, 3).map((op) => `[${op.tag}] ${op.what} for ${fmtMs(now - op.t0)}, called from ${op.from}`);
    const probes = [];
    for (const page of new Set(mine.map((op) => op.page))) probes.push(`[${pages.get(page)?.tag ?? "?"}] ${await probePage(page)}`);
    const before = lastLine;
    const ld = scope.lastDone;
    const last = ld ? `[${ld.tag}] ${ld.what} (took ${fmtMs(ld.ms)}, ended ${fmtMs(now - ld.at)} before, called from ${ld.from})` : "none";
    const what = waits[0] ?? `no page call pending: the step's own code (a loop, a sleep, a promise of its own); its last page call: ${last}`;
    record(scope.title, `step finished within its watchdog (${fmtMs(limit)}): it was still waiting on ${what}`, false, { waitingOn: waits, pages: probes, lastPageCall: last, lastLine: before.slice(0, 400) });
    console.log(`   watchdog: "${scope.title}" still running after ${fmtMs(limit)}; it waits on:`);
    for (const w of waits.length ? waits : [what]) console.log(`     ${w}`);
    for (const p of probes) console.log(`     ${p}`);
    if (before) console.log(`     last line before: ${before.slice(0, 300)}`);
    await closePages((page, info) => info.scope === scope || mine.some((op) => op.page === page));
  }

  /** "[wait]" lines: a page call pending WAIT_LOG_MS and more, with what its page is doing (once, then every 5 min). */
  let probing = false;
  const beat = setInterval(async () => {
    if (probing) return;
    const now = Date.now();
    const late = [...pending].filter((op) => now - op.t0 >= WAIT_LOG_MS && now - op.warned >= 5 * 60000).sort((a, b) => a.t0 - b.t0);
    if (!late.length) return;
    probing = true;
    try {
      const probed = new Set();
      for (const op of late) {
        op.warned = now;
        console.log(`   [wait] [${op.tag}] ${op.what} pending for ${fmtMs(now - op.t0)}, called from ${op.from}`);
        if (probed.has(op.page)) continue;
        probed.add(op.page);
        console.log(`   [wait]   [${op.tag}] ${await probePage(op.page)}`);
      }
    } finally {
      probing = false;
    }
  }, 15000);
  beat.unref();
  return run;
}

/** Same launch as the other e2e scripts: the real GPU (ANGLE/D3D11 on Windows) by default; CV_E2E_RENDER=software forces SwiftShader. */
export async function launchBrowser() {
  const software = ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];
  const gpu = process.platform === "win32" ? ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--enable-gpu", "--ignore-gpu-blocklist"];
  const args = process.env.CV_E2E_RENDER === "software" ? software : gpu;
  if (process.env.CV_CHROME_PATH) return chromium.launch({ headless: true, executablePath: process.env.CV_CHROME_PATH, args });
  try {
    return await chromium.launch({ headless: true, args });
  } catch {
    return chromium.launch({ headless: true, channel: "chrome", args });
  }
}

// ───────────────────────────────────────── players (tabs) ─────────────────────────────────────────

/**
 * A new tab in its own browser context: the module-instance importer and the settings seed (coach marks off; `graphics` and
 * the like through `settings`) are installed before any page script runs.
 */
export async function openPlayer(browser, run, { tag, device = DESKTOP, settings = {}, acceptDownloads = false }) {
  const ctx = await browser.newContext({ ...device, acceptDownloads });
  await ctx.addInitScript(() => {
    // window.__imp finds a module among the page's resource timings; the dev server's modules (over 250 since the memorial hall
    // joined main) overflow the browser's default buffer, after which a module loaded late is not listed and __imp would load
    // a SECOND instance of it (its state empty: the bus ride's slot, the local area).
    try {
      performance.setResourceTimingBufferSize(5000);
    } catch {}
    window.__imp = (p) => {
      const u = performance.getEntriesByType("resource").map((r) => r.name).find((n) => n.split("?")[0].endsWith(p));
      return import(/* @vite-ignore */ u ?? p);
    };
  });
  // CV_GLTRACE=1: every getProgramParameter / getProgramInfoLog on a program that is no longer a live GL program is logged with its
  // JS stack ("[gltrace] ..."), to find who asks a released program's status (the "glGetProgramiv: Program object expected" warning).
  if (process.env.CV_GLTRACE)
    await ctx.addInitScript(() => {
      // a ring of the last program calls (who asked / deleted which program, with a short stack), dumped when the browser reports the warning
      const ring = (window.__glring = []);
      const ids = new WeakMap();
      let nextId = 1;
      const idOf = (p) => (p ? (ids.get(p) ?? (ids.set(p, nextId++), ids.get(p))) : 0);
      const stack = () =>
        (new Error().stack || "")
          .split(String.fromCharCode(10))
          .slice(3, 7)
          .map((l) => l.trim().replace(/https?:\/\/[^/]+/, "").replace(/\?[^:)]*/, ""))
          .join(" < ");
      for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
        if (!C) continue;
        for (const fn of ["getProgramParameter", "getProgramInfoLog", "deleteProgram", "linkProgram", "useProgram", "getActiveUniform", "getActiveAttrib", "validateProgram"]) {
          const orig = C.prototype[fn];
          if (!orig) continue;
          C.prototype[fn] = function (p, ...rest) {
            const dead = !!p && !this.isProgram(p);
            const t = Math.round(performance.now());
            const row = { t, fn, pid: idOf(p), dead, arg: rest[0], stack: fn === "getProgramParameter" && !dead && rest[0] !== 0x91b1 ? "" : stack() };
            ring.push(row);
            if (ring.length > 400) ring.splice(0, 200);
            if (dead) console.log("[gltrace] " + fn + " on a dead program " + row.pid + " " + row.stack);
            return orig.call(this, p, ...rest);
          };
        }
      }
    });
  // CV_LOD_OFF=1: the far-avatar stand-ins and the still-avatar skipping (perf/crowd) switched off, to tell them from a regression
  if (process.env.CV_LOD_OFF) await ctx.addInitScript(() => (window.__cvLodOff = true));
  await ctx.addInitScript((extra) => {
    try {
      if (!localStorage.getItem("cv-settings-v1")) localStorage.setItem("cv-settings-v1", JSON.stringify({ coachDone: true, ...extra }));
    } catch {}
  }, settings);
  const page = await ctx.newPage();
  // CV_E2E_CPU=4: the page runs on a CPU throttled to 1/4 (a slow phone), through the DevTools protocol
  if (Number(process.env.CV_E2E_CPU) > 1) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.CV_E2E_CPU) });
  }
  if (SLOW > 1) {
    page.setDefaultTimeout(30000 * SLOW);
    page.setDefaultNavigationTimeout(30000 * SLOW);
  }
  run.watch(page, tag);
  if (process.env.CV_GLTRACE) {
    // the browser's own GL warnings (they are not JS calls) with the JS stack the page was on when the message was reported
    const s = await ctx.newCDPSession(page);
    await s.send("Log.enable");
    s.on("Log.entryAdded", ({ entry }) => {
      if (/Program object expected/.test(entry.text)) {
        page.evaluate(() => (window.__glring ?? []).slice(-14)).then((r) => console.log(`[${tag}] [gltrace] GL warning; last program calls: ${JSON.stringify(r)}`)).catch(() => {});
      }
    });
  }
  const touch = !!device.hasTouch;
  // The model files this tab fetched (name → bytes), in order: the first-load report reads them.
  const assets = [];
  page.on("response", async (r) => {
    const url = r.url();
    if (!/\/(models\/village|draco)\//.test(url)) return;
    let bytes = 0;
    try {
      bytes = (await r.body()).length;
    } catch {}
    assets.push({ url: url.replace(/^https?:\/\/[^/]+/, "").split("?")[0], bytes, status: r.status() });
  });
  return { tag, page, ctx, touch, name: tag, assets };
}

/** `click` on a desktop tab, `tap` on a touch tab. */
export const press = (p, locator) => (p.touch ? locator.tap() : locator.click());

/** Open the entry screen (the builder) and wait until the nickname box and the builder are ready. A reload keeps the query. */
export async function toEntry(p, url = CLIENT_URL + "/") {
  await p.page.goto(url, { waitUntil: "domcontentloaded" });
  await entryReady(p);
}
/** The entry screen is on (after a goto or a reload): the nickname box and the builder are ready. */
export async function entryReady(p) {
  await p.page.locator("input.cv-input").first().waitFor({ state: "visible", timeout: 30000 * SLOW });
  await p.page.waitForFunction(() => !document.querySelector(".cv-builder-hint.is-loading"), null, { timeout: 30000 * SLOW }).catch(() => {});
  await sleep(700);
}

// ───────────────────────────────────────── page-state helpers ─────────────────────────────────────────

export const text = async (loc) => ((await loc.count()) ? ((await loc.first().textContent()) ?? "").trim() : "");
export const pos = (p) => p.page.evaluate(() => window.__cv.getPos());
export const screenOf = (p) => p.page.evaluate(() => window.__cv?.getScreen?.());
export const vis = (p, sel, ms = 8000) => p.page.locator(sel).first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);
export const gone = (p, sel, ms = 8000) => p.page.waitForFunction((s) => !document.querySelector(s), sel, { timeout: ms }).then(() => true, () => false);
export const topOverlay = (p) => p.page.evaluate(async () => (await window.__imp("/src/ui/overlayStack.ts")).topOverlay()?.id ?? null);

/** The interact targets near the player (what E / the action button picks from), nearest first as the client sorts them. */
export const targets = (p) =>
  p.page.evaluate(async () => {
    const m = await window.__imp("/src/game/interactTargets.ts");
    return m.getTargets(window.__cv.getPos()).map((t) => ({ id: t.id, label: t.label, hold: !!t.hold, dist: Math.round(t.dist * 100) / 100, pri: t.priority ?? 0 }));
  });

export const walkTo = (p, x, z) => p.page.evaluate(async ([x, z]) => (await window.__imp("/src/game/clickMove.ts")).setClickTarget(x, z), [x, z]);
const clickTarget = (p) => p.page.evaluate(() => window.__cvClickTarget());
export async function waitIdle(p, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await clickTarget(p)) === null) return true;
    await sleep(150);
  }
  return false;
}
/** Click-move to (x, z), retrying a few times; returns the final position. */
export async function walkAndWait(p, x, z, ms = 30000, tol = 0.8) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await walkTo(p, x, z);
    await sleep(400);
    await waitIdle(p, ms);
    await sleep(400);
    const at = await pos(p);
    if (Math.hypot(at.x - x, at.z - z) < tol) return at;
    await sleep(1000);
  }
  return pos(p);
}
/** Turn the camera (Z / C keys) until it looks from behind the avatar toward (tx, tz). */
export async function turnCameraTo(p, tx, tz) {
  for (let k = 0; k < 14; k++) {
    const o = await p.page.evaluate(() => window.__cv.getOrbit());
    const at = await pos(p);
    const want = Math.atan2(-(tx - at.x), -(tz - at.z));
    let diff = want - o.yaw;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    if (Math.abs(diff) < 0.12) return;
    const key = diff > 0 ? "KeyZ" : "KeyC";
    await p.page.keyboard.down(key);
    await sleep(Math.min(900, 120 + Math.abs(diff) * 380));
    await p.page.keyboard.up(key);
    await sleep(150);
  }
}

/** Button-size / spacing / on-screen rules (the controls plan's: 48×48, 8 px, inside the viewport) over every visible button. */
export function visibleButtons(p, scopeSel) {
  return p.page.evaluate((scope) => {
    const root = scope ? document.querySelector(scope) : document;
    if (!root) return [];
    const out = [];
    for (const el of root.querySelectorAll("button, [role=button], .cv-wheel-btn")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.pointerEvents === "none") continue;
      let op = 1;
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity);
      if (op < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // Not reachable by a finger when something else (a veil, a sheet) is on top of the button's centre.
      const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2)));
      if (!top || !(el.contains(top) || top.contains(el))) continue;
      const br = cs.borderTopLeftRadius;
      const round = br.endsWith("%") ? parseFloat(br) >= 50 : parseFloat(br) >= Math.min(r.width, r.height) / 2 - 0.5;
      out.push({ name: (el.getAttribute("aria-label") || el.textContent.trim().slice(0, 14) || el.className).toString().slice(0, 40), cls: String(el.className).slice(0, 40), x: r.x, y: r.y, w: r.width, h: r.height, round });
    }
    return out;
  }, scopeSel ?? null);
}

// ───────────────────────────────────────── touch (CDP) and layout rules ─────────────────────────────────────────

/** The tab's CDP session (touch events with real timing; Playwright's touchscreen can only tap). */
export async function cdp(p) {
  if (!p.cdpSession) p.cdpSession = await p.ctx.newCDPSession(p.page);
  return p.cdpSession;
}
const touchPoint = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
export async function touchDown(p, x, y) {
  await (await cdp(p)).send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touchPoint(x, y) });
}
export async function touchMoveTo(p, x, y) {
  await (await cdp(p)).send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touchPoint(x, y) });
}
export async function touchUp(p) {
  await (await cdp(p)).send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
/** Press a finger on (x, y), hold it `ms` (calling `during` once half-way), lift it. */
export async function touchHold(p, x, y, ms, during) {
  await touchDown(p, x, y);
  await sleep(ms / 2);
  if (during) await during();
  await sleep(ms / 2);
  await touchUp(p);
}
/** Centre of an element's box. */
export async function centreOf(p, selector) {
  const b = await p.page.locator(selector).first().boundingBox();
  return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b } : null;
}

/** Distance between two boxes (0 = touching or overlapping); a round button counts as its circle. */
function gapOf(a, b) {
  const cx = (e) => e.x + e.w / 2;
  const cy = (e) => e.y + e.h / 2;
  if (a.round && b.round) return Math.max(0, Math.hypot(cx(a) - cx(b), cy(a) - cy(b)) - (a.w + b.w) / 2);
  if (a.round || b.round) {
    const [c, box] = a.round ? [a, b] : [b, a];
    const px = Math.min(box.x + box.w, Math.max(box.x, cx(c)));
    const py = Math.min(box.y + box.h, Math.max(box.y, cy(c)));
    return Math.max(0, Math.hypot(cx(c) - px, cy(c) - py) - c.w / 2);
  }
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

/** The controls plan's touch rules over a list of `visibleButtons`: ≥ 48×48, gaps ≥ 8 px, inside the viewport. */
export function layoutReport(els, viewport) {
  const small = els.filter((e) => e.w < 48 - 1e-3 || e.h < 48 - 1e-3).map((e) => `${e.name} ${r2(e.w)}×${r2(e.h)}`);
  const outside = els.filter((e) => e.x < -0.01 || e.y < -0.01 || e.x + e.w > viewport.width + 0.01 || e.y + e.h > viewport.height + 0.01).map((e) => e.name);
  const tight = [];
  for (let i = 0; i < els.length; i++)
    for (let j = i + 1; j < els.length; j++) {
      const g = gapOf(els[i], els[j]);
      if (g < 8 - 0.01) tight.push(`${els[i].name} | ${els[j].name} gap ${r2(g)}`);
    }
  return { count: els.length, small, outside, tight, ok: small.length === 0 && outside.length === 0 && tight.length === 0 };
}
