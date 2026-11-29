import { useEffect, useRef, useState } from "react";
import { viewState } from "../game/viewState";
import { useViewStore } from "../stores/viewStore";
import { metresPerPixel } from "../game/mapMarker";
import { canZoomIn, canZoomOut, mapScale, maxZoomStep, stepHeight, stepIn, stepOut, zoomLevel } from "../game/overviewZoom";
import { placeZoomStack, type Rect } from "./mapZoomPlace";
import "./mapZoom.css";

/** The map's zoom now, read from viewState (CameraRig keeps the fit and the height). */
function readZoom() {
  const fit = viewState.ovFit;
  const h = viewState.ovHeight;
  const goal = viewState.ovZoomGoal;
  const maxStep = maxZoomStep(fit, viewState.ovMin);
  const level = zoomLevel(h, fit, viewState.ovMin);
  // the buttons count from where a glide is going (two quick presses go two steps)
  const aim = goal !== null ? zoomLevel(goal, fit, viewState.ovMin) : level;
  const mpp = metresPerPixel(h, ((viewState.skyFovBase || 55) * Math.PI) / 180, window.innerHeight);
  const scale = mapScale(mpp);
  return { fit, maxStep, level, aim, mpp, scale, animating: goal !== null };
}

/** Zoom the map to a step: a short glide (CameraRig), or at once (`instant`, the tests' hook). */
function goToStep(step: number, instant = false) {
  const fit = viewState.ovFit;
  if (!(fit > 0) || viewState.mode !== "ov") return;
  const h = stepHeight(step, fit, viewState.ovMin);
  // centred on the player (CameraRig: glides with the height, or at once for the tests' hook)
  if (instant) {
    viewState.ovZoomGoal = null;
    viewState.ovHeight = h;
    viewState.ovFollow = "snap";
  } else {
    viewState.ovZoomGoal = h;
    viewState.ovFollow = "glide";
  }
}

declare global {
  interface Window {
    /** The map's zoom for the e2e tests (e2e/map-zoom.mjs). */
    __cvMapZoom?: () => { step: number; level: number; minStep: number; maxStep: number; metresPerPx: number; scaleText: string; animating: boolean };
    /** Put the map on a zoom step at once (tests). */
    __cvMapSetZoomStep?: (n: number) => void;
  }
}
window.__cvMapZoom = () => {
  const z = readZoom();
  return { step: Math.round(z.level), level: z.level, minStep: 0, maxStep: z.maxStep, metresPerPx: z.mpp, scaleText: z.scale.text, animating: z.animating };
};
window.__cvMapSetZoomStep = (n: number) => goToStep(n, true);

/** The HUD's controls on screen, for the stack to keep clear of (the map's own chips and this stack aside). */
function hudRects(self: HTMLElement | null): Rect[] {
  const out: Rect[] = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  for (const e of document.querySelectorAll<HTMLElement>("button, input, textarea, [role=group], .cv-chat-rows, .cv-hud-zone, .cv-hud-people, .cv-compass")) {
    if ((self && self.contains(e)) || e.closest(".cv-map-place, .cv-map-me, .cv-map-zoom")) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || (r.width > vw * 0.6 && r.height > vh * 0.6)) continue;
    const cs = getComputedStyle(e);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.05) continue;
    out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return out;
}

/** A press: on the pointer's release (fast on a phone) or a click from the keyboard, never both. */
function usePress(fn: () => void) {
  const lastUp = useRef(0);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.stopPropagation();
      lastUp.current = performance.now();
      fn();
    },
    onClick: () => {
      if (performance.now() - lastUp.current > 600) fn();
    },
  };
}

/**
 * The map's zoom buttons (owner 2026-11-29: "왼쪽에 실제 네비처럼 + - 버튼"): on the left edge a + button, the scale ("20 m", the
 * round distance of the little bar under it) and a − button. + / − glide one step (game/overviewZoom.ts); at the closest / the whole
 * map the button is dimmed. The wheel and a pinch zoom the same height, and the stack follows them. Shown only while the map is.
 */
export function MapZoomControls() {
  const isOv = useViewStore((s) => s.isOv);
  const ref = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(() => ({ text: "", px: 0, canIn: true, canOut: false }));
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const zoomIn = usePress(() => {
    const r = readZoom();
    if (canZoomIn(r.aim, r.maxStep)) goToStep(stepIn(r.aim, r.maxStep));
  });
  const zoomOut = usePress(() => {
    const r = readZoom();
    if (canZoomOut(r.aim)) goToStep(stepOut(r.aim));
  });

  // the readout and the buttons' limits follow every way of zooming (a frame loop while the map is open; React state only on a change)
  useEffect(() => {
    if (!isOv) return;
    let id = 0;
    const tick = () => {
      const r = readZoom();
      if (r.fit > 0) {
        const next = { text: r.scale.text, px: Math.round(r.scale.px), canIn: canZoomIn(r.aim, r.maxStep), canOut: canZoomOut(r.aim) };
        setZ((p) => (p.text === next.text && p.px === next.px && p.canIn === next.canIn && p.canOut === next.canOut ? p : next));
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [isOv]);

  // its place: the left edge, clear of the HUD (re-measured now and then: the HUD's chips come and go)
  useEffect(() => {
    if (!isOv) return;
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const next = placeZoomStack(hudRects(el), window.innerWidth, window.innerHeight, r.width, r.height);
      setAt((p) => (p && Math.abs(p.x - next.x) < 1 && Math.abs(p.y - next.y) < 1 ? p : next));
    };
    measure();
    const id = window.setInterval(measure, 400);
    window.addEventListener("resize", measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("resize", measure);
    };
  }, [isOv]);

  // the map itself (the canvas) is what the wheel and a pinch zoom: named for the tests
  useEffect(() => {
    if (!isOv) return;
    const c = document.querySelector<HTMLCanvasElement>(".cv-canvas canvas");
    c?.setAttribute("data-testid", "map-view");
    return () => c?.removeAttribute("data-testid");
  }, [isOv]);

  if (!isOv) return null;
  return (
    <div
      ref={ref}
      className="cv-map-zoom"
      role="group"
      aria-label="지도 확대·축소"
      style={at ? { left: at.x, top: at.y } : { visibility: "hidden" }}
    >
      <button type="button" className="cv-map-zoom-btn" data-testid="map-zoom-in" aria-label="지도 확대" disabled={!z.canIn} tabIndex={-1} {...zoomIn}>
        <span aria-hidden="true">+</span>
      </button>
      <div className="cv-map-zoom-scale" data-testid="map-zoom-scale" aria-live="polite">
        <span className="cv-map-zoom-text">{z.text}</span>
        <span className="cv-map-zoom-bar" style={{ width: z.px }} aria-hidden="true" />
      </div>
      <button type="button" className="cv-map-zoom-btn" data-testid="map-zoom-out" aria-label="지도 축소" disabled={!z.canOut} tabIndex={-1} {...zoomOut}>
        <span aria-hidden="true">−</span>
      </button>
    </div>
  );
}
