/**
 * e2e/nametag-overlap.mjs — a name tag stays right above its OWN head when two characters stand in the same screen spot (owner
 * 2026-11-30: "특정 각도에서 보면 안내원 이름표가 위로 많이 올라가 있는 경우가 있다"). The player stands in front of the plaza guide
 * (the guide's tag is the one moved) and behind him (the player's own tag is the one moved), straight in line and a little to the
 * side, at several camera pitches and zoom steps, by night and by day, on a portrait phone (390x844) and a PC.
 *
 * For each visible tag (guide + own): where its box is on screen and where its owner's head top is. Checks:
 *   - each tag's bottom edge sits above its own head and no more than one tag height (+ the stacking gap and a little slack) above
 *     where it rests (the old stacking jumped a whole tag height + gap even for a few px of overlap, so a tag floated far above);
 *   - the two tags do not overlap, and a tag that was moved touches the other (a ~2 px gap, a few px of slack), never more;
 *   - a tag stays over its own head horizontally (the head's x is inside the tag's box).
 *
 *   CV_CLIENT_URL=http://localhost:5173 node e2e/nametag-overlap.mjs --out=<folder> [--only=phone|pc] [--shots-only]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, IPHONE_UA, createRun, launchBrowser, openPlayer, sleep, walkAndWait } from "./lib/common.mjs";
import { joinVillage, NOON } from "./lib/village.mjs";
import { setView } from "./lib/noauto.mjs";

const outArg = process.argv.find((a) => a.startsWith("--out="));
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const run = createRun("nametag-overlap");
const OUT = outArg ? outArg.slice("--out=".length) : run.evidence;
mkdirSync(OUT, { recursive: true });
const NIGHT = "2026-11-03T21:30";
const PHONE390 = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: IPHONE_UA };
const GUIDE = { x: 5, z: 12 };
const GUIDE_ID = "guide:plaza_guide";

/** Every visible managed tag: its box on screen (CSS px), its owner's head top, its lift. */
const measure = (p) =>
  p.page.evaluate(async () => {
    const lr = await window.__imp("/src/game/labelRegistry.ts");
    const k = await window.__imp("/src/game/constants.ts");
    const { camera } = window.__cvThree();
    camera.updateMatrixWorld();
    const W = innerWidth;
    const H = innerHeight;
    const e = camera.matrixWorld.elements;
    const up = camera.position.clone().set(e[4], e[5], e[6]).normalize();
    const right = camera.position.clone().set(e[0], e[1], e[2]).normalize();
    const scr = (v) => {
      const q = v.clone().project(camera);
      return { x: (q.x * 0.5 + 0.5) * W, y: (0.5 - q.y * 0.5) * H };
    };
    const out = [];
    for (const [id, s] of lr.nametagProbe) {
      if (!(s.opacity > 0.3)) continue;
      const spr = s.entry.tag.sprite;
      const c = spr.getWorldPosition(camera.position.clone());
      const sc = spr.getWorldScale(camera.position.clone());
      const top = scr(c.clone().addScaledVector(up, sc.y / 2));
      const bot = scr(c.clone().addScaledVector(up, -sc.y / 2));
      const lft = scr(c.clone().addScaledVector(right, -sc.x / 2));
      const rgt = scr(c.clone().addScaledVector(right, sc.x / 2));
      const a = s.entry.anchor.getWorldPosition(camera.position.clone());
      const headTop = s.restY - k.NAMETAG_HEAD_GAP_M - k.NAMETAG_BASE_HEIGHT_M / 2;
      const head = scr(a.clone().setY(a.y + headTop));
      // where the tag's bottom would be at rest (no lift / shift), at its current size
      const restBot = scr(a.clone().setY(a.y + s.restY).addScaledVector(up, -sc.y / 2));
      out.push({
        id,
        top: top.y,
        bottom: bot.y,
        left: lft.x,
        right: rgt.x,
        h: bot.y - top.y,
        headX: head.x,
        headY: head.y,
        restBottom: restBot.y,
        liftM: s.liftM,
        shiftM: s.shiftM ?? 0,
      });
    }
    return out;
  });

const r1 = (n) => Math.round(n * 10) / 10;
const overlapX = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left);
const overlapY = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);

const devices = [
  { name: "phone", device: PHONE390 },
  { name: "pc", device: DESKTOP },
].filter((d) => !onlyArg || onlyArg.endsWith(d.name));

/** Player in front of / behind the guide (toward / away from the camera), `side` m to the camera's right. */
const placements = [
  { name: "front", ahead: 1.3, side: 0 },
  { name: "front-side", ahead: 1.3, side: 0.35 },
  { name: "behind", ahead: -1.3, side: 0 },
  { name: "behind-side", ahead: -1.3, side: -0.35 },
];
const YAW = 0.6; // the camera sits toward (sin yaw, cos yaw) of the player
const views = [
  { pitch: 0.08, step: 6 },
  { pitch: 0.18, step: 4 },
  { pitch: 0.35, step: 2 },
  { pitch: 0.6, step: 5 },
];

const browser = await launchBrowser();
const summary = [];
try {
  for (const d of devices) {
    for (const time of [NIGHT, NOON]) {
      const tod = time === NIGHT ? "night" : "day";
      const A = await openPlayer(browser, run, { tag: `${d.name}-${tod}`, device: d.device });
      await run.step(`${d.name} ${tod}: join`, async () => {
        await joinVillage(A, "tag", time);
        await A.page.waitForFunction(() => !document.querySelector("[data-testid='village-loader']"), null, { timeout: 120000, polling: 200 }).catch(() => {});
        await sleep(2000);
      });
      for (const pl of placements) {
        await run.step(`${d.name} ${tod} ${pl.name}`, async () => {
          const fx = Math.sin(YAW);
          const fz = Math.cos(YAW);
          // toward the camera = (fx, fz); the camera's right = (fz, -fx)
          const x = GUIDE.x + fx * pl.ahead + fz * pl.side;
          const z = GUIDE.z + fz * pl.ahead - fx * pl.side;
          await walkAndWait(A, x, z, 30000, 0.35);
          for (const v of views) {
            await setView(A, YAW, v.pitch);
            await A.page.evaluate((n) => window.__cvPlayZoomSetStep?.(n), v.step);
            await sleep(2200);
            const tags = await measure(A);
            const label = `${d.name} ${tod} ${pl.name} pitch ${v.pitch} step ${v.step}`;
            const guide = tags.find((t) => t.id === GUIDE_ID);
            const self = tags.find((t) => t.id !== GUIDE_ID && !t.id.startsWith("guide:"));
            const rec = { label, tags: tags.map((t) => Object.fromEntries(Object.entries(t).map(([k, n]) => [k, typeof n === "number" ? Math.round(n * 1000) / 1000 : n]))) };
            summary.push(rec);
            if (!run.check(`${label}: guide and own tag visible`, !!guide && !!self, rec.tags)) continue;
            for (const t of [guide, self]) {
              const who = t === guide ? "guide" : "own";
              const raise = t.restBottom - t.bottom; // px above its rest
              run.check(`${label}: ${who} tag above its head`, t.bottom <= t.headY + 4, { bottom: r1(t.bottom), headY: r1(t.headY) });
              run.check(`${label}: ${who} tag raised at most one tag height (${r1(raise)} <= ${r1(t.h + 4)})`, raise <= t.h + 4, { raise: r1(raise), h: r1(t.h) });
              run.check(`${label}: ${who} tag over its own head (x)`, t.headX >= t.left - 1 && t.headX <= t.right + 1, { headX: r1(t.headX), left: r1(t.left), right: r1(t.right) });
            }
            const ox = overlapX(guide, self);
            const oy = overlapY(guide, self);
            run.check(`${label}: the two tags do not overlap`, ox <= 0.5 || oy <= 0.5, { ox: r1(ox), oy: r1(oy) });
            // a moved tag touches the other one: the gap between them is about the stacking gap, never a whole tag
            const moved = [guide, self].filter((t) => t.liftM > 0.002 || Math.abs(t.shiftM) > 0.002);
            if (moved.length) {
              const gap = Math.max(-oy, -ox);
              run.check(`${label}: the moved tag touches the other (gap ${r1(gap)} px <= 6)`, gap <= 6, { gap: r1(gap), ox: r1(ox), oy: r1(oy) });
            }
            if (v === views[0] || (pl.side === 0 && v.step >= 5)) await A.page.screenshot({ path: join(OUT, `${d.name}-${tod}-${pl.name}-p${v.pitch}-s${v.step}.png`) });
          }
        });
      }
      await A.ctx.close();
    }
  }
} finally {
  writeFileSync(join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  await browser.close();
}
process.exit(run.finish());
