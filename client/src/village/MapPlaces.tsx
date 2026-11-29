import { useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Vector3 } from "three";
import { Html } from "@react-three/drei";
import { exitOverview, viewState } from "../game/viewState";
import { OV_VIS_BLEND } from "../game/viewMode";
import { OV_MIN_HEIGHT } from "../game/overview";
import { PINCH_TAP_GUARD_MS, ovGesture, zoomLevel } from "../game/overviewZoom";
import { markerRingPx, markerScreenRadiusPx } from "../game/mapMarker";
import { useViewStore } from "../stores/viewStore";
import type { Pose, SeatState } from "../game/types";
import { MAP_PLACES } from "./villagePlaces";
import { cancelMapWalk, startMapWalk } from "./mapWalk";
import { byLabelPriority, labelShown } from "./mapLabelLod";
import { CHIP_GAP_COARSE, CHIP_GAP_FINE, chipSpot, clashes, mapPlaceKey, mapPlaceZRange, type Box } from "./mapPlaceStack";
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
      // the lift of a finger that was pinching the map is not a tap on the name under it
      if (lastUp - ovGesture.pinchAt < PINCH_TAP_GUARD_MS) return;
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
  for (const e of document.querySelectorAll<HTMLElement>("button, input, textarea, [role=group], .cv-chat-rows, .cv-hud-zone, .cv-hud-people, .cv-compass")) {
    if (e.closest(".cv-map-place, .cv-map-me")) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const cs = getComputedStyle(e);
    if (cs.visibility === "hidden" || Number(cs.opacity) < 0.05) continue;
    out.push(r);
  }
  return out;
}

const pA = new Vector3();
const pB = new Vector3();
/** The places in the order their names take their room (mapLabelLod.ts priority): the index into MAP_PLACES. */
const PRIORITY_ORDER: readonly number[] = byLabelPriority(MAP_PLACES.map((m, i) => ({ id: m.id, i }))).map((x) => x.i);

export function MapPlaces({ pose, seat }: { pose: Pose; seat: SeatState }) {
  const isOv = useViewStore((s) => s.isOv);
  const [picked, setPicked] = useState<string | null>(null);
  const tags = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    if (!isOv) setPicked(null);
  }, [isOv]);
  // a map walk ends with the scene (a reconnect, leaving the village)
  useEffect(() => () => cancelMapWalk(), []);
  const frame = useRef(0);
  useFrame(({ camera }) => {
    // the guide's "지도에서 보기" (viewState.showOnMap): its place's card opens with the map
    if (viewState.ovPick && viewState.mode === "ov") {
      const pick = viewState.ovPick;
      viewState.ovPick = null;
      setPicked(pick);
    }
    const show = viewState.ovBlend > OV_VIS_BLEND;
    // the level of detail (owner 2026-11-29, mapLabelLod.ts): the whole map shows the main places' names only, the houses and the
    // rest come in as the map is zoomed in; the picked place always keeps its name
    const level = zoomLevel(viewState.ovHeight, viewState.ovFit, OV_MIN_HEIGHT);
    let changed = false;
    tags.current.forEach((t, i) => {
      if (!t) return;
      const on = show && (labelShown(MAP_PLACES[i]!.id, level) || t.classList.contains("is-picked"));
      if (on === (t.style.display !== "none")) return;
      changed = true;
      t.style.display = on ? "" : "none";
      // a name coming in waits, unseen, for its room (the pass below: at once)
      t.style.visibility = "hidden";
      t.dataset.hidden = "1";
    });
    // a crowded map (a phone sees the whole village from 200 m up): a name that would sit on one already drawn waits until
    // the map is zoomed in — the main places first (mapLabelLod priority), the picked one always
    if (!show || (frame.current++ % 6 !== 0 && !changed)) return;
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
    const order = PRIORITY_ORDER.map((i) => ({ t: tags.current[i], i }))
      .filter((o): o is { t: HTMLDivElement; i: number } => !!o.t && o.t.style.display !== "none")
      .sort((a, b) => Number(b.t.classList.contains("is-picked")) - Number(a.t.classList.contains("is-picked")));
    const gap = window.matchMedia?.("(pointer: coarse)").matches ? CHIP_GAP_COARSE : CHIP_GAP_FINE;
    // the HUD's controls are taken from the start: a chip never sits under the chat bar or a button (the press would not reach it)
    const hud = hudBoxes();
    const taken: Box[] = [...hud];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // the "내 위치" marker itself (OverviewMarker's red disc and ring) is taken from the start too: a chip never sits on it, or on a
    // phone's small marker (14 px since 2026-11-29) a chip hid it whole (cdf9f150)
    let markerBox: Box | null = null;
    if (meOn) {
      pA.set(pose.x, 0.5, pose.z).project(camera);
      pB.set(pose.x + 10, 0.5, pose.z).project(camera);
      const pxPerM = Math.hypot(((pB.x - pA.x) * vw) / 2, ((pB.y - pA.y) * vh) / 2) / 10;
      const r = markerScreenRadiusPx(markerRingPx(vw, vh), pxPerM) + 2;
      const cx = ((pA.x + 1) / 2) * vw;
      const cy = ((1 - pA.y) / 2) * vh;
      markerBox = { left: cx - r, right: cx + r, top: cy - r, bottom: cy + r };
      taken.push(markerBox);
    }
    for (const { t } of order) {
      const tag = t.firstElementChild as HTMLElement | null;
      if (!tag) continue;
      // the full name, where it is or a small step away; where there is no room, a house's short form (its number) the same way;
      // where even that has none, nothing (zoom in to see it)
      t.classList.remove("is-compact");
      t.style.setProperty("--cv-place-dx", "0px");
      t.style.setProperty("--cv-place-dy", "0px");
      const picked = t.classList.contains("is-picked");
      // in order: the full name near its place, the short form near it, then (under the HUD only) either a whole chip away
      const full = tag.getBoundingClientRect();
      let r = full;
      let spot = picked ? { dx: 0, dy: 0 } : chipSpot(full, taken, vw, vh, gap);
      // the short form is a house's number ("8번"); another place keeps its whole name or waits (never an icon alone)
      const house = t.classList.contains("is-house");
      if (!spot) {
        let short = full;
        if (house) {
          t.classList.add("is-compact");
          short = tag.getBoundingClientRect();
          r = short;
          spot = chipSpot(short, taken, vw, vh, gap);
        }
        // a whole chip away only out from under the HUD (the chat bar): crowded by other chips it never takes a neighbour's place
        if (!spot && hud.some((d) => clashes(full, d, gap))) {
          spot = chipSpot(full, taken, vw, vh, gap, true);
          if (spot) {
            t.classList.remove("is-compact");
            r = full;
          } else if (house) spot = chipSpot(short, taken, vw, vh, gap, true);
        }
      }
      t.style.visibility = spot ? "" : "hidden";
      if (spot) delete t.dataset.hidden;
      else t.dataset.hidden = "1";
      if (!spot) continue;
      if (spot.dx || spot.dy) {
        t.style.setProperty("--cv-place-dx", spot.dx + "px");
        t.style.setProperty("--cv-place-dy", spot.dy + "px");
      }
      // the picked place keeps its card's room too (the card stays readable over the chips around it)
      const box = picked ? t.getBoundingClientRect() : r;
      const moved = { left: box.left + spot.dx, right: box.right + spot.dx, top: box.top + spot.dy, bottom: box.bottom + spot.dy } as DOMRect;
      taken.push(moved);
      drawn.push(moved);
    }
    if (me && meBase) {
      const spot = meSpot(meBase, markerBox ? [...drawn, ...hud, markerBox as DOMRect] : [...drawn, ...hud], vw, vh);
      if (spot) {
        me.style.setProperty("--cv-me-dx", spot.dx + "px");
        me.style.setProperty("--cv-me-dy", spot.dy + "px");
      } else {
        // no clear spot (a crowded map): "내 위치" stays on its marker and is the one on top; the chips it would cover give way
        for (const { t } of order) {
          const tag = t?.firstElementChild as HTMLElement | null;
          if (t && tag && t.style.visibility !== "hidden" && !t.classList.contains("is-picked") && overlaps(tag.getBoundingClientRect(), meBase)) {
            t.style.visibility = "hidden";
            t.dataset.hidden = "1";
          }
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
              data-place-id={m.id}
              data-place-name={m.name}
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
                <span aria-hidden="true">{m.icon}</span>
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
        </group>
      ))}
    </>
  );
}
