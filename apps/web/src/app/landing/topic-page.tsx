import type { CSSProperties, ReactNode } from "react";

import "./landing.css";
import "./topic.css";
import { ClosingBelt } from "./belt";
import { LandingEffects } from "./landing-effects";
import type { Row } from "./plans";
import { Questions, type Question } from "./questions";
import { minutes, weekdays, type LandingClass } from "./schedule";
import { JsonLd, topicData } from "../structured-data";
import { Dock, SiteFooter, SiteHeader } from "./site-chrome";

type Fact = Readonly<{ name: string; value: string }>;

/** "Jiu-jitsu" and "self-defence" never break at the hyphen; the text itself stays as it is. */
function Whole({ text }: Readonly<{ text: string }>) {
  return text.split(/(jiu-jitsu|self-defence)/iu).map((part, index) =>
    index % 2 ? (
      <span className="whole" key={part}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/**
 * One page for one reason to come (kids, beginners, self-defence), in the landing's own system:
 * purple opening with the facts on a ticket, paper for what has to be compared, and the white belt
 * at the end.
 */
export function TopicPage({
  path,
  title,
  lead,
  facts,
  children,
  questionsTitle,
  questions,
  closing,
}: Readonly<{
  path: string;
  title: string;
  lead: string;
  facts: readonly Fact[];
  children: ReactNode;
  questionsTitle: string;
  questions: readonly Question[];
  closing: Readonly<{ title: string; text: string }>;
}>) {
  return (
    <div className="lp">
      <a className="skip" href="#main-content">
        Skip to main content
      </a>
      <SiteHeader />
      <main id="main-content" tabIndex={-1}>
        <div className="topic" id="top">
          <div className="topic-copy">
            <h1>
              <Whole text={title} />
            </h1>
            <p className="lead">{lead}</p>
            <a className="btn btn-lime btn-big" href="/enrol" id="hero-cta">
              Book a free class
            </a>
          </div>
          <dl className="facts">
            {facts.map((fact) => (
              <div key={fact.name}>
                <dt>{fact.name}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        {children}
        <Questions questions={questions} title={questionsTitle} />
        <section aria-labelledby="contact-title" className="closing" data-belt-root="" id="contact">
          <ClosingBelt />
          <div className="closing-copy">
            <h2 data-r="rise" id="contact-title">
              {closing.title}
            </h2>
            <p>{closing.text}</p>
            <a className="btn btn-lime btn-big" href="/enrol">
              Book a free class
            </a>
            <small>
              You will be asked to sign in first, so the academy knows who is asking. No payment is
              required for a trial.
            </small>
          </div>
        </section>
      </main>
      <SiteFooter />
      <Dock />
      <LandingEffects />
      <JsonLd data={topicData(path, title)} />
    </div>
  );
}

/** The classes of one audience as a real table, one block for each site. */
export function ClassTimes({
  title,
  intro,
  classes,
  by,
}: Readonly<{
  title: string;
  intro: string;
  classes: readonly LandingClass[];
  /** What tells one row from another: the age group, or the kind of class. */
  by: "level" | "discipline";
}>) {
  const age = (entry: LandingClass) => Number(/\d+/u.exec(entry.level)?.[0] ?? 0);
  const sites = [...new Set(classes.map((entry) => entry.site))];
  return (
    <section aria-labelledby="times-title" className="times" id="times">
      <div className="head">
        <h2 data-r="rise" id="times-title">
          {title}
        </h2>
        <p>{intro}</p>
      </div>
      <table aria-labelledby="times-title">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">{by === "level" ? "Age group" : "Class"}</th>
            <th scope="col">Days</th>
          </tr>
        </thead>
        {sites.map((site) => (
          <tbody key={site}>
            <tr className="times-site">
              <th colSpan={3} scope="rowgroup">
                {site === "Town" ? "Town, St Helier" : "West, St Peter"}
              </th>
            </tr>
            {classes
              .filter((entry) => entry.site === site)
              .sort(
                (a, b) =>
                  age(a) - age(b) || a.days[0]! - b.days[0]! || minutes(a.start) - minutes(b.start),
              )
              .map((entry) => (
                <tr key={`${entry.days.join()}${entry.start}`}>
                  <td className="times-at">
                    {entry.start} to {entry.end}
                  </td>
                  <th scope="row">
                    {entry[by]}
                    {by === "level" && entry.discipline === "No-Gi" ? ", No-Gi" : ""}
                  </th>
                  <td>{entry.days.map((day) => weekdays[day]).join(" and ")}</td>
                </tr>
              ))}
          </tbody>
        ))}
      </table>
      <a className="btn btn-ink" href="/#timetable">
        See the whole week
      </a>
    </section>
  );
}

/** Two or three short passages, each one complete on its own. */
export function Passages({
  title,
  passages,
}: Readonly<{ title: string; passages: readonly Readonly<{ title: string; text: string }>[] }>) {
  return (
    <section aria-labelledby="about-title" className="about" id="about">
      <h2 data-r="rise" id="about-title">
        <Whole text={title} />
      </h2>
      <div className="about-list">
        {passages.map((passage) => (
          <div key={passage.title}>
            <h3>{passage.title}</h3>
            <p>{passage.text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Site by site, as in the catalogue, and from the lowest price inside each one. */
const cheapestFirst = (rows: readonly Row[]) =>
  [...new Set(rows.map((row) => row.title))].flatMap((site) =>
    rows
      .filter((row) => row.title === site)
      .sort((a, b) => Number(a.amount.slice(1)) - Number(b.amount.slice(1))),
  );

export function TopicPrices({
  title,
  intro,
  rows,
}: Readonly<{ title: string; intro: string; rows: readonly Row[] }>) {
  return (
    <section aria-labelledby="prices-title" className="prices topic-prices" id="prices">
      <div className="head">
        <h2 data-r="rise" id="prices-title">
          {title}
        </h2>
        <p>{intro}</p>
      </div>
      <div className="fees">
        <ul>
          {cheapestFirst(rows).map((row, index) => (
            <li className="fee" key={row.key} style={{ "--i": index } as CSSProperties}>
              <h3>{row.classes}</h3>
              <div className="fee-what">
                {[`At ${row.title}`, ...row.lines.slice(1)].map((line) => (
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
    </section>
  );
}
