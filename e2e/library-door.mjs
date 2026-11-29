/**
 * e2e/library-door.mjs — the library's front doors swing open clear of the wall (owner 2026-11-29: "도서관 문이 열릴 때 벽에 5cm쯤
 * 닿아요"). PC and phone: the lots' own swing check (every leaf edge against the building, 20 steps) finds nothing at the library, each
 * leaf's oak box keeps ≥ 1 cm off the building all the way open (`__cvLotsDoorClearance`), and the door is photographed held at 15% and
 * fully open from the street, from inside at each hinge and from above the left hinge.
 *   CV_CLIENT_URL=http://localhost:5201 node e2e/library-door.mjs [--tag=after] [--out=<folder>]
 */
import { mkdirSync } from "node:fs";
import { DESKTOP, PHONE, createRun, launchBrowser, openPlayer, sleep } from "./lib/common.mjs";
import { joinVillage } from "./lib/village.mjs";

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const tag = arg("tag", "x");
const run = createRun("library-door");
run.evidence = arg("out", run.evidence);
mkdirSync(run.evidence, { recursive: true });
const DOOR = "lot_library_main";
const b = await launchBrowser();
for (const dev of ["pc", "phone"]) {
  const A = await openPlayer(b, run, { tag: dev, device: dev === "pc" ? DESKTOP : PHONE });
  await run.step(`${dev}: join`, async () => joinVillage(A, "Ld", "2026-11-03T12:30"));
  await run.step(`${dev}: library door`, async () => {
    const ready = await A.page.waitForFunction(() => { try { return !!window.__cvLots?.()?.ready && window.__cvLots().doors.length >= 5; } catch { return false; } }, null, { timeout: 120000 }).then(() => true, () => false);
    run.check(`${dev}: the lots are ready`, ready);
    await A.page.evaluate(() => window.__cvLotsForce?.(2));
    await sleep(6000);
    const dc = await A.page.evaluate((id) => { const r = window.__cvLotsDoorCheck(); return { checked: r.checked, hits: r.hits.filter((h) => h.door === id) }; }, DOOR);
    run.check(`${dev}: the library's leaves sweep shut → open without touching the building`, dc.checked >= 10 && dc.hits.length === 0, dc);
    const lc = await A.page.evaluate((id) => window.__cvLotsDoorClearance(id), DOOR);
    run.check(`${dev}: each library leaf keeps ≥ 1 cm off the wall all the way open`, Array.isArray(lc) && lc.length === 2 && lc.every((x) => x.clearance >= 0.01), lc);
    const d = await A.page.evaluate(async () => { const L = await window.__imp("/shared/src/village/villageLots.ts"); const l = L.VILLAGE_LOTS.find((x) => x.id === "lot_library"); return L.lotDoorPoint(l, l.doors[0]); });
    const c = d.centre;
    const n = Math.hypot(d.pad.x - c.x, d.pad.z - c.z);
    const ux = (d.pad.x - c.x) / n, uz = (d.pad.z - c.z) / n, px = -uz, pz = ux;
    const views = [
      ["out", [c.x + ux * 4.5, 1.6, c.z + uz * 4.5], [c.x, 1.5, c.z]],
      ["in-hingeL", [c.x - ux * 2.4 - px * 0.2, 1.5, c.z - uz * 2.4 - pz * 0.2], [c.x - ux * 0.1 - px * 1.1, 1.0, c.z - uz * 0.1 - pz * 1.1]],
      ["in-hingeR", [c.x - ux * 2.4 + px * 0.2, 1.5, c.z - uz * 2.4 + pz * 0.2], [c.x - ux * 0.1 + px * 1.1, 1.0, c.z - uz * 0.1 + pz * 1.1]],
      ["top-hingeL", [c.x - ux * 0.25 - px * 1.1, 3.2, c.z - uz * 0.25 - pz * 1.1 + 0.001], [c.x - ux * 0.25 - px * 1.1, 0, c.z - uz * 0.25 - pz * 1.1]],
    ];
    for (const amount of [0.15, 1]) {
      await A.page.evaluate(([id, a]) => window.__cvLotsDoor?.(id, a), [DOOR, amount]);
      for (const [name, eye, at] of views) {
        await A.page.evaluate(([e, t]) => { window.__cvShot = { x: e[0], y: e[1], z: e[2], tx: t[0], ty: t[1], tz: t[2], fov: 58 }; }, [eye, at]);
        await sleep(2500);
        await run.shot(A, `${tag}-${dev}-open${Math.round(amount * 100)}-${name}.png`);
      }
    }
    await A.page.evaluate((id) => { window.__cvShot = null; window.__cvLotsDoor?.(id, null); }, DOOR);
  });
  await A.ctx.close();
}
const code = run.finish({});
await b.close();
process.exit(code);
