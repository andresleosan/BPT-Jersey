import type { Metadata } from "next";
import Image from "next/image";
import type { CSSProperties } from "react";
import { PLAN_CATALOG } from "@bpt-jersey/domain/memberships";

import { academyContent } from "../content/academy";
import "./landing/landing.css";
import { ClosingBelt, HeroBelt } from "./landing/belt";
import { Island } from "./landing/island";
import { LandingCoaches } from "./landing/landing-coaches";
import { LandingCourses } from "./landing/landing-courses";
import { LandingEffects } from "./landing/landing-effects";
import { LandingPrices } from "./landing/landing-prices";
import { LandingTimetable } from "./landing/landing-timetable";
import { NextClassTicket } from "./landing/next-class-ticket";
import { forBeginners, landingClasses, weekdays } from "./landing/schedule";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

/** "2026-08-07" -> "7 August 2026", read as a calendar date so no time zone can shift it. */
function checkedOn(isoDate: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

const order = (index: number) => ({ "--i": index }) as CSSProperties;
const price = (planId: string) =>
  `£${(PLAN_CATALOG.find((plan) => plan.planId === planId)?.priceMinor ?? 0) / 100}`;

const sections = [
  { href: "#courses", label: "Courses" },
  { href: "#programmes", label: "Who the classes are for" },
  { href: "#timetable", label: "Timetable" },
  { href: "#coaches", label: "Coaches" },
  { href: "#prices", label: "Prices" },
  { href: "#shop", label: "Club shop" },
  { href: "#locations", label: "Locations" },
] as const;

/** "Mon and Wed" -> the beginner start times on those days, from the published timetable. */
const beginnerTimes = [...new Set(landingClasses.map((entry) => entry.days.join()))].map(
  (days) => ({
    days: days
      .split(",")
      .map((day) => weekdays[Number(day)])
      .join(" and "),
    times: landingClasses
      .filter((entry) => entry.days.join() === days && forBeginners(entry))
      .map((entry) => entry.start),
  }),
);

const programmes = [
  {
    title: "Beginners",
    description: "No experience needed. Beginner classes run at Town, four days a week.",
    facts: beginnerTimes.map(({ days, times }) => ({ name: days, value: times.join(", ") })),
    href: "/enrol",
    action: "Book a free class",
  },
  {
    title: "Kids and teens",
    description:
      "Age-group programmes based on Brazilian jiu-jitsu, with focus, coordination, teamwork and confidence.",
    facts: [
      { name: "Kids, from", value: `${price("west-kids-1x")} a term` },
      { name: "Teens at West", value: `${price("west-teens")} a month` },
    ],
    href: "#prices",
    action: "See kids and teens prices",
  },
  {
    title: "Self-defence",
    description:
      "Short courses with fixed dates, from an introduction to jiu-jitsu to self-defence.",
    facts: [],
    href: "#courses",
    action: "See the courses",
  },
  {
    title: "Already training",
    description:
      "Gi and No-Gi classes for experienced students. If you have trained before, you can use your free class at West.",
    facts: [],
    href: "#timetable",
    action: "See the week",
  },
] as const;

const professor = academyContent.instructors[0]!;

export default function HomePage() {
  return (
    <div className="lp">
      <a className="skip" href="#main-content">
        Skip to main content
      </a>

      <header className="bar">
        <a aria-label="BPT Jersey home" className="mark" href="#top">
          <Image alt="BPT Jersey logo" height={96} src="/bpt-jersey-logo.png" width={96} />
          <b>BPT Jersey</b>
        </a>
        <nav aria-label="Primary navigation">
          {sections
            .filter((section) =>
              ["#courses", "#timetable", "#coaches", "#prices"].includes(section.href),
            )
            .map((section) => (
              <a href={section.href} key={section.href}>
                {section.label}
              </a>
            ))}
          <a href="/shop">Shop</a>
        </nav>
        <a className="signin" href="/login">
          Sign in
        </a>
        <a className="btn btn-lime" href="/enrol">
          Book a free class
        </a>
        <details className="menu">
          <summary>Menu</summary>
          <div>
            {sections.map((section) => (
              <a href={section.href} key={section.href}>
                {section.label}
              </a>
            ))}
            <a href="/login">Sign in</a>
            <a className="btn btn-lime" href="/enrol">
              Book a free class
            </a>
          </div>
        </details>
      </header>

      <main id="main-content" tabIndex={-1}>
        <div className="opening" data-belt-root="">
          <div className="hero" id="top">
            <div className="hero-copy">
              <h1 aria-label={academyContent.identity.title}>
                {academyContent.identity.titleLines.map((line, index) => (
                  <span aria-hidden="true" className="ln" key={line} style={order(index)}>
                    <span>
                      {line.replace("Jiu-Jitsu", "Jiu\u2011Jitsu").replace("-D", "\u2011D")}
                    </span>
                  </span>
                ))}
              </h1>
              <p className="lead">{academyContent.identity.intro}</p>
              <div className="hero-act">
                <a className="btn btn-lime btn-big" href="/enrol" id="hero-cta">
                  Book a free class
                </a>
                <NextClassTicket />
              </div>
            </div>
            <figure className="hero-pro">
              <Image
                alt={`${professor.name} in a black gi and black belt, smiling`}
                data-subject=""
                height={1600}
                priority
                src="/landing/miro-cutout.webp"
                width={1200}
              />
              <figcaption>
                <b>{professor.name.replace(/"(.+?)"/u, "\u201C$1\u201D")}</b>
                <span>{professor.credential}</span>
              </figcaption>
            </figure>
            <HeroBelt />
          </div>

          <section aria-labelledby="courses-title" className="sheet courses" id="courses">
            <h2 data-r="rise" id="courses-title">
              Courses and seminars
            </h2>
            <LandingCourses />
          </section>
        </div>

        <section aria-labelledby="programmes-title" className="who" id="programmes">
          <div className="who-say">
            <h2 data-r="rise" id="programmes-title">
              Who the classes are for
            </h2>
            <p>Not sure where you fit? {academyContent.notes.contact}</p>
          </div>
          <div className="who-list">
            {programmes.map((programme, index) => (
              <details key={programme.title} name="programmes" open={index === 0}>
                <summary>
                  <h3>{programme.title}</h3>
                </summary>
                <div className="who-body">
                  <p>{programme.description}</p>
                  {programme.facts.length ? (
                    <dl>
                      {programme.facts.map((fact) => (
                        <div key={fact.name}>
                          <dt>{fact.name}</dt>
                          <dd>{fact.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  <a className="btn btn-white" href={programme.href}>
                    {programme.action}
                  </a>
                </div>
              </details>
            ))}
          </div>
        </section>

        <section aria-labelledby="timetable-title" className="week" id="timetable">
          <div className="head">
            <h2 data-r="rise" id="timetable-title">
              The week on the mat
            </h2>
            <p>Before work, at lunch, or after it. Every class lasts one hour.</p>
          </div>
          <LandingTimetable />
          <dl className="week-key">
            <div data-kind="Gi">
              <dt>Gi</dt>
              <dd>Trained in the gi, the jiu-jitsu kimono.</dd>
            </div>
            <div data-kind="No-Gi">
              <dt>No-Gi</dt>
              <dd>Trained without it, in a rashguard and shorts.</dd>
            </div>
          </dl>
          <p className="week-note">{academyContent.notes.booking}</p>
        </section>

        <LandingCoaches />

        <section aria-labelledby="prices-title" className="prices" id="prices">
          <div className="head">
            <h2 data-r="rise" id="prices-title">
              Memberships and prices
            </h2>
            <div className="free" data-r="deal">
              <h3>Your first class is free</h3>
              <p>No payment is required for a trial.</p>
              <a className="btn btn-ink" href="/enrol">
                Book a free class
              </a>
            </div>
          </div>
          <LandingPrices />
          <p className="prices-note">Open mat is free practice time on the mat, outside classes.</p>
        </section>

        <section aria-labelledby="shop-title" className="shop" id="shop">
          <div className="head">
            <h2 data-r="rise" id="shop-title">
              Club shop
            </h2>
            <div>
              <p>{academyContent.notes.merchandise}</p>
              <a className="btn btn-ink" href="/shop">
                Open the club shop
              </a>
            </div>
          </div>
          <ul aria-label="Club shop categories" className="rail" data-r="swing">
            {academyContent.merchandise.map((category, index) => (
              <li key={category.key} style={order(index)}>
                <a href="/shop">
                  <Image
                    alt={category.imageAlt}
                    height={1125}
                    sizes="(max-width: 48rem) 70vw, 22rem"
                    src={category.image}
                    width={900}
                  />
                  <b>{category.title}</b>
                  <span>{category.description}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="locations-title" className="places" id="locations">
          <div>
            <h2 data-r="rise" id="locations-title">
              Two places to train in Jersey
            </h2>
            <div className="sites">
              {academyContent.locations.map((location) => (
                <address data-site={location.key} key={location.key}>
                  <h3>{location.name}</h3>
                  <p>
                    {location.address}
                    <br />
                    {location.locality}, {location.postcode}
                  </p>
                  <a
                    className="btn btn-line"
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${location.address}, ${location.postcode}`)}`}
                    rel="noopener"
                  >
                    Open {location.name} in Maps
                  </a>
                </address>
              ))}
            </div>
          </div>
          <Island />
        </section>

        <section aria-labelledby="contact-title" className="closing" data-belt-root="" id="contact">
          <ClosingBelt />
          <div className="closing-copy">
            <h2 data-r="rise" id="contact-title">
              Everyone starts with a white belt
            </h2>
            <p>Come to one class, see how it feels, and decide after that.</p>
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

      <footer>
        <p>
          Brazilian Power Team Jersey. Timetable checked {checkedOn(academyContent.lastVerified)}.
        </p>
        <p>
          Copyright © 2026 <strong>Jersey Jiu-Jitsu Limited</strong>, company number 163798. All
          rights reserved.
        </p>
        <a href="/staff/login">Staff sign-in</a>
      </footer>

      <div className="dock">
        <a className="btn btn-lime" href="/enrol">
          Book a free class
        </a>
      </div>
      <LandingEffects />
    </div>
  );
}
