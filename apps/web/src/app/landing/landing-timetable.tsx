"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import {
  classDays,
  forKids,
  landingClasses,
  minutes,
  nextClass,
  weekdays,
  type LandingClass,
  type NextClass,
} from "./schedule";

const filters = [
  { key: "all", label: "All" },
  { key: "adults", label: "Adults" },
  { key: "kids", label: "Kids" },
  { key: "Town", label: "Town" },
  { key: "West", label: "West" },
] as const;
type Filter = (typeof filters)[number]["key"];

const bands = [
  { key: "early", label: "Morning", from: 0, to: 12 * 60 },
  { key: "midday", label: "Midday", from: 12 * 60, to: 15 * 60 },
  { key: "late", label: "Afternoon and evening", from: 15 * 60, to: 24 * 60 },
] as const;

const matches = (entry: LandingClass, filter: Filter) =>
  filter === "all" ||
  (filter === "kids"
    ? forKids(entry)
    : filter === "adults"
      ? !forKids(entry)
      : entry.site === filter);

const inBand = (day: number, band: (typeof bands)[number]) =>
  landingClasses
    .filter((entry) => entry.days.includes(day))
    .filter((entry) => minutes(entry.start) >= band.from && minutes(entry.start) < band.to)
    .sort((a, b) => minutes(a.start) - minutes(b.start) || a.site.localeCompare(b.site));

/** The whole published week on one board. Filters dim what does not match, so nothing jumps. */
export function LandingTimetable() {
  const [filter, setFilter] = useState<Filter>("all");
  const [next, setNext] = useState<NextClass | null>(null);
  const board = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const upcoming = nextClass();
    setNext(upcoming);
    // On phones the days sit side by side: open on the day of the next class.
    const day = board.current?.querySelector<HTMLElement>(`[data-day="${upcoming?.day}"]`);
    if (day && board.current) board.current.scrollLeft = day.offsetLeft - board.current.offsetLeft;
  }, []);

  const total = landingClasses
    .filter((entry) => matches(entry, filter))
    .reduce((sum, entry) => sum + entry.days.length, 0);

  return (
    <>
      <div className="week-tools">
        <div aria-label="Show" className="switch" role="group">
          {filters.map((option) => (
            <button
              aria-pressed={filter === option.key}
              key={option.key}
              onClick={() => setFilter(option.key)}
              type="button"
            >
              {option.label}
            </button>
          ))}
        </div>
        <p aria-live="polite" className="week-count">
          {total} sessions a week
        </p>
      </div>
      <div className="board">
        <div aria-hidden="true" className="bands">
          <span />
          {bands.map((band) => (
            <span key={band.key}>{band.label}</span>
          ))}
        </div>
        <ol className="days" ref={board} tabIndex={-1}>
          {classDays.map((day, column) => (
            <li
              className="day"
              data-day={day}
              data-r="deal"
              key={day}
              style={{ "--i": column } as CSSProperties}
            >
              <h3>{weekdays[day]}</h3>
              {bands.map((band) => {
                const rows = inBand(day, band);
                return (
                  <div className="band" data-empty={rows.length ? undefined : true} key={band.key}>
                    <span className="band-name">{band.label}</span>
                    {rows.length ? (
                      rows.map((entry) => {
                        const on = matches(entry, filter);
                        const isNext = next?.entry === entry && next.day === day;
                        return (
                          <p
                            aria-hidden={on ? undefined : true}
                            className="slot"
                            data-kind={entry.discipline}
                            data-next={isNext || undefined}
                            data-off={on ? undefined : true}
                            key={`${entry.site}-${entry.start}`}
                          >
                            <b>{entry.start}</b>
                            <span className="slot-site">
                              {isNext ? `Next, at ${entry.site}` : entry.site}
                            </span>
                            <span className="slot-what">
                              <strong>{entry.discipline}</strong> {entry.level}
                            </span>
                          </p>
                        );
                      })
                    ) : (
                      <p className="slot-none">
                        <span className="sr">No class</span>
                      </p>
                    )}
                  </div>
                );
              })}
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
