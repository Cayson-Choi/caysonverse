/**
 * What the two zoom stacks share (MapZoomControls: the map's, PlayZoomControls: the play camera's): the HUD's controls on screen
 * for the stack to keep clear of (mapZoomPlace.ts places it), and the buttons' press handling.
 */
import { useRef } from "react";
import type { Rect } from "./mapZoomPlace";

/**
 * The HUD's controls on screen, for a zoom stack to keep clear of (the map's own chips and both stacks aside). The joystick's
 * touch circle counts (its box) while it takes touches: a thumb aimed at the stick must never land on + or −. The park's ride card
 * counts whole (its padding and lines too, not only the buttons in it).
 */
export function hudRects(self: HTMLElement | null): Rect[] {
  const out: Rect[] = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  for (const e of document.querySelectorAll<HTMLElement>(
    "button, input, textarea, [role=group], .cv-chat-rows, .cv-hud-zone, .cv-hud-people, .cv-compass, .cv-ride, .cv-stick-zone:not(.is-ov)",
  )) {
    if ((self && self.contains(e)) || e.closest(".cv-map-place, .cv-map-me, .cv-map-zoom")) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || (r.width > vw * 0.6 && r.height > vh * 0.6)) continue;
    const cs = getComputedStyle(e);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.05) continue;
    out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return out;
}

/**
 * A press: on the pointer's release (fast on a phone) or a click from the keyboard, never both. The pointer never reaches the
 * canvas under the stack (no look-drag, no click-to-walk): the stack is its own element above it, and the down is swallowed.
 */
export function usePress(fn: () => void) {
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
