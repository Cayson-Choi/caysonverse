/**
 * e2e/hall-window-shots.mjs — 추모관 창밖 풍경 점검 촬영: 라운지 큰 창(서쪽 벽)과 유리문(남쪽 벽)을 홀 안 여러 자리에서,
 * PC 1280×800 / iPhone 13 375×812, 낮·밤으로 찍는다. 파일 이름은 <prefix>-<기기>-<낮밤>-<자리>.png.
 *
 *   node e2e/hall-window-shots.mjs --out=<폴더> [--prefix=after] [--devices=pc,phone] [--times=day,night] [--views=owner,lounge,...]
 *
 * 자리(views): owner (케이슨이 보낸 사진의 각도: 라운지 동쪽에서 창을 정면으로), lounge (창 남쪽 끝을 비스듬히), west (홀 가운데에서 서쪽 창),
 * near (창 바로 앞에서), door (홀 북쪽에서 남쪽 유리문), doornear (문 앞 2 m).
 */
import { mkdirSync } from "node:fs";
import { DESKTOP, PHONE, createRun, launchBrowser, openPlayer, sleep, turnCameraTo, walkAndWait } from "./lib/common.mjs";
import { enterHall, hideHud, joinVillage, showHud } from "./lib/village.mjs";

const run = createRun("hall-window-shots");
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.find((a) => a.startsWith(`--${name}=`)) ?? `--${name}=${fallback}`).slice(name.length + 3);
run.evidence = opt("out", run.evidence);
mkdirSync(run.evidence, { recursive: true });
const PREFIX = opt("prefix", "after");
const DEVICES = opt("devices", "pc,phone").split(",");
const TIMES = opt("times", "day,night").split(",");
const TIME = { day: "2026-11-03T12:30", night: "2026-11-03T21:30" };
const VIEWS = {
  owner: [[298.2, 2.2], [292.5, 2.4]],
  lounge: [[299, -1], [294, 4]],
  west: [[301, -2], [292.5, 1]],
  near: [[295.2, 1.0], [292.5, 3.2]],
  door: [[300.5, -2.5], [300, 6]],
  doornear: [[299.4, 3.4], [300.2, 6]],
};
const WANT = opt("views", Object.keys(VIEWS).join(",")).split(",");

const browser = await launchBrowser();
try {
  for (const dev of DEVICES) {
    for (const time of TIMES) {
      const p = await openPlayer(browser, run, { tag: `${dev}-${time}`, device: dev === "pc" ? DESKTOP : PHONE, settings: { graphics: dev === "pc" ? "high" : "low" } });
      await run.step(`${dev} ${time}: into the hall`, async () => {
        await joinVillage(p, "창밖", TIME[time]);
        await enterHall(p);
        await sleep(2500);
      });
      await run.step(`${dev} ${time}: window views`, async () => {
        for (const name of WANT) {
          const [at, look] = VIEWS[name];
          await walkAndWait(p, at[0], at[1], 20000, 0.6);
          await turnCameraTo(p, look[0], look[1]);
          await sleep(1800);
          await hideHud(p);
          await run.shot(p, `${PREFIX}-${dev}-${time}-${name}.png`);
          await showHud(p);
        }
      });
      await p.ctx.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(run.finish());
