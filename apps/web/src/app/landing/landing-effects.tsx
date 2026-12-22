"use client";

import { useEffect } from "react";

/**
 * Page-wide behaviour with no markup of its own: the header changes ground once the opening has
 * gone, its links follow the reading, the phone menu closes on a link, Escape or a click outside,
 * marked blocks arrive once, and the phone dock shows while no other free-class button does.
 */
export function LandingEffects() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".lp");
    if (!root || typeof IntersectionObserver === "undefined") return;
    const menu = root.querySelector<HTMLDetailsElement>(".menu");
    const dock = root.querySelector<HTMLElement>(".dock");
    root.classList.add("js");

    const onMenuClick = (event: Event) => {
      if (menu && (event.target as Element).closest("a")) menu.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && menu?.open) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    };
    const onClick = (event: MouseEvent) => {
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    menu?.addEventListener("click", onMenuClick);
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);

    const observers: IntersectionObserver[] = [];
    const watch = (
      targets: Iterable<Element>,
      callback: (entry: IntersectionObserverEntry, observer: IntersectionObserver) => void,
      rootMargin: string,
    ) => {
      const observer = new IntersectionObserver(
        (entries) => entries.forEach((entry) => callback(entry, observer)),
        { rootMargin },
      );
      observers.push(observer);
      for (const target of targets) observer.observe(target);
    };

    watch(
      root.querySelectorAll("[data-r]"),
      (entry, observer) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("seen");
        observer.unobserve(entry.target);
      },
      "0px 0px -12% 0px",
    );
    // Everything under the opening tiles the rest of the page, so a jump of any length still
    // brings one of these blocks under the header.
    const under = new Set<Element>();
    watch(
      root.querySelectorAll("main > section, .sheet, footer"),
      (entry) => {
        under[entry.isIntersecting ? "add" : "delete"](entry.target);
        root.classList.toggle("past-hero", under.size > 0);
      },
      "0px 0px -94% 0px",
    );
    watch(
      root.querySelectorAll("main section[id]"),
      (entry) => {
        const link = root.querySelector(`.bar nav a[href="#${entry.target.id}"]`);
        if (entry.isIntersecting) link?.setAttribute("aria-current", "true");
        else link?.removeAttribute("aria-current");
      },
      "-45% 0px -54% 0px",
    );
    const covered = new Map<Element, boolean>();
    watch(
      root.querySelectorAll("#hero-cta, #contact, #coaches"),
      (entry) => {
        covered.set(entry.target, entry.isIntersecting);
        dock?.classList.toggle("on", ![...covered.values()].some(Boolean));
      },
      "0px",
    );

    return () => {
      menu?.removeEventListener("click", onMenuClick);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
      observers.forEach((observer) => observer.disconnect());
    };
  }, []);

  return null;
}
