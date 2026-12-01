import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { CanvasTexture, Color, DoubleSide, Group, InstancedMesh, Material, Matrix4, MeshStandardMaterial, SphereGeometry, SRGBColorSpace, Texture } from "three";
import { compileSafely } from "../game/compileSafely";
import { BulbHalos } from "./nightGlow";
import { parkMaterial, pickSet } from "./pbr";
import { rideMs } from "./rideClock";
import { selfRide } from "./coasterRide";
import { RIDE } from "@caysonverse/shared/land/rides";
import { DROP_PLATFORM_R, DROP_SITE, DROP_STATION_Y, dropAt, type DropState } from "@caysonverse/shared/land/dropTower";
import { dropTowerFrom, useRideBuilds } from "./rideBuild";
import { type K } from "./dropTowerBuild";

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
  ctx.font = "bold 128px 'Jua', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("☁️ 구름 낙하탑", 512, 140);
  ctx.font = "46px 'Jua', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
  ctx.fillStyle = "#f2c14e";
  ctx.fillText("CLOUD DROP TOWER", 512, 242);
  ctx.font = "34px 'Jua', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
  ctx.fillStyle = "#d8d4f5";
  ctx.fillText("천천히 올라가서 잠깐 멈춰요 · 어깨 안전바를 꼭 잡아요", 512, 316);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const ST: DropState = { cycle: 0, phase: 0, status: "boarding", stage: "idle", y: DROP_STATION_Y, v: 0, a: 0, rideT: 0, departsInMs: 0 };

/** The 구름 낙하탑: a plaster tower with a sculpted cloud crown, a ring car riding its four faces with the shared clock, a platform to board from, night bulbs. */
export function DropTowerWorld({ all }: { all: Texture[] }) {
  const ready = useRideBuilds().drop;
  const gl = useThree((s) => s.gl);
  const cam = useThree((s) => s.camera);
  const getScene = useThree((s) => s.get);
  const root = useRef<Group>(null);
  const carRef = useRef<Group>(null);
  const harnessRef = useRef<Group>(null);
  const mats = useMemo<Record<K, Material>>(() => {
    const paint = (color: string, extra: Partial<MeshStandardMaterial> = {}): MeshStandardMaterial => Object.assign(new MeshStandardMaterial({ color, roughness: 0.34, metalness: 0.15 }), extra);
    const flat = (color: string, extra: Partial<MeshStandardMaterial> = {}): MeshStandardMaterial => Object.assign(new MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05 }), extra);
    const wood = pickSet(all, "WoodFloor051");
    const conc = pickSet(all, "Concrete034");
    const plas = pickSet(all, "Plaster003");
    return {
      plaster: parkMaterial(plas, 1, { color: new Color(1.95, 1.85, 1.62), normalScale: 0.7 }),
      concrete: parkMaterial(conc, 1, { color: new Color("#e6dfd2"), normalScale: 0.8 }),
      deck: parkMaterial(wood, 1, { color: new Color(1.5, 1.32, 1.12), normalScale: 0.8 }),
      indigo: paint("#3338a8", { emissive: new Color("#1a1e70"), emissiveIntensity: 0.4 }),
      violet: paint("#7d55e8"),
      gold: flat("#f4c752", { roughness: 0.3, metalness: 0.3, emissive: new Color("#8a6410"), emissiveIntensity: 0.8 }),
      cloud: flat("#ffffff", { roughness: 0.92, emissive: new Color("#eef0ff"), emissiveIntensity: 0.8 }),
      glass: flat("#ffe2a8", { roughness: 0.2, emissive: new Color("#ffb85a"), emissiveIntensity: 0.55 }),
      leather: flat("#6a45b8", { roughness: 0.55 }),
      pad: flat("#f6d36b", { roughness: 0.5 }),
      white: flat("#fbf4e6", { roughness: 0.8, emissive: new Color("#7a6e56"), emissiveIntensity: 0.25 }),
      ink: flat("#2c2440", { roughness: 0.8 }),
      steel: flat("#aeb4cc", { roughness: 0.35, metalness: 0.7 }),
      panel: flat("#2a2f8f", { roughness: 0.5, emissive: new Color("#3a3fd0"), emissiveIntensity: 0.6, side: DoubleSide }),
      moon: flat("#ffe9a0", { roughness: 0.3, metalness: 0.1, emissive: new Color("#ffcf55"), emissiveIntensity: 0.95, side: DoubleSide }),
    };
  }, [all]);
  const built = useMemo(() => dropTowerFrom(ready, mats), [ready, mats]);
  const bulbGeo = useMemo(() => new SphereGeometry(0.035, 8, 6), []);
  const bulbMat = useMemo(() => new MeshStandardMaterial({ color: "#fff1c8", emissive: new Color("#ffcf7a"), emissiveIntensity: 1.8, roughness: 0.3 }), []);
  const towerBulbRef = useRef<InstancedMesh>(null);
  const carBulbRef = useRef<InstancedMesh>(null);
  const sign = useMemo(signTexture, []);
  const signMat = useMemo(() => new MeshStandardMaterial({ map: sign, emissive: new Color("#ffffff"), emissiveMap: sign, emissiveIntensity: 0.2, roughness: 0.6 }), [sign]);
  const goldMat = mats.gold;

  useEffect(() => {
    const m = new Matrix4();
    built.towerBulbs.forEach((p, i) => {
      m.makeTranslation(p[0], p[1], p[2]);
      towerBulbRef.current?.setMatrixAt(i, m);
    });
    built.carBulbs.forEach((p, i) => {
      m.makeTranslation(p[0], p[1], p[2]);
      carBulbRef.current?.setMatrixAt(i, m);
    });
    if (towerBulbRef.current) towerBulbRef.current.instanceMatrix.needsUpdate = true;
    if (carBulbRef.current) carBulbRef.current.instanceMatrix.needsUpdate = true;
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
    const st = dropAt(rideMs(), ST);
    if (carRef.current) carRef.current.position.y = st.y;
    // my own view from the seat: no shoulder arms beside the eyes (the photo camera and everyone not riding see them)
    if (harnessRef.current) harnessRef.current.visible = !(selfRide.slot >= 0 && selfRide.ride === RIDE.droptower) || !!(window as unknown as { __cvShot?: unknown }).__cvShot;
  });

  return (
    <group ref={root}>
      <group position={[DROP_SITE.x, 0, DROP_SITE.z]}>
        {built.tower.map((m, i) => (
          <primitive key={i} object={m} />
        ))}
        <instancedMesh ref={towerBulbRef} args={[bulbGeo, bulbMat, built.towerBulbs.length]} frustumCulled={false} dispose={null} />
        <BulbHalos places={built.towerBulbs} size={0.7} strength={0.7} />
        <group ref={carRef} name="ride-droptower-car" position={[0, DROP_STATION_Y, 0]}>
          {built.car.map((m, i) => (
            <primitive key={i} object={m} />
          ))}
          <group ref={harnessRef} name="ride-droptower-harness">
            {built.harness.map((m, i) => (
              <primitive key={i} object={m} />
            ))}
          </group>
          <instancedMesh ref={carBulbRef} args={[bulbGeo, bulbMat, built.carBulbs.length]} frustumCulled={false} dispose={null} />
          <BulbHalos places={built.carBulbs} size={0.4} strength={0.5} />
        </group>
        {/* the name board: LOW (top at 1.5 m, under a seated rider's eye line at the station: until 2026-11-21 it hung at 2.1 m, at eye height 8 m in front of the east seats) */}
        <mesh position={[DROP_PLATFORM_R + 3.6, 0.9, -4.2]} rotation={[0, Math.PI / 2, 0]} material={signMat}>
          <planeGeometry args={[3.2, 1.2]} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[DROP_PLATFORM_R + 3.56, 0.8, -4.2 + s * 1.5]} material={goldMat}>
            <cylinderGeometry args={[0.07, 0.07, 1.6, 10]} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

