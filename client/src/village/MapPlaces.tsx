import { useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Vector3, type PerspectiveCamera } from "three";
import { Html } from "@react-three/drei";
import { exitOverview, viewState } from "../game/viewState";
import { OV_VIS_BLEND } from "../game/viewMode";
import { PINCH_TAP_GUARD_MS, ovGesture, zoomLevel } from "../game/overviewZoom";
import { markerRingPx, markerScreenRadiusPx, metresPerPixel } from "../game/mapMarker";
import { useViewStore } from "../stores/viewStore";
import type { Pose, SeatState } from "../game/types";
import { MAP_PLACES } from "./villagePlaces";
import { cancelMapWalk, startMapWalk } from "./mapWalk";
import { byLabelPriority, labelShown } from "./mapLabelLod";
import { CHIP_GAP_COARSE, CHIP_GAP_FINE, clashes, mapPlaceKey, mapPlaceZRange, meTagAmong, revealScales, type Box } from "./mapPlaceStack";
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
 * The places on the top-down map (UX 2026-11-16): a name on each (no emoji: owner 2026-11-30) (추모관, 버스정류장, 카페, 케이슨 낚시터, 광장, the
 * houses "N번 집", the waterfall once it is a place). Tapping one opens a small card with "여기로 가기": the map closes and the
 * avatar walks there along the paths (mapWalk.ts). Mounted only while the map is open; drawn once the camera is up (like
 * "내 위치").
 */


/** The HUD's controls on screen (the chat bar, the buttons, the chat log): the "내 위치" tag keeps clear of them. */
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

/** Height (m) of the names' anchors over the ground. */
const LABEL_Y = 1;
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
  /** The zoom (px per metre) each place's name has room from: worked out from the chips' real sizes, again when those change. */
  const scales = useRef<{ key: string; min: number[] } | null>(null);
  const chipScales = (): number[] | null => {
    // a chip not shown yet has no size: lay all of them out (unseen) once
    const key = window.matchMedia?.("(pointer: coarse)").matches ? "coarse" : "fine";
    if (scales.current?.key === key) return scales.current.min;
    const els = tags.current;
    if (els.length < MAP_PLACES.length || els.some((t) => !t)) return null;
    const was = els.map((t) => [t!.style.display, t!.style.visibility] as const);
    for (const t of els) {
      t!.style.visibility = "hidden";
      t!.style.display = "";
    }
    const size = els.map((t) => {
      const b = t!.firstElementChild as HTMLElement;
      return { w: b.offsetWidth, h: b.offsetHeight };
    });
    els.forEach((t, i) => {
      t!.style.display = was[i]![0];
      t!.style.visibility = was[i]![1];
    });
    if (size.some((b) => b.w < 1)) return null;
    const ordered = PRIORITY_ORDER.map((i) => ({ x: MAP_PLACES[i]!.label.x, z: MAP_PLACES[i]!.label.z, ...size[i]! }));
    const byOrder = revealScales(ordered, key === "coarse" ? CHIP_GAP_COARSE : CHIP_GAP_FINE);
    const min: number[] = new Array(MAP_PLACES.length).fill(0);
    PRIORITY_ORDER.forEach((i, k) => (min[i] = byOrder[k]!));
    // the web font may still be loading: sizes are kept only once it is in
    if (!document.fonts || document.fonts.status === "loaded") scales.current = { key, min };
    return min;
  };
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
    const level = zoomLevel(viewState.ovHeight, viewState.ovFit, viewState.ovMin);
    // a crowded map: a name stays on its building always (owner 2026-11-30: never moved aside). Where two would overlap, the less
    // important one waits until the map is zoomed in enough for both. That depends on the zoom alone, never on the pan, the HUD or
    // the player, so no name jumps or comes and goes while the map is moved.
    const cam = camera as PerspectiveCamera;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const perPx = metresPerPixel(viewState.ovHeight - LABEL_Y, (cam.fov * Math.PI) / 180, vh);
    const pxPerM = perPx > 0 ? 1 / perPx : 0;
    const minPxPerM = chipScales();
    tags.current.forEach((t, i) => {
      if (!t) return;
      const picked = t.classList.contains("is-picked");
      const on = show && (labelShown(MAP_PLACES[i]!.id, level) || picked);
      const room = !!minPxPerM && (picked || pxPerM >= minPxPerM[i]!);
      const display = on ? "" : "none";
      const visibility = room ? "" : "hidden";
      if (t.style.display !== display) t.style.display = display;
      if (t.style.visibility !== visibility) t.style.visibility = visibility;
      if (on && room) delete t.dataset.hidden;
      else t.dataset.hidden = "1";
    });
    if (!show || frame.current++ % 6 !== 0) return;
    // "내 위치": its tag touches its marker, on a side clear of the names where there is one; the names never give way to it. A name
    // over the marker gets the marker's dot drawn on top of it (OverviewMarker .cv-map-me-dot), so where one is always shows.
    const me = document.querySelector<HTMLElement>(".cv-map-me:not(.cv-lake-map-label)");
    if (!me || me.style.display === "none") return;
    const chips: Box[] = [];
    for (const t of tags.current) {
      if (!t || t.style.display === "none" || t.style.visibility === "hidden") continue;
      const r = t.firstElementChild?.getBoundingClientRect();
      if (r) chips.push(r);
    }
    const hud = hudBoxes();
    pA.set(pose.x, 0.5, pose.z).project(camera);
    pB.set(pose.x + 10, 0.5, pose.z).project(camera);
    const mePxPerM = Math.hypot(((pB.x - pA.x) * vw) / 2, ((pB.y - pA.y) * vh) / 2) / 10;
    const r = markerScreenRadiusPx(markerRingPx(vw, vh), mePxPerM);
    const cx = ((pA.x + 1) / 2) * vw;
    const cy = ((1 - pA.y) / 2) * vh;
    const w = me.offsetWidth;
    const h = me.offsetHeight;
    const at = meTagAmong(cx, cy, r, w, h, hud, chips, vw, vh);
    // the tag rests 50 px above the marker's centre (hud.css .cv-map-me)
    me.style.setProperty("--cv-me-dx", (at.x - cx).toFixed(1) + "px");
    me.style.setProperty("--cv-me-dy", (at.y - cy + 50).toFixed(1) + "px");
    const disc = { left: cx - r, right: cx + r, top: cy - r, bottom: cy + r };
    const dot = document.querySelector<HTMLElement>(".cv-map-me-dot");
    if (dot) dot.dataset.over = chips.some((c) => clashes(disc, c, { x: 0, y: 0 })) ? "1" : "0";
    // the picked place's card hangs under its chip, above it where the screen ends
    for (const t of tags.current) {
      const card = t?.querySelector<HTMLElement>(".cv-map-place-card");
      const chip = t?.firstElementChild?.getBoundingClientRect();
      if (card && chip) card.classList.toggle("is-above", chip.bottom + 8 + card.offsetHeight > vh - 4);
    }
  });
  if (!isOv) return null;
  return (
    <>
      {MAP_PLACES.map((m, i) => (
        <group key={m.id} position={[m.label.x, LABEL_Y, m.label.z]}>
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
                <span className="cv-map-place-name">{m.name}</span>
              </button>
              {picked === m.id && (
                <div className="cv-map-place-card" onPointerDown={(e) => e.stopPropagation()}>
                  <span className="cv-map-place-title">{m.name}</span>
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
