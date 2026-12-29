import type { Metadata } from "next";
import Image from "next/image";
import type { CSSProperties } from "react";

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
import { planPrice } from "./landing/plans";
import { homeQuestions, Questions } from "./landing/questions";
import { Dock, SiteFooter, SiteHeader } from "./landing/site-chrome";
import { publicPage } from "./site-metadata";
import { academyData, JsonLd } from "./structured-data";

export const metadata: Metadata = publicPage({
  path: "/",
  title: "BPT Jersey | Brazilian Jiu-Jitsu (BJJ) in St Helier, Jersey",
  absoluteTitle: true,
  description:
    "Brazilian Power Team Jersey: jiu-jitsu, MMA and self-defence for adults and kids from 3, in Jersey, Channel Islands. Your first class is free.",
});

const order = (index: number) => ({ "--i": index }) as CSSProperties;
const programmes = [
  {
    title: "Beginners",
    description:
      "No experience needed. Come to a free class first, and a coach will help you pick the right one to start with.",
    facts: [],
    href: "/beginners-jiu-jitsu",
    action: "Jiu-jitsu for beginners",
  },
  {
    title: "Kids and teens",
    description:
      "Age-group programmes based on Brazilian jiu-jitsu, with focus, coordination, teamwork and confidence.",
    facts: [
      { name: "Kids, from", value: `${planPrice("west-kids-1x")} a term` },
      { name: "Teens at West", value: `${planPrice("west-teens")} a month` },
    ],
    href: "/kids-jiu-jitsu",
    action: "See the kids’ classes",
  },
  {
    title: "Self-defence",
    description:
      "Short courses with fixed dates, from an introduction to jiu-jitsu to self-defence.",
    facts: [],
    href: "/self-defence",
    action: "See self-defence classes",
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

      <SiteHeader home />

      <main id="main-content" tabIndex={-1}>
        <div className="opening" data-belt-root="">
          <div className="hero" id="top">
            <div className="hero-copy">
              {/* Plain hyphens and a space after each line: search engines print this text as it is. */}
              <h1>
                {academyContent.identity.titleLines.map((line, index) => (
                  <span className="ln" key={line} style={order(index)}>
                    <span>{line}</span>{" "}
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
              {/* A plain img: next/image cannot offer two sizes in a static export, and phones need the small one. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt={`${professor.name} in a black gi and black belt, smiling`}
                data-subject=""
                fetchPriority="high"
                height={1600}
                sizes="(max-width: 60rem) min(88vw, 34rem), min(41.25vw, 66svh, 45rem)"
                src="/landing/miro-cutout.webp"
                srcSet="/landing/miro-cutout-750.webp 750w, /landing/miro-cutout.webp 1200w"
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
            <p>Adult classes last one hour. Most kids classes last 45 minutes.</p>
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
            <div data-kind="MMA">
              <dt>MMA</dt>
              <dd>Mixed martial arts.</dd>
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
              <p>
                Two free classes if you have never trained, one if you have trained before. No
                payment is required for a trial.
              </p>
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

        <Questions questions={homeQuestions} title="Before your first class" />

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

      <SiteFooter />
      <Dock />
      <LandingEffects />
      <JsonLd data={academyData} />
    </div>
  );
}
