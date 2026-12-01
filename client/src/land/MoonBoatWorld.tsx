import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { CanvasTexture, Color, DoubleSide, ExtrudeGeometry, Group, InstancedMesh, Material, Matrix4, MeshStandardMaterial, SphereGeometry, RepeatWrapping, SRGBColorSpace, Texture, Vector2 } from "three";
import { compileSafely } from "../game/compileSafely";
import { BulbHalos } from "./nightGlow";
import { parkMaterial, pickSet } from "./pbr";
import { rideMs } from "./rideClock";
import { MOON_BOAT_SITE, MOON_PIVOT_Y, moonBoatAt, type MoonBoatState } from "@caysonverse/shared/land/moonBoat";
import { MOON_STEPS } from "@caysonverse/shared/land/moonBoatGeometry";
import { moonBoatFrom, useRideBuilds } from "./rideBuild";
import { starShape, type LeatherPixels, type MatKey } from "./moonBoatBuild";


function signTexture(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 384;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, 384);
  g.addColorStop(0, "#4b4fd8");
  g.addColorStop(1, "#262a86");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1024, 384);
  ctx.strokeStyle = "#f2c14e";
  ctx.lineWidth = 10;
  ctx.strokeRect(12, 12, 1000, 360);
  ctx.lineWidth = 3;
  ctx.strokeRect(28, 28, 968, 328);
  ctx.fillStyle = "#f3efea";
  ctx.font = "bold 150px 'Jua', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("🌙 달배", 512, 150);
  ctx.font = "46px 'Jua', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
  ctx.fillStyle = "#f2c14e";
  ctx.fillText("MOON BOAT", 512, 250);
  ctx.font = "34px 'Jua', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
  ctx.fillStyle = "#d8d4f5";
  ctx.fillText("흔들림이 점점 커져요 · 천천히 앉아요", 512, 318);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function leatherMaterial({ size: N, col, nrm }: LeatherPixels): MeshStandardMaterial {
  const make = (data: Uint8ClampedArray<ArrayBuffer>, srgb: boolean): CanvasTexture => {
    const c = document.createElement("canvas");
    c.width = c.height = N;
    c.getContext("2d")!.putImageData(new ImageData(data, N, N), 0, 0);
    const t = new CanvasTexture(c);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = SRGBColorSpace;
    return t;
  };
  return new MeshStandardMaterial({ map: make(col, true), normalMap: make(nrm, false), normalScale: new Vector2(1, 1), roughness: 0.42, metalness: 0.0, side: DoubleSide, emissive: new Color("#3a1018"), emissiveIntensity: 0.45 });
}

const ST: MoonBoatState = { cycle: 0, phase: 0, status: "boarding", angle: 0, omega: 0, alpha: 0, rideT: 0, departsInMs: 0 };
const nightColor = new Color("#ffcf7a");

/** The 달배: a carved crescent boat swinging on a tall A-frame with the shared clock, a platform to board from, night bulbs and star inlays. */
export function MoonBoatWorld({ all }: { all: Texture[] }) {
  const ready = useRideBuilds().moon;
  const gl = useThree((s) => s.gl);
  const cam = useThree((s) => s.camera);
  const getScene = useThree((s) => s.get);
  const root = useRef<Group>(null);
  const boatRef = useRef<Group>(null);
  const mats = useMemo<Record<MatKey, Material>>(() => {
    const flat = (color: string, extra: Partial<MeshStandardMaterial> = {}): MeshStandardMaterial => Object.assign(new MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 }), extra);
    const wood = pickSet(all, "WoodFloor051");
    const metal = pickSet(all, "PaintedMetal013");
    const conc = pickSet(all, "Concrete034");
    const plas = pickSet(all, "Plaster003");
    return {
      hullOut: parkMaterial(plas, 1, { color: new Color(1.22, 1.16, 1.0), normalScale: 0.5, side: DoubleSide }),
      // lacquered mahogany strakes: the plank map tinted a deep red-brown, the gloss up (roughness scales its map), a little glow so the shade stays wood
      hullWood: parkMaterial(wood, 1, { color: new Color(1.5, 0.78, 0.5), normalScale: 1.0, side: DoubleSide, roughness: 0.62, metalness: 0.02, emissive: new Color("#5a2a14"), emissiveIntensity: 0.5 }),
      // painted tubular steel: the paint's own normal and gloss maps, a deep indigo-blue, a glow floor for the shade
      steel: parkMaterial(metal, [2, 10], { useColor: false, color: new Color("#2d38b0"), normalScale: 0.6, metalness: 0.4, roughness: 0.8, emissive: new Color("#1a2290"), emissiveIntensity: 0.45 }),
      chrome: flat("#e4eaf4", { roughness: 0.25, metalness: 0.7, emissive: new Color("#a7b2cc"), emissiveIntensity: 0.9 }),
      brass: flat("#d8a73f", { roughness: 0.3, metalness: 0.35, emissive: new Color("#5c3f0b"), emissiveIntensity: 0.55, side: DoubleSide }),
      gilt: flat("#ecc055", { roughness: 0.32, metalness: 0.25, emissive: new Color("#a07414"), emissiveIntensity: 1.0, side: DoubleSide }),
      gilt2: flat("#f8dd88", { roughness: 0.28, metalness: 0.25, emissive: new Color("#b8861a"), emissiveIntensity: 1.1, side: DoubleSide }),
      ivory: flat("#fff8ee", { roughness: 0.55, emissive: new Color("#a8957a"), emissiveIntensity: 1.0 }),
      deck: parkMaterial(wood, 1, { color: new Color(1.9, 1.62, 1.3), normalScale: 0.9, side: DoubleSide, emissive: new Color("#6a4524"), emissiveIntensity: 0.55 }), // the emissive floor keeps wood brown, not black, where the sun does not reach (the posts and bench backs in shade)
      metal: parkMaterial(metal, [2, 6], { useColor: false, color: new Color("#4a52dc"), normalScale: 0.5, metalness: 0.45, emissive: new Color("#2a30a0"), emissiveIntensity: 0.5 }),
      concrete: parkMaterial(conc, 1, { color: new Color("#e8e1d3"), normalScale: 0.8 }),
      stone: parkMaterial(conc, 1, { color: new Color("#d9d1c3"), normalScale: 0.9 }),
      gold: flat("#f4c752", { roughness: 0.3, metalness: 0.2, emissive: new Color("#a67a18"), emissiveIntensity: 1.2, side: DoubleSide }),
      goldBright: flat("#ffe08a", { roughness: 0.3, metalness: 0.05, emissive: new Color("#e8b030"), emissiveIntensity: 1.75, side: DoubleSide }),
      indigoPaint: flat("#3a3ea8", { roughness: 0.4, metalness: 0.2, emissive: new Color("#2328a0"), emissiveIntensity: 0.5 }),
      violet: flat("#8b5cf6", { roughness: 0.45 }),
      cushion: flat("#ee9dbb", { roughness: 0.7, emissive: new Color("#40182a"), emissiveIntensity: 0.35 }),
      velvet: leatherMaterial(ready.leather),
      white: flat("#fbf4e6", { roughness: 0.8, emissive: new Color("#8a7c60"), emissiveIntensity: 0.55 }),
      earpink: flat("#f3a5be", { roughness: 0.8 }),
      ink: flat("#2c2440", { roughness: 0.8 }),
    };
  }, [all, ready]);
  const built = useMemo(() => moonBoatFrom(ready, mats), [ready, mats]);
  const boatBulbGeo = useMemo(() => new SphereGeometry(0.025, 8, 6), []);
  const bulbGeo = useMemo(() => new SphereGeometry(0.06, 8, 6), []);
  const bulbMat = useMemo(() => new MeshStandardMaterial({ color: "#fff1c8", emissive: nightColor, emissiveIntensity: 1.8, roughness: 0.3 }), []);
  const boatBulbRef = useRef<InstancedMesh>(null);
  const frameBulbRef = useRef<InstancedMesh>(null);
  const starRef = useRef<InstancedMesh>(null);
  const starGeo = useMemo(() => {
    const g = new ExtrudeGeometry(starShape(0.3), { depth: 0.035, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1 });
    g.translate(0, 0, -0.02);
    g.rotateY(Math.PI / 2);
    return g;
  }, []);
  const starMat = useMemo(() => new MeshStandardMaterial({ color: "#f2c14e", emissive: new Color("#f2c14e"), emissiveIntensity: 0.3, metalness: 0.8, roughness: 0.3 }), []);
  const sign = useMemo(signTexture, []);
  const signMat = useMemo(() => new MeshStandardMaterial({ map: sign, emissive: new Color("#ffffff"), emissiveMap: sign, emissiveIntensity: 0.2, roughness: 0.6 }), [sign]);
  const goldMat = mats.gold;

  useEffect(() => {
    const m = new Matrix4();
    built.boatBulbs.forEach((p, i) => {
      m.makeTranslation(p[0], p[1], p[2]);
      boatBulbRef.current?.setMatrixAt(i, m);
    });
    built.frameBulbs.forEach((p, i) => {
      m.makeTranslation(p[0], p[1], p[2]);
      frameBulbRef.current?.setMatrixAt(i, m);
    });
    if (boatBulbRef.current) boatBulbRef.current.instanceMatrix.needsUpdate = true;
    if (frameBulbRef.current) frameBulbRef.current.instanceMatrix.needsUpdate = true;
    built.stars.forEach((s, i) => {
      m.makeRotationY(s.side > 0 ? 0 : Math.PI);
      m.setPosition(s.p[0], s.p[1], s.p[2]);
      starRef.current?.setMatrixAt(i, m);
    });
    if (starRef.current) starRef.current.instanceMatrix.needsUpdate = true;
  }, [built]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        if (root.current) void compileSafely(gl, root.current, cam, getScene().scene);
      } catch {
        /* an optimisation only */
      }
    }, 0);
    return () => window.clearTimeout(t);
  }, [gl, cam, built]);

  useFrame(() => {
    const st = moonBoatAt(rideMs(), ST);
    // three's rotation about +x by a maps (y, z) -> (y cos a - z sin a, y sin a + z cos a): the boat's swing is its negative
    if (boatRef.current) boatRef.current.rotation.x = -st.angle;
  });

  return (
    <group ref={root}>
      <group position={[MOON_BOAT_SITE.x, 0, MOON_BOAT_SITE.z]}>
        {built.frame.map((m, i) => (
          <primitive key={i} object={m} />
        ))}
        <instancedMesh ref={frameBulbRef} args={[bulbGeo, bulbMat, built.frameBulbs.length]} frustumCulled={false} dispose={null} />
        <BulbHalos places={built.frameBulbs} size={1.5} strength={1.0} />
        <group ref={boatRef} name="ride-moonboat-hull" position={[0, MOON_PIVOT_Y, 0]}>
          {built.boat.map((m, i) => (
            <primitive key={i} object={m} />
          ))}
          <instancedMesh ref={boatBulbRef} args={[boatBulbGeo, bulbMat, built.boatBulbs.length]} frustumCulled={false} dispose={null} />
          <instancedMesh ref={starRef} args={[starGeo, starMat, built.stars.length]} frustumCulled={false} dispose={null} />
          <BulbHalos places={built.boatBulbs} size={0.6} strength={0.55} />
        </group>
        <mesh position={[MOON_STEPS.x1 + 1.5, 2.1, -4.6]} rotation={[0, Math.PI / 2, 0]} material={signMat}>
          <planeGeometry args={[4.2, 1.575]} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[MOON_STEPS.x1 + 1.46, 1.05, -4.6 + s * 1.95]} material={goldMat}>
            <cylinderGeometry args={[0.07, 0.07, 2.1, 10]} />
          </mesh>
        ))}
      </group>
    </group>
  );
}
