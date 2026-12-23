"use client";

import { useEffect, useRef } from "react";
import type { CoachBelt } from "@bpt-jersey/domain/staff/team-access";

import { BeltScene, type BeltOptions, type BeltPaint } from "./belt-scene";

const cloths: Record<string, string> = {
  white: "#f1eff6",
  blue: "#1f55c4",
  purple: "#7340b8",
  brown: "#6b4022",
  black: "#1d1b24",
  coral: "#c8102e",
  red: "#c8102e",
};

/** Colour, bar and degree are facts about the coach (DESIGN.md §10), so they come from the belt. */
export function paintFor(belt: CoachBelt | "white"): BeltPaint {
  const [colour = "black", degree = "0"] = belt.split("-");
  return {
    cloth: cloths[colour] ?? cloths.black!,
    bar: colour === "black" ? "#c8102e" : "#15131c",
    stripes: Math.min(6, Number(degree) || 0),
  };
}

/** Mounts a scene on a canvas and feeds it the scroll and the pointer. */
export function useBelt(make: (canvas: HTMLCanvasElement) => BeltOptions) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<BeltScene | null>(null);
  const factory = useRef(make);

  useEffect(() => {
    const element = canvas.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const still = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    const belt = BeltScene.create(element, { ...factory.current(element), still });
    if (!belt) return;
    scene.current = belt;
    const root = element.closest<HTMLElement>("[data-belt-root]") ?? element;

    const onScroll = () => {
      const progress = -root.getBoundingClientRect().top / window.innerHeight;
      if (progress > -1.2 && progress < 1.2) belt.scrollTo(progress);
    };
    let last = { x: 0, y: 0 };
    const onMove = (event: PointerEvent) => {
      const speed = Math.hypot(event.clientX - last.x, event.clientY - last.y);
      last = { x: event.clientX, y: event.clientY };
      const stage = element.getBoundingClientRect();
      if (event.clientY < stage.top || event.clientY > stage.bottom || speed > 400) return;
      belt.touch(event.clientX - stage.left, event.clientY - stage.top, speed);
    };
    if (!still) {
      onScroll();
      window.addEventListener("scroll", onScroll, { passive: true });
      if (window.matchMedia("(pointer: fine)").matches) {
        window.addEventListener("pointermove", onMove, { passive: true });
      }
    }
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onMove);
      belt.dispose();
      scene.current = null;
    };
  }, []);

  return { canvas, scene };
}

/** Opening: a white belt goes round the professor, from behind his shoulders to the front. */
export function HeroBelt() {
  const { canvas } = useBelt((element) => {
    const image = element.parentElement?.querySelector<HTMLImageElement>("[data-subject]") ?? null;
    return {
      subject: image,
      cutout: image,
      paint: paintFor("white"),
      rest: 0.92,
      pull: 0.08,
      width: ({ subject }) => (subject ? subject.w * 0.185 : 80),
      knots: ({ w, subject }) => {
        const s = subject ?? { x: w * 0.5, y: 0, w: 500, h: 660 };
        const x = (value: number) => s.x + s.w * value;
        const y = (value: number) => s.y + s.h * value;
        return [
          [Math.max(w + 420, x(2)), y(0), -260, 0.2, 1, 0.1],
          [Math.max(w + 180, x(1.6)), y(0.08), -260, 0.2, 1, 0.1],
          [x(1.15), y(0.275), -240, 0.15, 1, 0.2],
          [x(0.6), y(0.435), -260, 0.1, 1, 0.25],
          [x(0.14), y(0.59), -200, 0, 1, 0.3],
          [x(-0.07), y(0.7), -20, -0.1, 1, 0.3],
          [x(0.08), y(0.83), 210, -0.1, 1, 0.3],
          [x(0.46), y(0.9), 270, 0, 1, 0.25],
          [x(0.84), y(0.86), 210, 0.1, 1, 0.2],
          [x(1.03), y(0.74), 110, 0.6, 0.8, 0.2],
          [x(1.02), y(0.58), 80, 1, 0.2, 0.3],
          [x(0.96), y(0.47), 60, 1, -0.3, 0.5],
          [x(0.92), y(0.42), 60, 1, -0.3, 0.5],
        ];
      },
    };
  });
  return <canvas aria-hidden="true" className="belt-stage" ref={canvas} />;
}

/** Closing: the white belt again, unrolled across the page, for whoever is reading. */
export function ClosingBelt() {
  const { canvas } = useBelt(() => ({
    paint: paintFor("white"),
    rest: 1,
    width: ({ w }) => Math.min(170, Math.max(84, w * 0.115)),
    knots: ({ w, h }) =>
      w >= 960
        ? [
            [w * 1.3, h * 0.02, -200, 0, 1, 0.2],
            [w * 1.14, h * 0.1, -200, 0, 1, 0.2],
            [w * 0.9, h * 0.27, -170, 0.1, 1, 0.3],
            [w * 0.68, h * 0.3, -150, 0, 1, 0.4],
            [w * 0.54, h * 0.36, -60, -0.2, 1, 0.4],
            [w * 0.6, h * 0.5, 40, -0.2, 1, 0.5],
            [w * 0.8, h * 0.56, 60, 0, 1, 0.4],
            [w * 0.93, h * 0.62, 120, 0.2, 1, 0.4],
            [w * 0.88, h * 0.77, 220, 0.2, 1, 0.3],
            [w * 0.7, h * 0.81, 240, 0, 1, 0.3],
            [w * 0.52, h * 0.78, 200, -0.1, 1, 0.2],
            [w * 0.42, h * 0.81, 160, -0.1, 1, 0.2],
            [w * 0.37, h * 0.83, 150, -0.1, 1, 0.2],
          ]
        : [
            [w * 1.5, h * 0.5, -160, 0, 1, 0.2],
            [w * 1.2, h * 0.56, -160, 0, 1, 0.2],
            [w * 0.7, h * 0.7, -140, 0, 1, 0.3],
            [w * 0.2, h * 0.7, -100, 0, 1, 0.4],
            [w * -0.05, h * 0.78, 0, -0.2, 1, 0.4],
            [w * 0.2, h * 0.88, 130, -0.1, 1, 0.3],
            [w * 0.6, h * 0.9, 160, 0, 1, 0.3],
            [w * 0.86, h * 0.84, 120, 0.2, 1, 0.2],
            [w * 0.95, h * 0.8, 100, 0.2, 1, 0.2],
          ],
  }));
  return <canvas aria-hidden="true" className="belt-stage" ref={canvas} />;
}
