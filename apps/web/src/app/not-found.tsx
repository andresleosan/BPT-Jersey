import type { Metadata } from "next";

import "./landing/landing.css";
import "./landing/topic.css";
import { LandingEffects } from "./landing/landing-effects";
import { SiteFooter, SiteHeader, topicLinks } from "./landing/site-chrome";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="lp">
      <a className="skip" href="#main-content">
        Skip to main content
      </a>
      <SiteHeader />
      <main className="lost" id="main-content">
        <h1>This page is not here</h1>
        <p className="lead">It may have moved. These are the ones people look for most.</p>
        <div>
          <a className="btn btn-lime" href="/enrol">
            Book a free class
          </a>
          <a className="btn btn-white" href="/#timetable">
            Timetable
          </a>
          <a className="btn btn-white" href="/#prices">
            Prices
          </a>
          {topicLinks.map((link) => (
            <a className="btn btn-white" href={link.href} key={link.href}>
              {link.label}
            </a>
          ))}
        </div>
      </main>
      <SiteFooter />
      <LandingEffects />
    </div>
  );
}
