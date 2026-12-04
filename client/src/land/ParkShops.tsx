import { crispTextTexture, sharpenTextMaterial } from "../game/sceneText";
import { addInkLabel, type InkTone } from "../game/inkLabels";
import { useEffect, useMemo, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { dayNight } from "../village/dayNightDriver";
import { CanvasTexture, Color, DoubleSide, MeshStandardMaterial, SRGBColorSpace, type BufferGeometry, type Object3D, type Texture } from "three";
import { PARK_SHOPS, type ParkShop } from "@caysonverse/shared/village/parkArea";
import { GeoBuilder, norm, type V3 } from "./geoBuilder";
import { parkMaterial, pickSet } from "./pbr";
import { addRoll } from "./parkShapes";
import { addShopWindow } from "./parkShopWindows";
import { shopWindows } from "@caysonverse/shared/village/parkShopWindowLayout";
import { TIMBER_BEVEL, TIMBER_CONTRAST, ashlarMaterial, disposeSurfaceMaterial, dressedMaterial, oakMaterial, paintedMaterial, renderMaterial, roofMaterial, useParkSurfaces, worldUv, type ParkSurfaceSets } from "./parkSurfaces";

const X: V3 = [1, 0, 0];
const Y: V3 = [0, 1, 0];

const SHOP_NAMES: Record<string, string> = { bakery: "빵집", toys: "장난감 가게", tea: "찻집", souvenir: "기념품", candy: "사탕 가게", photo: "사진관" };
/** The night glow of each shop's windows (× the clock's lights) and its lamp colour. */
const SHOP_GLOW = [1.5, 1.1, 1.7, 0.9, 1.3, 0.0];
const SHOP_WARM = ["#ffb35e", "#ffc27a", "#ffa94d", "#ffd08a", "#ff9f55", "#ffb35e"];
/** The shutters' paint (linear): the deep green, oxblood, slate blue and sage of the row. */
const SHUTTERS: V3[] = [[0.13, 0.27, 0.19], [0.36, 0.15, 0.12], [0.15, 0.23, 0.34], [0.2, 0.3, 0.18]];

/** The hanging sign's board (m) and its canvas (px). */
const SIGN = { w: 1.5, h: 0.75, d: 0.06 } as const;
const SIGN_PX = { w: 512, h: 256 } as const;

/** The sign's painted board colour (sRGB hex): the shop's wall colour, deepened. */
function signBoardColour(wall: V3): string {
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  return `#${hex(wall[0] * 130)}${hex(wall[1] * 110)}${hex(wall[2] * 150)}`;
}

/** The shop's name in the sign's 512 x 256 px (scale the context for another size), its colours through `tone`. */
function paintShopName(ctx: CanvasRenderingContext2D, name: string, tone: InkTone = (c) => c): void {
  ctx.font = "bold 96px 'Jua', 'Malgun Gothic', 'Noto Sans KR', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // a dark rim round the cream letters: they stay apart from the painted board when the sign is far and small (fix/pine-text)
  ctx.lineJoin = "round";
  ctx.lineWidth = 10;
  ctx.strokeStyle = tone("rgba(30, 20, 30, 0.55)");
  ctx.strokeText(name, 256, 134, 460);
  ctx.fillStyle = tone("#fff6e0");
  ctx.fillText(name, 256, 134, 460);
}

/** A hanging shop sign (canvas): the shop's name (`name` null: none) on a painted board with a gold rim. `scale`: of the 512 x 256 px. */
function shopSignTexture(name: string | null, wall: V3, scale = 1): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = SIGN_PX.w * scale;
  c.height = SIGN_PX.h * scale;
  const ctx = c.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.fillStyle = signBoardColour(wall);
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = "#f2c14e";
  ctx.lineWidth = 12;
  ctx.strokeRect(10, 10, 492, 236);
  if (name !== null) paintShopName(ctx, name);
  // mipmapped, trilinear, the GPU's highest anisotropy (sceneText.ts); its material samples it half a mip sharper
  const t = crispTextTexture(new CanvasTexture(c));
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** The shop's parts, one merged geometry per material. */
interface ShopParts {
  /** The plastered walls and gables. */
  render: GeoBuilder;
  /** The sandstone plinths and chimney stacks. */
  ashlar: GeoBuilder;
  /** Quoins, cap courses, steps, chimney caps and pots. */
  dressed: GeoBuilder;
  /** The half-timbering, door leaves, window boxes, display shelves. */
  oak: GeoBuilder;
  /** Painted joinery: window frames, shutters, reveals. */
  painted: GeoBuilder;
  /** Iron and brass: brackets, lantern frames, door grips. */
  fittings: GeoBuilder;
  roof: GeoBuilder;
  /** The awnings' canvas. */
  cloth: GeoBuilder;
  /** Curtains, window displays, the window boxes' soil. */
  goods: GeoBuilder;
  /** The lanterns' glass (lit at night). */
  lamp: GeoBuilder;
}

/**
 * #13 exteriors (2026-11-27): the half-timbering is real oak, its own mesh, the grain along every member (posts upright, rails and braces
 * along their length). Track 4 (2026-12-04): the library's oak (its grain and relief), UVs in metres.
 */
const OAK_M = 1;
/** The beams' stain (linear) over the oak's honey albedo: the shops' chosen beam colours, deepened to the dark-stained timbers of the row. */
const timberTint = (b: V3): V3 => [Math.min(1, b[0] * 1.25), Math.min(1, b[1] * 1.25), Math.min(1, b[2] * 1.25)];
/** An upright member (half depth `d` along F, half width `w` along the wall, half height `h`) with its grain vertical. */
function post(timber: GeoBuilder, c: V3, F: V3, lat: V3, d: number, w: number, h: number, color: V3): void {
  // box(ax = F, ay = along the wall): its third axis F x lat is vertical, so the faces' u (and the oak's grain) runs up the post
  timber.box(c, F, lat, d, w, h, color, OAK_M);
}

/** The iron sign brackets, lantern frames and door grips: the dark iron and brass of the row. */
const IRON: V3 = [0.05, 0.05, 0.055];
const BRASS: V3 = [0.72, 0.5, 0.21];

/**
 * A wall lantern beside a door: an iron cap and base round a lit glass box, corner posts and a wall bracket (it was a flat yellow box on
 * the plaster). `at(d, y, l)`: d out of the wall, l along it.
 */
function addLantern(p: ShopParts, face: V3, at: (d: number, y: number, l: number) => V3, y: number, l: number): void {
  const lat: V3 = [-face[2], 0, face[0]];
  p.fittings.box(at(0.02, y + 0.02, l), face, Y, 0.02, 0.09, 0.05, IRON);
  p.fittings.box(at(0.1, y + 0.12, l), face, Y, 0.08, 0.012, 0.012, IRON);
  const c = at(0.2, y, l);
  p.lamp.box(c, face, Y, 0.065, 0.12, 0.065, [1, 1, 1]);
  p.fittings.box([c[0], c[1] + 0.13, c[2]], face, Y, 0.085, 0.012, 0.085, IRON);
  p.fittings.cylinder([c[0], c[1] + 0.142, c[2]], [c[0], c[1] + 0.2, c[2]], 0.095, 0.012, 12, IRON, true);
  p.fittings.box([c[0], c[1] - 0.13, c[2]], face, Y, 0.075, 0.012, 0.075, IRON);
  for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
    p.fittings.box([c[0] + face[0] * a * 0.067 + lat[0] * b * 0.067, c[1], c[2] + face[2] * a * 0.067 + lat[2] * b * 0.067], face, Y, 0.007, 0.12, 0.007, IRON);
  }
}

/**
 * A gable's plaster: the wall's own face carried up to the roof's underside (a closed slab, `t` thick, inside the gable line). It used to
 * be six stepped boxes, whose top corners came through the tiles near the ridge (white flecks on the roof) and showed as a saw edge
 * under the verge.
 */
function addGable(render: GeoBuilder, s: ParkShop, e: number, wallH: number, eave: number, apex: number, color: V3): void {
  const half = s.d / 2;
  const zo = s.z + e * s.w / 2;
  const t = 0.2;
  // anticlockwise seen from +z (from the wall top, up the right side to the apex and down)
  const outline: [number, number][] = [[-half, wallH], [half, wallH], [half, eave], [0, apex], [-half, eave]];
  for (const [z, nz] of [[zo, e], [zo - e * t, -e]] as const) {
    const base = render.vertices;
    for (const [x, y] of outline) render.rawVertex([s.x + x, y, z], [0, 0, nz], 0, 0, color);
    // a fan from the first corner, wound to face along nz
    for (let k = 1; k < outline.length - 1; k++) {
      if (nz > 0) render.idx.push(base, base + k, base + k + 1);
      else render.idx.push(base, base + k + 1, base + k);
    }
  }
  // the slab's edges (the sloped tops sit under the roof; the rest are hidden in the wall)
  for (let k = 0; k < outline.length; k++) {
    const [x0, y0] = outline[k]!;
    const [x1, y1] = outline[(k + 1) % outline.length]!;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const l = Math.hypot(dx, dy) || 1;
    // outward in the gable's plane: the outline runs anticlockwise seen from +z
    const en: V3 = [dy / l, -dx / l, 0];
    const base = render.vertices;
    for (const [x, y, z] of [[x0, y0, zo], [x1, y1, zo], [x1, y1, zo - e * t], [x0, y0, zo - e * t]] as const) render.rawVertex([s.x + x, y, z], en, 0, 0, color);
    if (e > 0) render.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else render.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/**
 * The unseen faces of a shop (the back and the two gable ends): the riders and the walkers behind the row see them, so they get the same
 * half-timbering, windows with shutters and flower boxes (and a service door on the back), only plainer than the street front.
 */
function addPlainFace(p: ShopParts, s: ParkShop, F: V3, dist: number, latHalf: number, door: boolean): void {
  const wallH = 4.4;
  const beam = timberTint(s.beam);
  // lateral axis: horizontal, perpendicular to F (boxes are symmetric, so its sign does not matter)
  const L: V3 = [-F[2], 0, F[0]];
  const at = (f: number, y: number, l: number): V3 => [s.x + F[0] * (dist + f) + L[0] * l, y, s.z + F[2] * (dist + f) + L[2] * l];
  // posts, rails, braces
  for (const l of [-latHalf + 0.25, 0, latHalf - 0.25]) post(p.oak, at(0.06, wallH / 2 + 0.5, l), F, L, 0.1, 0.15, wallH / 2 - 0.5, beam);
  for (const y of [1.2, 2.75, wallH - 0.12]) p.oak.box(at(0.07, y, 0), F, Y, 0.11, 0.14, latHalf + 0.05, beam, OAK_M);
  if (door) {
    p.painted.box(at(0.04, 1.3, 0), F, Y, 0.17, 1.3, 0.75, [0.05, 0.035, 0.025], 1);
    addDoorLeaf(p, F, at, 0.20, 2.48);
    for (const e of [-1, 1]) post(p.oak, at(0.15, 1.3, e * 0.72), F, L, 0.12, 0.09, 1.35, beam);
    p.oak.box(at(0.16, 2.7, 0), F, Y, 0.13, 0.11, 0.9, beam, OAK_M);
    p.dressed.box(at(0.4, 0.1, 0), F, Y, 0.4, 0.1, 0.9, [0.78, 0.76, 0.72]);
    addLantern(p, F, at, 2.3, 1.05);
  }
}

/**
 * The striped canvas awning over a shop's door, made like the booths': each stripe sags a little between the wall and the front rail,
 * rounded lobes hang from the rail, an iron rod carries the front and two stays tie it back to the wall above (it was eight stiff 4 cm
 * slabs, and a row of boxes for the valance).
 */
function addShopAwning(p: ShopParts, s: ParkShop, half: number, dz: number): void {
  const colors: [V3, V3] = [[0.78, 0.2, 0.2], [0.94, 0.9, 0.82]];
  const bands = 8;
  const width = 2.4;
  const projection = 1.45;
  const wallY = 3.38;
  const railY = 2.95;
  const drop = wallY - railY;
  const sag = 0.06;
  const b = p.cloth;
  // local frame: l along the wall (from the door's centre), y up, o out of the plaster
  const at = (l: number, y: number, o: number): V3 => [s.x + s.faces * (half + o), y, s.z + dz + l];
  const dir = (l: number, y: number, o: number): V3 => norm([s.faces * o, y, l]);
  // each triangle wound to face its corners' normal (the row's two sides of the street mirror each other)
  const tri = (i: number, j: number, k: number) => {
    const e1 = [0, 1, 2].map((c) => b.pos[3 * j + c]! - b.pos[3 * i + c]!);
    const e2 = [0, 1, 2].map((c) => b.pos[3 * k + c]! - b.pos[3 * i + c]!);
    const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    if (n[0]! * b.nor[3 * i]! + n[1]! * b.nor[3 * i + 1]! + n[2]! * b.nor[3 * i + 2]! >= 0) b.idx.push(i, j, k);
    else b.idx.push(i, k, j);
  };
  for (let band = 0; band < bands; band++) {
    const color = colors[band % 2]!;
    const l0 = -width / 2 + (width * band) / bands;
    const l1 = l0 + width / bands;
    for (let row = 0; row <= 4; row++) {
      const t = row / 4;
      const y = railY + drop * (1 - t) - sag * Math.sin(Math.PI * t);
      const n = dir(0, projection, drop + sag * Math.PI * Math.cos(Math.PI * t));
      const a = b.rawVertex(at(l0, y, t * projection), n, 0, t, color);
      b.rawVertex(at(l1, y, t * projection), n, 1, t, color);
      if (row > 0) {
        tri(a - 2, a, a - 1);
        tri(a - 1, a, a + 1);
      }
    }
    for (let k = 0; k <= 6; k++) {
      const u = k / 6;
      const lobe = Math.sin(Math.PI * u);
      const l = l0 + u * (l1 - l0);
      const n = dir(0, 0, 1);
      const a = b.rawVertex(at(l, railY, projection), n, u, 1, color);
      b.rawVertex(at(l, railY - 0.07 - 0.11 * lobe, projection + 0.014 * lobe), n, u, 0, color);
      if (k > 0) {
        tri(a - 2, a - 1, a);
        tri(a, a - 1, a + 1);
      }
    }
  }
  const rodY = railY - 0.025;
  const rodO = projection - 0.024;
  p.fittings.cylinder(at(-width / 2, rodY, rodO), at(width / 2, rodY, rodO), 0.024, 0.024, 8, IRON, true);
  for (const side of [-1, 1]) {
    const l = side * (width / 2 - 0.045);
    p.fittings.box(at(l, 3.72, 0.012), [s.faces, 0, 0], Y, 0.012, 0.07, 0.035, IRON);
    p.fittings.cylinder(at(l, 3.72, 0.024), at(l, rodY + 0.02, rodO), 0.012, 0.012, 6, IRON);
  }
}

/** A timber door seated between its jambs, its boards upright. The leaf and its grip clear the opening's dark lining. */
function addDoorLeaf(p: ShopParts, face: V3, at: (d: number, y: number, l: number) => V3, bottom: number, top: number): void {
  const lat: V3 = [-face[2], 0, face[0]];
  const grain: V3 = [0.42, 0.25, 0.15];
  const rail: V3 = [0.5, 0.32, 0.19];
  const middle = (bottom + top) / 2;
  // (box(face, lat): the third axis is vertical, so the leaf's and the stiles' grain runs up the door)
  p.oak.box(at(0.238, middle, 0), face, lat, 0.017, 0.605, (top - bottom) / 2, grain, OAK_M);
  for (const side of [-1, 1]) p.oak.box(at(0.261, middle, side * 0.55), face, lat, 0.014, 0.055, (top - bottom) / 2, rail, OAK_M);
  for (const y of [bottom + 0.08, middle, top - 0.08]) p.oak.box(at(0.261, y, 0), face, Y, 0.014, 0.068, 0.50, rail, OAK_M);
  const grip = bottom + 0.98;
  p.fittings.box(at(0.267, grip, 0.44), face, Y, 0.013, 0.079, 0.032, BRASS);
  p.fittings.cylinder(at(0.275, grip + 0.032, 0.44), at(0.332, grip + 0.032, 0.44), 0.023, 0.018, 8, BRASS);
  p.fittings.cylinder(at(0.332, grip + 0.032, 0.44), at(0.332, grip + 0.032, 0.314), 0.018, 0.015, 8, BRASS, true);
}

/**
 * A roof slab's UVs (the box a builder made from vertex `v0`, centred at `mid`, `dir` down the slope, `L` its half length) in metres with
 * u along the eaves and v up the slope: the pantiles' courses lie along the eaves at their true size. The eave's lip (the box's first face)
 * reads the row of tiles just above it, drawn down the lip: the pantiles' rolls in section.
 */
function tileCourses(b: GeoBuilder, v0: number, mid: V3, dir: V3, L: number): void {
  for (let i = v0; i < v0 + 24; i++) {
    const rel: V3 = [b.pos[3 * i]! - mid[0], b.pos[3 * i + 1]! - mid[1], b.pos[3 * i + 2]! - mid[2]];
    const up = -(rel[0] * dir[0] + rel[1] * dir[1] + rel[2] * dir[2]);
    b.uv[2 * i] = b.pos[3 * i + 2]!;
    b.uv[2 * i + 1] = i < v0 + 4 ? -L + 0.06 : up;
  }
}

/** The roof's slope (radians), and the heights (m) of its underside at the gable's outer corner and over the ridge line. */
function roofLine(s: ParkShop, wallH: number): { alpha: number; eave: number; apex: number } {
  const half = s.d / 2;
  const rh = s.roofH;
  const alpha = Math.atan2(rh, half + 0.45);
  const tan = Math.tan(alpha);
  // each slab: centred at (half / 2 + 0.22) from the ridge line, at wallH + rh / 2 + 0.06, 0.22 thick
  const mid = (d: number) => wallH + rh / 2 + 0.06 - (d - (half / 2 + 0.22)) * tan;
  const under = (d: number) => mid(d) - 0.11 / Math.cos(alpha) - 0.03;
  return { alpha, eave: under(half), apex: under(0) };
}

function addShop(p: ShopParts, glass: GeoBuilder, s: ParkShop, shut: V3, index: number): void {
  const F: V3 = [s.faces, 0, 0];
  const wallH = 4.4;
  const half = s.d / 2;
  const c = (f: number, y: number, side: number): V3 => [s.x + s.faces * f, y, s.z + side];
  const beam = timberTint(s.beam);
  const LAT: V3 = [0, 0, 1];
  const line = roofLine(s, wallH);
  // the body and its gables (render), a sandstone plinth under a dressed cap course, dressed quoins at the street corners
  const r0 = p.render.vertices;
  p.render.box(c(0, wallH / 2, 0), F, Y, half, wallH / 2, s.w / 2, s.wall);
  for (const e of [-1, 1]) addGable(p.render, s, e, wallH, line.eave, line.apex, s.wall);
  worldUv(p.render, r0);
  const a0 = p.ashlar.vertices;
  p.ashlar.box(c(0, 0.45, 0), F, Y, half + 0.12, 0.45, s.w / 2 + 0.12, [0.9, 0.88, 0.84]);
  const d0 = p.dressed.vertices;
  p.dressed.box(c(0, 0.95, 0), F, Y, half + 0.18, 0.05, s.w / 2 + 0.18, [0.86, 0.84, 0.8]);
  for (const e of [-1, 1]) for (let k = 0; k < 6; k++) p.dressed.box(c(half + 0.03, 1.3 + k * 0.62, e * (s.w / 2 - 0.2)), F, Y, 0.1, 0.3, 0.24 + (k % 2) * 0.1, [0.94, 0.9, 0.82]);
  // the half-timbering: posts, rails and braces, standing proud of the plaster
  for (let k = -s.w / 2 + 0.7; k <= s.w / 2 - 0.5; k += s.w / 6) post(p.oak, c(half + 0.07, wallH / 2 + 0.5, k), F, LAT, 0.12, 0.16, wallH / 2 - 0.5, beam);
  for (const y of [1.2, 2.75, wallH - 0.12]) p.oak.box(c(half + 0.08, y, 0), F, Y, 0.13, 0.15, s.w / 2 + 0.08, beam, OAK_M);
  // the braces: the grain runs along each (its length on the box's third axis)
  for (let k = -s.w / 2 + 0.7; k < s.w / 2 - 0.9; k += s.w / 3) p.oak.box(c(half + 0.09, 3.5, k + s.w / 6), F, [0, 0.7071, -0.7071], 0.09, 0.12, 0.95, beam, OAK_M);
  // door: a recessed dark opening in a thick frame, a transom, a step and a lantern
  const dz = -s.w / 4;
  p.painted.box(c(half + 0.04, 1.4, dz), F, Y, 0.18, 1.45, 0.85, [0.05, 0.035, 0.025], 1);
  addDoorLeaf(p, F, (d, y, l) => c(half + d, y, dz + l), 0.20, 2.79);
  for (const e of [-1, 1]) post(p.oak, c(half + 0.16, 1.4, dz + e * 0.82), F, LAT, 0.13, 0.1, 1.5, beam);
  p.oak.box(c(half + 0.18, 2.95, dz), F, Y, 0.15, 0.12, 1.0, beam, OAK_M);
  p.dressed.box(c(half + 0.33, 0.10, dz), F, Y, 0.38, 0.10, 0.95, [0.78, 0.76, 0.72]);
  addLantern(p, F, (d, y, l) => c(half + d, y, dz + l), 2.4, 1.1);
  for (const opening of shopWindows(s)) addShopWindow(opening, s.id, p.painted, p.goods, glass, shut, p.oak);
  addShopAwning(p, s, half, dz);
  // the pitched roof: red clay pantiles (their courses along the eaves, UVs in metres) over timber boarding, a fascia under each eave and a
  // barge board up each verge (the roof's own thickness, its edges finished), a half-round ridge; a chimney stack with a cap and a pot.
  // Round 2 (lead review 2026-12-04): the old tiles' map was a near-black blur, the roof one flat dark slab with square edges.
  const rh = s.roofH;
  const ca = Math.cos(line.alpha);
  const sa = Math.sin(line.alpha);
  const L = Math.hypot(half + 0.45, rh) / 2 + 0.2;
  const zHalf = s.w / 2 + 0.55;
  for (const sgn of [1, -1]) {
    const dir: V3 = [s.faces * sgn * ca, -sa, 0];
    const nrm: V3 = [s.faces * sgn * sa, ca, 0];
    const mid: V3 = [s.x + s.faces * sgn * (half / 2 + 0.22), wallH + rh / 2 + 0.06, s.z];
    const at = (n: number, d = 0, z = 0): V3 => [mid[0] + nrm[0] * n + dir[0] * d, mid[1] + nrm[1] * n + dir[1] * d, mid[2] + z];
    const i0 = p.roof.idx.length;
    const v0 = p.roof.vertices;
    p.roof.box(at(0.065), dir, nrm, L, 0.045, zHalf, [1, 1, 1], 1);
    // its underside (the box's fourth face) lies on the boarding: dropped
    p.roof.idx.splice(i0 + 18, 6);
    tileCourses(p.roof, v0, mid, dir, L);
    p.oak.box(at(-0.045), dir, nrm, L, 0.065, zHalf, beam, OAK_M);
    // the fascia: a board square to the rafters under the tiles' lip, the eave's full depth
    p.oak.box(at(-0.1, L - 0.03), dir, nrm, 0.03, 0.1, zHalf + 0.044, beam, OAK_M);
    // the barge boards: up each verge, over the tiles' and the boarding's ends, standing a little proud of the tiles
    for (const ez of [-1, 1]) p.oak.box(at(-0.02, -0.01, ez * (zHalf + 0.022)), dir, nrm, L + 0.02, 0.15, 0.022, beam, OAK_M);
  }
  // the ridge: half-round ridge tiles along the top, over the slabs' meeting and the barge boards' heads
  const ridgeY = wallH + rh / 2 + 0.06 + 0.11 / ca + Math.tan(line.alpha) * (half / 2 + 0.22) - 0.02;
  addRoll(p.roof, [s.x, ridgeY, s.z - zHalf - 0.06], [s.x, ridgeY, s.z + zHalf + 0.06], Y, 0.15, [1, 1, 1]);
  const chim: V3 = [s.x - s.faces * (half * 0.4), wallH + rh + 0.5, s.z + s.w / 3];
  p.ashlar.box(chim, X, Y, 0.5, 1.15, 0.5, [0.96, 0.93, 0.88]);
  worldUv(p.ashlar, a0);
  // each shop its own stones (the block pattern repeats every few metres of uv; the shops stand 18 m apart and alike)
  for (let i = a0; i < p.ashlar.vertices; i++) p.ashlar.uv[2 * i] += index * 3.7;
  p.dressed.box([chim[0], chim[1] + 1.25, chim[2]], X, Y, 0.58, 0.1, 0.58, [0.86, 0.84, 0.8]);
  p.dressed.cylinder([chim[0], chim[1] + 1.35, chim[2]], [chim[0], chim[1] + 1.85, chim[2]], 0.2, 0.17, 12, [0.62, 0.34, 0.24], true);
  // the back (service door, windows) and the two gable ends
  addPlainFace(p, s, [-s.faces, 0, 0], half, s.w / 2, true);
  addPlainFace(p, s, [0, 0, 1], s.w / 2, half, false);
  addPlainFace(p, s, [0, 0, -1], s.w / 2, half, false);
  worldUv(p.dressed, d0);
  // the iron bracket of the hanging signboard, beside the door
  p.fittings.box(c(half + 0.9, 3.75, dz + 1.7), F, Y, 0.9, 0.04, 0.05, IRON);
}

/** The shops' parts built (no materials: unit-testable). */
export function buildShops() {
  const p: ShopParts = { render: new GeoBuilder(), ashlar: new GeoBuilder(), dressed: new GeoBuilder(), oak: new GeoBuilder({ grainLong: true, bevel: TIMBER_BEVEL }), painted: new GeoBuilder({ grainLong: true, bevel: TIMBER_BEVEL }), fittings: new GeoBuilder(), roof: new GeoBuilder(), cloth: new GeoBuilder(), goods: new GeoBuilder(), lamp: new GeoBuilder() };
  const glass = PARK_SHOPS.map(() => new GeoBuilder());
  PARK_SHOPS.forEach((s, i) => addShop(p, glass[i]!, s, SHUTTERS[i % SHUTTERS.length]!, i));
  return {
    render: p.render.build(),
    ashlar: p.ashlar.build(),
    dressed: p.dressed.build(),
    oak: p.oak.build(),
    painted: p.painted.build(),
    fittings: p.fittings.build(),
    roof: p.roof.build(),
    cloth: p.cloth.build(),
    goods: p.goods.build(),
    lamp: p.lamp.build(),
    glass: glass.map((g) => g.build()),
  };
}

/** The materials when the library's sets are not there (a failed download): the park's own maps, as before track 4. */
function fallbackMaterials(all: Texture[]) {
  const plaster = parkMaterial(pickSet(all, "Plaster003"), 0.7 / 3, { useColor: false, vertexColors: true, normalScale: 0.5, color: new Color("#ffffff") });
  const wood = parkMaterial(pickSet(all, "WoodFloor051"), 1 / 2.4, { vertexColors: true, normalScale: 0.6 });
  // (the clay's own terracotta, plain: the park's old tile map was a near-black blur)
  const roof = new MeshStandardMaterial({ vertexColors: true, color: new Color("#b8684c"), roughness: 0.85 });
  return { render: plaster, ashlar: plaster, dressed: plaster, oak: wood, painted: wood, roof };
}

function surfaceMaterials(sets: ParkSurfaceSets) {
  return {
    render: renderMaterial(sets),
    ashlar: ashlarMaterial(sets, 2.25),
    dressed: dressedMaterial(sets),
    oak: oakMaterial(sets, 1, TIMBER_CONTRAST),
    painted: paintedMaterial(sets),
    roof: roofMaterial(sets, "clay"),
  };
}

/** The promenade's six storybook shop fronts: stucco, a sandstone plinth, oak half-timbering, deep reveals, shutters, flower boxes, awnings, signs. */
export function Shops({ all }: { all: Texture[] }) {
  const sets = useParkSurfaces();
  const built = useMemo(() => buildShops(), []);
  // the shop windows light up with the night, each a little different (a warm lamp, a dimmer one, one shop with its light out)
  const glassMats = useMemo(() => SHOP_GLOW.map((k, i) => ({ k, mat: new MeshStandardMaterial({ color: "#c7dee4", transparent: true, opacity: 0.21, depthWrite: false, roughness: 0.14, emissive: new Color(SHOP_WARM[i % SHOP_WARM.length]!), emissiveIntensity: 0 }) })), []);
  const lampMat = useMemo(() => new MeshStandardMaterial({ name: "park_shop_lantern", color: "#fff1cf", emissive: new Color("#ffb85e"), emissiveIntensity: 0.05, roughness: 0.25 }), []);
  useFrame(() => {
    const l = dayNight.applied.lights;
    for (const g of glassMats) g.mat.emissiveIntensity = l * g.k;
    lampMat.emissiveIntensity = 0.05 + 1.6 * l;
  });
  const mats = useMemo(() => (sets ? surfaceMaterials(sets) : fallbackMaterials(all)), [sets, all]);
  const clothMat = useMemo(() => new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: DoubleSide }), []);
  const goodsMat = useMemo(() => new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: DoubleSide }), []);
  const fittingsMat = useMemo(() => new MeshStandardMaterial({ name: "park_shop_fittings", vertexColors: true, roughness: 0.45, metalness: 0.6 }), []);
  const signs = useMemo(
    () =>
      PARK_SHOPS.map((s) => {
        const tex = shopSignTexture(SHOP_NAMES[s.id] ?? s.id, s.wall);
        const face = sharpenTextMaterial(new MeshStandardMaterial({ map: tex, roughness: 0.6 }));
        // the board itself: painted timber in the sign's colour (its faces carry the canvas; the edges were the canvas squeezed thin)
        const board = mats.painted.clone();
        board.vertexColors = false;
        board.color = new Color(signBoardColour(s.wall));
        return { s, tex, face, board };
      }),
    [mats],
  );
  // the board's timber in metre UVs like the shops' other painted joinery (a three box's 0..1 a face stretched the oak's grain across it)
  const boardGeo = useMemo(() => {
    const b = new GeoBuilder({ grainLong: true, bevel: TIMBER_BEVEL });
    b.box([0, 0, 0], [1, 0, 0], [0, 1, 0], SIGN.w / 2, SIGN.h / 2, SIGN.d / 2, [1, 1, 1], 1);
    return b.build();
  }, []);
  // the library materials go with their repeat clones (never the sets' originals: the visit lets go of those, parkSurfaces.ts)
  const fallback = !sets;
  useEffect(
    () => () => {
      for (const m of new Set(Object.values(mats))) disposeSurfaceMaterial(m, fallback);
      for (const { tex, face, board } of signs) {
        tex.dispose();
        face.map?.dispose();
        face.dispose();
        board.dispose();
      }
    },
    [mats, signs, fallback],
  );
  useEffect(
    () => () => {
      for (const g of Object.values(built)) if (!Array.isArray(g)) g.dispose();
      for (const g of built.glass) g.dispose();
      boardGeo.dispose();
      for (const m of [lampMat, clothMat, goodsMat, fittingsMat, ...glassMats.map((g) => g.mat)]) m.dispose();
    },
    [built, boardGeo, lampMat, clothMat, goodsMat, fittingsMat, glassMats],
  );
  return (
    <group>
      <mesh geometry={built.render} material={mats.render} castShadow receiveShadow />
      <mesh geometry={built.ashlar} material={mats.ashlar} castShadow receiveShadow />
      <mesh geometry={built.dressed} material={mats.dressed} castShadow receiveShadow />
      <mesh geometry={built.oak} material={mats.oak} castShadow receiveShadow />
      <mesh geometry={built.painted} material={mats.painted} castShadow receiveShadow />
      <mesh geometry={built.fittings} material={fittingsMat} castShadow receiveShadow />
      <mesh geometry={built.lamp} material={lampMat} />
      {built.glass.map((g, i) => (
        <mesh key={i} geometry={g} material={glassMats[i % glassMats.length]!.mat} />
      ))}
      <mesh geometry={built.roof} material={mats.roof} castShadow receiveShadow />
      <mesh geometry={built.cloth} material={clothMat} castShadow receiveShadow />
      <mesh geometry={built.goods} material={goodsMat} castShadow receiveShadow />
      {signs.map(({ s, face, board }) => (
        <ShopSign key={s.id} shop={s} mat={face} board={board} boardGeo={boardGeo} />
      ))}
    </group>
  );
}

/**
 * One hanging sign: a painted board, the name on both broad faces. The name is drawn crisp on the label overlay where the scene is drawn
 * at fewer pixels than the screen has (inkLabels.ts); the faces then wear the board alone (made on first use, at half the pixels).
 */
function ShopSign({ shop: s, mat, board, boardGeo }: { shop: ParkShop; mat: MeshStandardMaterial; board: MeshStandardMaterial; boardGeo: BufferGeometry }) {
  const [front, setFront] = useState<Object3D | null>(null);
  const [back, setBack] = useState<Object3D | null>(null);
  useEffect(() => {
    if (!front || !back) return;
    const name = SHOP_NAMES[s.id] ?? s.id;
    const ink = mat.map;
    let blank: Texture | null = null;
    // either face may be on the overlay (only one faces the eye at a time)
    const off = new Set<Object3D>();
    const label = (anchor: Object3D) =>
      addInkLabel({
        object: anchor,
        w: SIGN.w,
        h: SIGN.h,
        paint: (g, w, h, tone) => {
          g.save();
          g.scale(w / SIGN_PX.w, h / SIGN_PX.h);
          paintShopName(g, name, tone);
          g.restore();
        },
        // a plain lit board (MeshStandardMaterial under the scene's lights): its light worked out from them, day and night
        lit: "standard",
        // the plain board above the name, inside the rim
        probe: { x: 0, y: SIGN.h / 2 - 0.15, albedo: signBoardColour(s.wall) },
        setInk: (on) => {
          if (on) off.delete(anchor);
          else off.add(anchor);
          if (off.size > 0 && !blank) blank = shopSignTexture(null, s.wall, 0.5);
          mat.map = off.size > 0 && blank ? blank : ink;
        },
      });
    const a = label(front);
    const b = label(back);
    return () => {
      a();
      b();
      blank?.dispose();
    };
  }, [front, back, mat, s]);
  const lift = SIGN.d / 2 + 0.002;
  return (
    <group position={[s.x + s.faces * (s.d / 2 + 0.95), 3.45, s.z - s.w / 4 + 1.7]}>
      <mesh geometry={boardGeo} material={board} castShadow />
      <mesh material={mat} position={[0, 0, lift]}>
        <planeGeometry args={[SIGN.w, SIGN.h]} />
      </mesh>
      <mesh material={mat} position={[0, 0, -lift]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[SIGN.w, SIGN.h]} />
      </mesh>
      <object3D ref={setFront} position={[0, 0, SIGN.d / 2]} name="shop_sign_ink" />
      <object3D ref={setBack} position={[0, 0, -SIGN.d / 2]} rotation={[0, Math.PI, 0]} name="shop_sign_ink" />
    </group>
  );
}
