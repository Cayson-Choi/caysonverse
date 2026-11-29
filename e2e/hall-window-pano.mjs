/**
 * e2e/hall-window-pano.mjs — 추모관 창밖 풍경 굽기(도구): 진짜 마을(지금 게임이 그리는 그대로)을 추모관의 창·유리문 자리에서
 * 큐브 카메라로 찍어 창마다 바깥쪽 파노라마(등장방형, 경도 ±75°, 위도 −58°..+52°)를 PNG로 남긴다. 찍는 자리는 방 안 4 m, 2.4 m
 * 높이(창을 볼 때 카메라가 서는 곳)와 같은 마을 자리이고, 벽 면 안쪽(홀 건물 자체, 현관 유리, 현관 뒤에 그려지는 방)은 잘라 낸다. 낮·밤 둘 다.
 * 결과는 scripts/make-hall-views.mjs가 webp로 바꾼다. --topdown: 홀 둘레를 위에서 본 그림(찍는 자리 표시)만.
 *
 *   CV_CLIENT_URL=http://localhost:<CPORT> node e2e/hall-window-pano.mjs --out=<폴더> [--times=day,night] [--size=2048x1440]
 *
 * 창 정의는 client/src/village/hallWindowViews.ts HALL_VIEW_SPECS (서쪽 큰 창: 마을 추모관 서쪽 벽 밖만, 남쪽 유리문: 현관 입구 밖만).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, createRun, launchBrowser, openPlayer, sleep, walkAndWait } from "./lib/common.mjs";
import { joinVillage } from "./lib/village.mjs";

const run = createRun("hall-window-pano");
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.find((a) => a.startsWith(`--${name}=`)) ?? `--${name}=${fallback}`).slice(name.length + 3);
const OUT = opt("out", run.evidence);
mkdirSync(OUT, { recursive: true });
const TIMES = opt("times", "day,night").split(",");
const [W, H] = opt("size", "2048x1440").split("x").map(Number);
const TIME = { day: "2026-11-03T12:30", night: "2026-11-03T21:30" };
/** --topdown: only a plan view of the hall's surroundings (the proof that the windows show what stands there), with the capture spots. */
const TOPDOWN = args.includes("--topdown");

const browser = await launchBrowser();
try {
  for (const time of TIMES) {
    const p = await openPlayer(browser, run, { tag: time, device: DESKTOP, settings: { graphics: "high" } });
    await run.step(`${time}: village`, async () => {
      await joinVillage(p, "풍경", TIME[time]);
      // stand east of the hall and north of its front: both clipping planes cut the avatar out of every view
      await walkAndWait(p, 13.5, -62, 40000, 1.2).catch(() => {});
      await sleep(6000);
    });
    if (TOPDOWN) {
      await run.step(`${time}: plan view`, async () => {
        const url = await p.page.evaluate(async () => {
          const THREE = await window.__imp("/deps/three.js");
          const { specs } = { specs: (await window.__imp("/src/village/hallWindowViews.ts")).HALL_VIEW_SPECS };
          const { gl, scene } = window.__cvThree();
          const box = { x0: -48, x1: 28, z0: -88, z1: -31 };
          const W = 1520;
          const H = Math.round((W * (box.z1 - box.z0)) / (box.x1 - box.x0));
          const cam = new THREE.OrthographicCamera(box.x0, box.x1, -box.z0, -box.z1, 1, 400);
          cam.position.set(0, 200, 0);
          cam.up.set(0, 0, -1);
          cam.lookAt(0, 0, 0);
          cam.updateMatrixWorld(true);
          // the camera looks straight down with north (−z) up: left = west
          cam.left = box.x0;
          cam.right = box.x1;
          cam.top = -box.z0;
          cam.bottom = -box.z1;
          cam.updateProjectionMatrix();
          const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.UnsignedByteType, generateMipmaps: false, samples: 4 });
          const prev = gl.getRenderTarget();
          const prevTm = gl.toneMapping;
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          for (let i = 0; i < 8; i++) {
            gl.setRenderTarget(rt);
            gl.clear();
            gl.render(scene, cam);
            gl.setRenderTarget(prev);
            await wait(500);
          }
          const px = new Uint8Array(W * H * 4);
          gl.readRenderTargetPixels(rt, 0, 0, W, H, px);
          rt.dispose();
          gl.toneMapping = prevTm;
          const cv = document.createElement("canvas");
          cv.width = W;
          cv.height = H;
          const ctx = cv.getContext("2d");
          const img = ctx.createImageData(W, H);
          // linear → sRGB (the target holds the scene's linear light, no tone curve)
          const lut = new Uint8Array(256);
          for (let i = 0; i < 256; i++) {
            const c = Math.min(1, (i / 255) * 1.1);
            lut[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
          }
          for (let y = 0; y < H; y++)
            for (let x = 0; x < W; x++) {
              const a = ((H - 1 - y) * W + x) * 4;
              const b = (y * W + x) * 4;
              img.data[b] = lut[px[a]];
              img.data[b + 1] = lut[px[a + 1]];
              img.data[b + 2] = lut[px[a + 2]];
              img.data[b + 3] = 255;
            }
          ctx.putImageData(img, 0, 0);
          const toPx = (x, z) => [((x - box.x0) / (box.x1 - box.x0)) * W, ((z - box.z0) / (box.z1 - box.z0)) * H];
          ctx.lineWidth = 4;
          ctx.font = "bold 22px sans-serif";
          for (const s of specs) {
            const [ax, ay] = toPx(s.village.x, s.village.z);
            const half = (75 * Math.PI) / 180;
            const base = Math.atan2(s.forward.z, s.forward.x);
            ctx.fillStyle = "rgba(255, 210, 60, 0.22)";
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.arc(ax, ay, 260, base - half, base + half);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = "#ffd23c";
            ctx.stroke();
            ctx.fillStyle = "#d22";
            ctx.beginPath();
            ctx.arc(ax, ay, 10, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "#fff";
            ctx.strokeStyle = "#000";
            ctx.lineWidth = 5;
            const label = s.id === "west" ? "west window view" : "glass door view";
            ctx.strokeText(label, ax + 14, ay - 14);
            ctx.fillText(label, ax + 14, ay - 14);
            ctx.lineWidth = 4;
          }
          ctx.fillStyle = "#fff";
          ctx.strokeStyle = "#000";
          ctx.lineWidth = 5;
          ctx.strokeText("N ↑  (hall: x −10..10, z −68..−52)", 16, 34);
          ctx.fillText("N ↑  (hall: x −10..10, z −68..−52)", 16, 34);
          return cv.toDataURL("image/png");
        });
        const file = join(OUT, `hall_topdown_${time}.png`);
        writeFileSync(file, Buffer.from(url.split(",")[1], "base64"));
        console.log("wrote", file);
      });
      await p.ctx.close();
      continue;
    }
    await run.step(`${time}: capture`, async () => {
      const specs = await p.page.evaluate(async () => (await window.__imp("/src/village/hallWindowViews.ts")).HALL_VIEW_SPECS);
      for (const spec of specs) {
        const out = await p.page.evaluate(
          async ([spec, W, H]) => {
            const THREE = await window.__imp("/deps/three.js");
            const { gl, scene } = window.__cvThree();
            const NEAR = 0.05;
            const FAR = 4000;
            const cube = new THREE.WebGLCubeRenderTarget(2048, { type: THREE.HalfFloatType, generateMipmaps: false });
            const cam = new THREE.CubeCamera(NEAR, FAR, cube);
            cam.position.set(spec.village.x, spec.village.y, spec.village.z);
            cam.updateMatrixWorld(true);
            const n = new THREE.Vector3(spec.forward.x, 0, spec.forward.z).normalize();
            // keep what lies outside the building's wall: n·p − clipAt ≥ 0
            const plane = new THREE.Plane(n.clone(), -spec.clipAt);
            const prevPlanes = gl.clippingPlanes;
            const prevTarget = gl.getRenderTarget();
            // the game's program gate (programGate.ts) holds back a draw whose program is not compiled yet — and the clipping
            // plane makes every program a new variant — so the views are drawn again over a few seconds, until it draws all
            // (after MAX_SKIP_MS it draws anything still held)
            const wait = (ms) => new Promise((r) => setTimeout(r, ms));
            for (let i = 0; i < 10; i++) {
              gl.clippingPlanes = [plane];
              cam.update(gl, scene);
              gl.setRenderTarget(prevTarget);
              gl.clippingPlanes = prevPlanes;
              await wait(500);
            }
            const up = new THREE.Vector3(0, 1, 0);
            const right = new THREE.Vector3().crossVectors(n, up);
            const range = new THREE.Vector4(spec.lon[0], spec.lon[1], spec.lat[0], spec.lat[1]);
            const DIR = `vec3 dirAt(vec2 uv){ float lon = mix(uRange.x, uRange.y, uv.x); float lat = mix(uRange.z, uRange.w, uv.y);
                  return cos(lat) * (cos(lon) * uF + sin(lon) * uR) + sin(lat) * vec3(0.0, 1.0, 0.0); }`;
            const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
            const pass = async (mat, w, h) => {
              const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
              quad.frustumCulled = false;
              const qs = new THREE.Scene();
              qs.add(quad);
              const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, generateMipmaps: false });
              for (let i = 0; i < 8; i++) {
                gl.setRenderTarget(rt);
                gl.render(qs, ortho);
                gl.setRenderTarget(prevTarget);
                await wait(400);
              }
              const px = new Uint8Array(w * h * 4);
              gl.readRenderTargetPixels(rt, 0, 0, w, h, px);
              rt.dispose();
              mat.dispose();
              quad.geometry.dispose();
              const cv = document.createElement("canvas");
              cv.width = w;
              cv.height = h;
              const ctx = cv.getContext("2d");
              const img = ctx.createImageData(w, h);
              for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
              ctx.putImageData(img, 0, 0);
              return cv.toDataURL("image/png");
            };
            const tm = { 1: "LinearToneMapping", 2: "ReinhardToneMapping", 3: "CineonToneMapping", 4: "ACESFilmicToneMapping", 6: "AgXToneMapping", 7: "NeutralToneMapping" }[gl.toneMapping];
            const colour = await pass(
              new THREE.ShaderMaterial({
                uniforms: { tCube: { value: cube.texture }, uF: { value: n }, uR: { value: right }, uRange: { value: range }, uTexel: { value: new THREE.Vector2(1 / W, 1 / H) } },
                vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
                fragmentShader: `
                #include <tonemapping_pars_fragment>
                uniform samplerCube tCube; uniform vec3 uF; uniform vec3 uR; uniform vec4 uRange; uniform vec2 uTexel;
                varying vec2 vUv;
                ${DIR}
                vec3 oetf(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
                void main(){
                  vec3 c = vec3(0.0);
                  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) {
                    vec2 o = (vec2(float(i), float(j)) - 1.0) * uTexel / 3.0;
                    c += textureCube(tCube, dirAt(vUv + o)).rgb;
                  }
                  c /= 9.0;
                  ${tm ? `c = ${tm}(c);` : ""}
                  gl_FragColor = vec4(oetf(c), 1.0);
                }`,
                depthTest: false,
                depthWrite: false,
                toneMapped: false,
              }),
              W,
              H,
            );
            cube.dispose();
            return colour;
          },
          [spec, W, H],
        );
        const file = join(OUT, `hall_${spec.id}_${time}.png`);
        writeFileSync(file, Buffer.from(out.split(",")[1], "base64"));
        console.log("wrote", file);
      }
    });
    await p.ctx.close();
  }
} finally {
  await browser.close();
}
process.exit(run.finish());
