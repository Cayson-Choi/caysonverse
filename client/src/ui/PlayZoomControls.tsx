import { useEffect, useRef, useState } from "react";
import { cancelOrbitGoal, viewState } from "../game/viewState";
import { rememberOrbit } from "../game/cameraMemory";
import { smoothToward } from "../game/cameraControls";
import {
  PLAY_ZOOM_STEPS,
  canPlayCloser,
  canPlayFarther,
  playKnobShare,
  playStepCloser,
  playStepDistance,
  playStepFarther,
  playZoomLevel,
} from "../game/playZoom";
import { cubbyFocusAnchor } from "../village/cubbyFocus";
import { useViewStore } from "../stores/viewStore";
import { useUiStore } from "../stores/uiStore";
import type { Orbit } from "../game/types";
import { placeZoomStack } from "./mapZoomPlace";
import { hudRects, usePress } from "./zoomStack";
import "./mapZoom.css";

declare global {
  interface Window {
    /** The play camera's zoom for the e2e tests (e2e/play-zoom.mjs). Step 0 = the closest. */
    __cvPlayZoom?: () => {
      step: number;
      level: number;
      shownLevel: number;
      minStep: number;
      maxStep: number;
      distance: number;
      animating: boolean;
      visible: boolean;
    };
    /** Put the play camera on a zoom step at once (tests). */
    __cvPlayZoomSetStep?: (n: number) => void;
  }
}

/** Where the stack is shown: third person, not on the map, the menu or a memorial cubby's close-up (their cameras are not this zoom). */
function zoomApplies(): boolean {
  return viewState.mode === "tp" && cubbyFocusAnchor() === null;
}

/**
 * The play camera's zoom buttons (owner 2026-11-29: "여기에도 + - 지도 표시가 있으면 좋겠어"): the map's nav-style stack (mapZoom.css)
 * on the left edge of the third-person screen — + brings the camera closer, − takes it farther, one even step of the wheel /
 * pinch band (game/playZoom.ts) a press. The camera glides there (followRig's zoom smoothing, about a third of a second). Between
 * them a small level bar, not a distance: a knob on a track of the 7 steps, at the top by + when the camera is closest and at the
 * bottom by − when it is farthest — "6 m" would not say what the 6 m is, a slider between the two buttons does. At an end the
 * button dims. The wheel and a pinch zoom the same follow distance (orbit.distance) and the knob follows them.
 *
 * Shown in third person only: first person (V, a ride, the bus's default view, the star finder) has no follow distance, the map
 * shows its own stack, the menu covers the screen and a memorial cubby's close-up has its own zoom. Seated (benches, the fishing
 * chair) and the bus's third person keep it: the wheel zooms there too, and a press takes the camera back like a wheel notch.
 */
export function PlayZoomControls({ orbit }: { orbit: Orbit }) {
  const isOv = useViewStore((s) => s.isOv);
  const isFp = useViewStore((s) => s.isFp);
  const menuOpen = useUiStore((s) => s.menuOpen);
  const [focus, setFocus] = useState(false);
  const on = !isOv && !isFp && !menuOpen && !focus;
  const ref = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLSpanElement>(null);
  const shown = useRef(orbit.distance);
  const [lim, setLim] = useState(() => ({ closer: true, farther: true, step: 0 }));
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);

  const goToStep = (step: number) => {
    if (!zoomApplies()) return;
    cancelOrbitGoal(); // like a wheel notch: the player takes the camera back from a glide (R, the fishing chair's view)
    orbit.distance = playStepDistance(step);
    rememberOrbit(orbit); // the zoom the player chose is kept (cameraMemory.ts), as the wheel's
  };
  const closer = usePress(() => {
    const l = playZoomLevel(orbit.distance);
    if (canPlayCloser(l)) goToStep(playStepCloser(l));
  });
  const farther = usePress(() => {
    const l = playZoomLevel(orbit.distance);
    if (canPlayFarther(l)) goToStep(playStepFarther(l));
  });

  // the tests' hooks
  useEffect(() => {
    window.__cvPlayZoom = () => {
      const level = playZoomLevel(orbit.distance);
      const el = ref.current;
      return {
        step: Math.round(level),
        level,
        shownLevel: playZoomLevel(shown.current),
        minStep: 0,
        maxStep: PLAY_ZOOM_STEPS,
        distance: orbit.distance,
        animating: Math.abs(shown.current - orbit.distance) > 0.01,
        visible: !!el && el.style.visibility !== "hidden",
      };
    };
    window.__cvPlayZoomSetStep = (n: number) => {
      if (!zoomApplies()) return;
      cancelOrbitGoal();
      orbit.distance = playStepDistance(n);
      shown.current = orbit.distance;
    };
    return () => {
      delete window.__cvPlayZoom;
      delete window.__cvPlayZoomSetStep;
    };
  }, [orbit]);

  // A frame loop: the knob eases with the camera (the rig's own zoom smoothing, so the two arrive together), the buttons' limits
  // follow every way of zooming (React state only on a change), and the stack steps aside for a cubby's close-up.
  useEffect(() => {
    let id = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      shown.current = smoothToward(shown.current, orbit.distance, dt);
      const f = cubbyFocusAnchor() !== null;
      setFocus((p) => (p === f ? p : f));
      const knob = knobRef.current;
      if (knob) knob.style.top = `${(playKnobShare(playZoomLevel(shown.current)) * 100).toFixed(2)}%`;
      const l = playZoomLevel(orbit.distance);
      const next = { closer: canPlayCloser(l), farther: canPlayFarther(l), step: Math.round(l) };
      setLim((p) => (p.closer === next.closer && p.farther === next.farther && p.step === next.step ? p : next));
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [orbit]);

  // its place: the left edge, clear of the HUD and the joystick (re-measured now and then: the HUD's chips come and go)
  useEffect(() => {
    if (!on) {
      setAt(null);
      return;
    }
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
  }, [on]);

  if (!on) return null;
  const ticks = [];
  for (let i = 0; i <= PLAY_ZOOM_STEPS; i++) ticks.push(<span key={i} className="cv-play-zoom-tick" style={{ top: `${(i / PLAY_ZOOM_STEPS) * 100}%` }} />);
  return (
    <div
      ref={ref}
      className="cv-map-zoom cv-play-zoom"
      role="group"
      aria-label="카메라 가까이·멀리"
      style={at ? { left: at.x, top: at.y } : { visibility: "hidden" }}
    >
      <button type="button" className="cv-map-zoom-btn" data-testid="play-zoom-in" aria-label="카메라 가까이" disabled={!lim.closer} tabIndex={-1} {...closer}>
        <span aria-hidden="true">+</span>
      </button>
      <div
        className="cv-play-zoom-level"
        data-testid="play-zoom-level"
        role="img"
        aria-label={`카메라 거리 ${PLAY_ZOOM_STEPS + 1}단계 중 ${lim.step + 1}단계`}
        data-step={lim.step}
      >
        <span className="cv-play-zoom-track" aria-hidden="true">
          {ticks}
          <span ref={knobRef} className="cv-play-zoom-knob" />
        </span>
      </div>
      <button type="button" className="cv-map-zoom-btn" data-testid="play-zoom-out" aria-label="카메라 멀리" disabled={!lim.farther} tabIndex={-1} {...farther}>
        <span aria-hidden="true">−</span>
      </button>
    </div>
  );
}
