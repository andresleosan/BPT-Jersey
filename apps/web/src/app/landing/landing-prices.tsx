"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { PRIVATE_LESSON_OPTIONS } from "@bpt-jersey/domain/private-lessons";

import { pounds, rowsFor, type Row } from "./plans";

/** Every list is in the static page; once the script runs, the tabs choose which one shows. */
const panels: readonly { key: string; label: string; rows: readonly Row[] }[] = [
  { key: "adult", label: "Adults", rows: rowsFor("adult") },
  { key: "teens", label: "Teens", rows: rowsFor("teens") },
  { key: "kids", label: "Kids", rows: rowsFor("kids") },
  {
    key: "private",
    label: "Private lessons",
    rows: [
      {
        key: "single",
        title: "One lesson",
        classes: "One lesson",
        lines: [
          "One-to-one, 45 minutes, ages 16 and over",
          "The office calls you to set the day and time",
        ],
        amount: pounds(PRIVATE_LESSON_OPTIONS.single.priceMinor),
        per: "a lesson",
      },
      {
        key: "monthly",
        title: "One lesson a week",
        classes: "One lesson a week",
        lines: ["One-to-one, every week for a month"],
        amount: pounds(PRIVATE_LESSON_OPTIONS.monthly.priceMinor),
        per: "a month",
      },
      {
        key: "pack-10",
        title: "10 lessons",
        classes: "10 lessons",
        lines: ["To use within 3 months"],
        amount: pounds(PRIVATE_LESSON_OPTIONS["pack-10"].priceMinor),
        per: "in total",
      },
    ],
  },
].filter((panel) => panel.rows.length > 0);

export function LandingPrices() {
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState(panels[0]?.key ?? "");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => setReady(true), []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = panels.findIndex((panel) => panel.key === selected);
    const last = panels.length - 1;
    const target = {
      ArrowRight: (index + 1) % panels.length,
      ArrowLeft: (index + last) % panels.length,
      Home: 0,
      End: last,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setSelected(panels[target]!.key);
    tabs.current[target]?.focus();
  }

  return (
    <>
      {ready ? (
        <div aria-label="Who is training" className="switch" onKeyDown={onKeyDown} role="tablist">
          {panels.map((panel, index) => (
            <button
              aria-controls={`prices-${panel.key}`}
              aria-selected={panel.key === selected}
              id={`prices-tab-${panel.key}`}
              key={panel.key}
              onClick={() => setSelected(panel.key)}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              role="tab"
              tabIndex={panel.key === selected ? 0 : -1}
              type="button"
            >
              {panel.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="fees">
        {panels.map((panel) => (
          <div
            aria-labelledby={ready ? `prices-tab-${panel.key}` : undefined}
            hidden={ready && panel.key !== selected}
            id={`prices-${panel.key}`}
            key={panel.key}
            role={ready ? "tabpanel" : undefined}
          >
            {ready ? null : <h3 className="fees-for">{panel.label}</h3>}
            <ul>
              {panel.rows.map((row, index) => (
                <li className="fee" key={row.key} style={{ "--i": index } as CSSProperties}>
                  <h4>{row.title}</h4>
                  <div className="fee-what">
                    {row.lines.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </div>
                  <p className="fee-cost">
                    <b>{row.amount}</b>
                    <span>{row.per}</span>
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </>
  );
}
