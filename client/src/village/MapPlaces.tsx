import { useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Vector3 } from "three";
import { Html } from "@react-three/drei";
import { exitOverview, viewState } from "../game/viewState";
import { OV_VIS_BLEND } from "../game/viewMode";
import { markerRingPx, markerScreenRadiusPx } from "../game/mapMarker";
import { useViewStore } from "../stores/viewStore";
import type { Pose, SeatState } from "../game/types";
import { MAP_PLACES } from "./villagePlaces";
import { cancelMapWalk, startMapWalk } from "./mapWalk";
import {
  CHIP_GAP_COARSE,
  CHIP_GAP_FINE,
  CHIP_GAP_SMALL,
  LEADER_MAX_COARSE,
  LEADER_MAX_FINE,
  chipSpot,
  clashes,
  leaderSpot,
  mapPlaceKey,
  onItsPlace,
  mapPlaceZRange,
  smallChips,
  type Box,
  type Point,
  type Seg,
} from "./mapPlaceStack";
import "./mapPlaces.css";

/**
 * A press on a map chip: on the pointer's release (a phone's map takes the touches for its pan and pinch, so no click may
 * follow a tap), or a click from the keyboard — never both for one press.
 */
let lastUp = 0;
function press(fn: () => void) {
  return {
    onPointerUp: (e: { stopPropagation(): void }) => {
      e.stopPropagation();
      lastUp = performance.now();
      fn();
    },
    onClick: () => {
      if (performance.now() - lastUp > 600) fn();
    },
  };
}

/**
 * The places on the top-down map (UX 2026-11-16): an icon and a name over each (추모관, 버스정류장, 카페, 케이슨 낚시터, 광장, the
 * houses "N번 집", the waterfall once it is a place). Tapping one opens a small card with "여기로 가기": the map closes and the
 * avatar walks there along the paths (mapWalk.ts). Mounted only while the map is open; drawn once the camera is up (like
 * "내 위치").
 */
const overlaps = (r: DOMRect, d: DOMRect) => r.left < d.right + 4 && r.right > d.left - 4 && r.top < d.bottom + 2 && r.bottom > d.top - 2;

/**
 * Where "내 위치" (its resting rect `base`) may move so it touches none of `drawn`: the nearest of a few steps up and aside, inside the
 * screen — never more than two rows from its marker (fix/flows-1129: the phone's bigger chips pushed it 136 px up, far from the dot).
 */
export function meSpot(base: DOMRect, drawn: readonly DOMRect[], vw: number, vh: number): { dx: number; dy: number } | null {
  if (!drawn.some((d) => overlaps(base, d))) return { dx: 0, dy: 0 };
  const steps: ReadonlyArray<readonly [number, number]> = [[0, -34], [0, -68], [-84, 0], [84, 0], [-84, -34], [84, -34], [0, 40], [-84, -68], [84, -68], [-84, 40], [84, 40]];
  for (const [dx, dy] of steps) {
    const r = { left: base.left + dx, right: base.right + dx, top: base.top + dy, bottom: base.bottom + dy } as DOMRect;
    if (r.left < 4 || r.right > vw - 4 || r.top < 4 || r.bottom > vh - 4) continue;
    if (!drawn.some((d) => overlaps(r, d))) return { dx, dy };
  }
  return null;
}

/** The HUD's controls on screen (the chat bar, the buttons, the chat log): the map's chips keep clear of them. */
function hudBoxes(): DOMRect[] {
  const out: DOMRect[] = [];
  for (const e of document.querySelectorAll<HTMLElement>("button, input, textarea, [role=group], .cv-chat-rows, .cv-hud-zone, .cv-hud-people")) {
    if (e.closest(".cv-map-place, .cv-map-me")) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const cs = getComputedStyle(e);
    if (cs.visibility === "hidden" || Number(cs.opacity) < 0.05) continue;
    out.push(r);
  }
  return out;
}

/** A place's chip (its button; the card, when picked, is the other child). */
const chipOf = (t: HTMLElement) => t.querySelector<HTMLElement>(":scope > .cv-map-place-tag");

/**
 * A chip's leader line back to its place: drawn from the place's point (a dot) to the chip's centre, in its own label UNDER every
 * chip (zIndexRange 0 against the chips' 1..13), so a line that has to pass a chip goes behind it.
 */
function setLeader(t: HTMLElement, lead: HTMLElement | null | undefined, dx: number, dy: number) {
  if (!dx && !dy) return;
  t.classList.add("has-leader");
  if (!lead) return;
  lead.style.display = "";
  lead.style.setProperty("--cv-lead-len", Math.hypot(dx, dy).toFixed(1) + "px");
  lead.style.setProperty("--cv-lead-ang", ((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1) + "deg");
}

const pA = new Vector3();
const pB = new Vector3();

export function MapPlaces({ pose, seat }: { pose: Pose; seat: SeatState }) {
  const isOv = useViewStore((s) => s.isOv);
  const [picked, setPicked] = useState<string | null>(null);
  const tags = useRef<(HTMLDivElement | null)[]>([]);
  const leads = useRef<(HTMLSpanElement | null)[]>([]);
  useEffect(() => {
    if (!isOv) setPicked(null);
  }, [isOv]);
  // a map walk ends with the scene (a reconnect, leaving the village)
  useEffect(() => () => cancelMapWalk(), []);
  const frame = useRef(0);
  const small = useRef(false);
  useFrame(({ camera }) => {
    // the guide's "지도에서 보기" (viewState.showOnMap): its place's card opens with the map
    if (viewState.ovPick && viewState.mode === "ov") {
      const pick = viewState.ovPick;
      viewState.ovPick = null;
      setPicked(pick);
    }
    const show = viewState.ovBlend > OV_VIS_BLEND;
    for (const t of tags.current) if (t) t.style.display = show ? "" : "none";
    if (!show) for (const l of leads.current) if (l) l.style.display = "none";
    // a crowded map (a phone sees the whole village from 200-700 m up): a name that would sit on one already drawn moves aside,
    // out on a leader line if it must (2026-11-29: none is hidden at the farthest zoom) — the main places first (MAP_PLACES order),
    // the picked one always
    if (!show || frame.current++ % 6 !== 0) return;
    const drawn: DOMRect[] = [];
    // "내 위치" (QA 2026-11-20: place chips sat over it on a phone) is placed AFTER the chips, so every place keeps its chip: it
    // steps up / aside to the first spot clear of them (meSpot), and only where there is none does a chip give way to it
    const me = document.querySelector<HTMLElement>(".cv-map-me:not(.cv-lake-map-label)");
    const meOn = !!me && me.style.display !== "none";
    if (me) {
      me.style.setProperty("--cv-me-dx", "0px");
      me.style.setProperty("--cv-me-dy", "0px");
    }
    const meBase = meOn ? me!.getBoundingClientRect() : null;
    const order = tags.current.map((t, i) => ({ t, i })).sort((a, b) => Number(b.t?.classList.contains("is-picked")) - Number(a.t?.classList.contains("is-picked")) || a.i - b.i);
    const coarse = !!window.matchMedia?.("(pointer: coarse)").matches;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // a phone's far-out map (the whole village on a 375 px screen): smaller chips, so every name has a place (owner 2026-11-29)
    const p0 = MAP_PLACES[0]?.label;
    if (p0) {
      pA.set(p0.x, 1, p0.z).project(camera);
      pB.set(p0.x + 10, 1, p0.z).project(camera);
      const pxPerM = Math.hypot(((pB.x - pA.x) * vw) / 2, ((pB.y - pA.y) * vh) / 2) / 10;
      small.current = smallChips(small.current, pxPerM, coarse);
    }
    const gap = small.current ? CHIP_GAP_SMALL : coarse ? CHIP_GAP_COARSE : CHIP_GAP_FINE;
    const reach = coarse ? LEADER_MAX_COARSE : LEADER_MAX_FINE;
    // every chip back to its resting place and size first, then their places' points (a chip on a leader keeps off the others')
    for (const t of tags.current) {
      if (!t) continue;
      t.classList.toggle("is-small", small.current);
      t.classList.remove("is-compact", "has-leader");
      t.style.setProperty("--cv-place-dx", "0px");
      t.style.setProperty("--cv-place-dy", "0px");
    }
    for (const l of leads.current) if (l) l.style.display = "none";
    const anchors: (Point | null)[] = tags.current.map((t) => {
      const r = t ? chipOf(t)?.getBoundingClientRect() : undefined;
      return r ? { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 } : null;
    });
    const others = (i: number) => anchors.filter((a, j): a is Point => !!a && j !== i);
    // the HUD's controls are taken from the start: a chip never sits under the chat bar or a button (the press would not reach it)
    const hud = hudBoxes();
    const taken: Box[] = [...hud];
    // the "내 위치" marker itself (OverviewMarker's red disc and ring) is taken from the start too: a chip never sits on it, or on a
    // phone's small marker (14 px since 2026-11-29) the chip hid it whole (the 버스정류장 chip on its leader line, over the plaza)
    if (meOn) {
      pA.set(pose.x, 0.5, pose.z).project(camera);
      pB.set(pose.x + 10, 0.5, pose.z).project(camera);
      const pxPerM = Math.hypot(((pB.x - pA.x) * vw) / 2, ((pB.y - pA.y) * vh) / 2) / 10;
      const r = markerScreenRadiusPx(markerRingPx(vw, vh), pxPerM) + 2;
      const cx = ((pA.x + 1) / 2) * vw;
      const cy = ((1 - pA.y) / 2) * vh;
      taken.push({ left: cx - r, right: cx + r, top: cy - r, bottom: cy + r });
    }
    // a phone's far-out map: "내 위치" keeps its marker (the crowd around it is the chips' to sort out, on their leader lines)
    const meFirst = small.current && !!meBase;
    if (meFirst) taken.push({ left: meBase!.left, right: meBase!.right, top: meBase!.top, bottom: meBase!.bottom });
    const placed: { t: HTMLElement; i: number; rest: Box; box: Box }[] = [];
    const lines: Seg[] = [];
    const commit = (t: HTMLElement, i: number, spot: { dx: number; dy: number }, r: Box, lead: boolean, picked: boolean) => {
      t.style.visibility = "";
      if (spot.dx || spot.dy) {
        t.style.setProperty("--cv-place-dx", spot.dx + "px");
        t.style.setProperty("--cv-place-dy", spot.dy + "px");
      }
      if (lead) {
        setLeader(t, leads.current[i], spot.dx, spot.dy);
        const a = anchors[i];
        if (a) lines.push({ a, b: { x: a.x + spot.dx, y: a.y + spot.dy } });
      }
      // the picked place keeps its card's room too (the card stays readable over the chips around it)
      const box = picked ? t.getBoundingClientRect() : r;
      const moved = { left: box.left + spot.dx, right: box.right + spot.dx, top: box.top + spot.dy, bottom: box.bottom + spot.dy } as DOMRect;
      taken.push(moved);
      drawn.push(moved);
      if (!picked) placed.push({ t, i, rest: r, box: moved });
    };
    // the ones with no room near their place: placed after all the others, on a leader line (they know every chip by then)
    const crowded: { t: HTMLElement; i: number; full: Box; short: Box }[] = [];
    for (const { t, i } of order) {
      const tag = t ? chipOf(t) : null;
      if (!t || !tag) continue;
      // the full name, where it is or a small step away; where there is no room, the short form (a house's number, a place's name
      // without its icon) the same way; then (under the HUD only) a whole chip away; then (a crowded map, below) either one a
      // little further out on a leader line back to its place; where even that has none, nothing (zoom in to see it)
      const picked = t.classList.contains("is-picked");
      const full = tag.getBoundingClientRect();
      // a phone's far-out map: every chip is placed the tidy way (below), where it is if that is clear, else out on a leader line
      if (small.current && !picked) {
        t.classList.add("is-compact");
        const short = tag.getBoundingClientRect();
        t.classList.remove("is-compact");
        crowded.push({ t, i, full, short });
        continue;
      }
      let r: Box = full;
      let spot = picked ? { dx: 0, dy: 0 } : chipSpot(full, taken, vw, vh, gap);
      if (!spot) {
        t.classList.add("is-compact");
        const short = tag.getBoundingClientRect();
        r = short;
        spot = chipSpot(short, taken, vw, vh, gap);
        // a whole chip away only out from under the HUD (the chat bar): crowded by other chips it never takes a neighbour's place
        if (!spot && hud.some((d) => clashes(full, d, gap))) {
          spot = chipSpot(full, taken, vw, vh, gap, true);
          if (spot) {
            t.classList.remove("is-compact");
            r = full;
          } else spot = chipSpot(short, taken, vw, vh, gap, true);
        }
        if (!spot) {
          t.classList.remove("is-compact");
          crowded.push({ t, i, full, short });
          continue;
        }
      }
      commit(t, i, spot, r, false, picked);
    }
    // owner 2026-11-29 ("폰 지도를 끝까지 줄이면 이름 몇 개가 숨겨져요"): the full name on a leader line, else the short form on one
    for (const { t, i, full, short } of crowded) {
      let spot = leaderSpot(full, taken, vw, vh, gap, reach, others(i), lines, small.current);
      let r = full;
      if (!spot) {
        spot = leaderSpot(short, taken, vw, vh, gap, reach, others(i), lines, small.current);
        r = short;
        if (spot) t.classList.add("is-compact");
      }
      if (!spot) t.style.visibility = "hidden";
      else commit(t, i, spot, r, !onItsPlace(r, spot.dx, spot.dy), false);
    }
    if (me && meBase && !meFirst) {
      const spot = meSpot(meBase, drawn, vw, vh);
      if (spot) {
        me.style.setProperty("--cv-me-dx", spot.dx + "px");
        me.style.setProperty("--cv-me-dy", spot.dy + "px");
      } else {
        // no clear spot (a crowded map): "내 위치" stays on its marker and is the one on top; a chip it would cover moves out on a
        // leader line (2026-11-29), and gives way only where there is no room for one
        const meBox: Box = { left: meBase.left, right: meBase.right, top: meBase.top, bottom: meBase.bottom };
        for (const c of placed) {
          if (!overlaps(c.box as DOMRect, meBase)) continue;
          const k = taken.indexOf(c.box);
          if (k >= 0) taken.splice(k, 1);
          const s = leaderSpot(c.rest, [...taken, meBox], vw, vh, gap, reach, others(c.i), lines);
          if (!s) {
            c.t.style.visibility = "hidden";
            continue;
          }
          c.t.style.setProperty("--cv-place-dx", s.dx + "px");
          c.t.style.setProperty("--cv-place-dy", s.dy + "px");
          c.t.classList.remove("has-leader");
          const l = leads.current[c.i];
          if (l) l.style.display = "none";
          if (!onItsPlace(c.rest, s.dx, s.dy)) setLeader(c.t, l, s.dx, s.dy);
          c.box = { left: c.rest.left + s.dx, right: c.rest.right + s.dx, top: c.rest.top + s.dy, bottom: c.rest.bottom + s.dy };
          taken.push(c.box);
        }
      }
    }
  });
  if (!isOv) return null;
  return (
    <>
      {MAP_PLACES.map((m, i) => (
        <group key={m.id} position={[m.label.x, 1, m.label.z]}>
          <Html key={mapPlaceKey(picked === m.id)} center zIndexRange={mapPlaceZRange(picked === m.id)} style={{ pointerEvents: "none" }}>
            <div
              ref={(el) => {
                tags.current[i] = el;
              }}
              className={"cv-map-place" + (m.id.startsWith("house_") ? " is-house" : "") + (picked === m.id ? " is-picked" : "")}
              data-map-place={m.id}
              style={{ display: "none" }}
            >
              <button
                type="button"
                className="cv-map-place-tag"
                aria-label={m.name}
                onPointerDown={(e) => e.stopPropagation()}
                {...press(() => setPicked((p) => (p === m.id ? null : m.id)))}
                aria-expanded={picked === m.id}
              >
                <span className="cv-map-place-icon" aria-hidden="true">{m.icon}</span>
                <span className="cv-map-place-name">{m.name}</span>
                {/* the short form on a crowded map: a house keeps its number (fix/flows-1129: an icon-only house chip) */}
                {m.id.startsWith("house_") && <span className="cv-map-place-short">{m.name.replace(/\s*집$/, "")}</span>}
              </button>
              {picked === m.id && (
                <div className="cv-map-place-card" onPointerDown={(e) => e.stopPropagation()}>
                  <span className="cv-map-place-title">
                    {m.icon} {m.name}
                  </span>
                  <button
                    type="button"
                    className="cv-map-place-go"
                    data-map-go={m.id}
                    {...press(() => {
                      setPicked(null);
                      if (startMapWalk(m.id, pose, seat)) exitOverview();
                    })}
                  >
                    여기로 가기
                  </button>
                </div>
              )}
            </div>
          </Html>
          <Html center zIndexRange={[0, 0]} style={{ pointerEvents: "none" }}>
            <span
              ref={(el) => {
                leads.current[i] = el;
              }}
              className={"cv-map-lead" + (m.id.startsWith("house_") ? " is-house" : "")}
              aria-hidden="true"
              style={{ display: "none" }}
            />
          </Html>
        </group>
      ))}
    </>
  );
}
