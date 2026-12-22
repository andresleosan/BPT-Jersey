"use client";

import { useEffect, useState } from "react";

import { minutes, nextClass, weekdays, type NextClass } from "./schedule";

/** "in 2 h 5 min" when it is close, the day when it is not. */
function when(next: NextClass): string {
  if (next.wait < 60) return `in ${next.wait} min`;
  if (next.wait < 6 * 60) return `in ${Math.floor(next.wait / 60)} h ${next.wait % 60} min`;
  if (next.today) return minutes(next.entry.start) >= 17 * 60 ? "tonight" : "today";
  return next.tomorrow ? "tomorrow" : (weekdays[next.day] ?? "");
}

/** The hero ticket. The static page shows the week; the script turns it into the next class. */
export function NextClassTicket() {
  const [next, setNext] = useState<NextClass | null>(null);

  useEffect(() => {
    const paint = () => setNext(nextClass());
    paint();
    const timer = window.setInterval(paint, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <a className="next" href="#timetable">
      <span className="next-time">{next ? next.entry.start : "06:00"}</span>
      <span className="next-what">
        <b>{next ? `Next class, ${when(next)}` : "First class of the day"}</b>
        <span>
          {next
            ? `${next.entry.discipline}, ${next.entry.level.toLowerCase()}, at ${next.entry.site}`
            : "Monday and Wednesday, at Town"}
        </span>
      </span>
    </a>
  );
}
