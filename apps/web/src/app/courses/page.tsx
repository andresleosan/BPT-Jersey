import type { Metadata } from "next";

import "../landing/landing.css";
import { LandingEffects } from "../landing/landing-effects";
import { SiteFooter, SiteHeader } from "../landing/site-chrome";
import { publicPage } from "../site-metadata";
import { academyContent } from "../../content/academy";
import { CourseCatalogue } from "./course-catalogue";
import "./courses.css";

export const metadata: Metadata = publicPage({
  path: "/courses",
  title: "Jiu-Jitsu and Self-Defence Courses in Jersey",
  description:
    "Short jiu-jitsu and self-defence courses and seminars in Jersey, with fixed dates. No regular membership is required.",
});

export default function CoursesPage() {
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <div className="lp past-hero">
        <SiteHeader />
      </div>
      <main className="course-page course-public" id="main-content">
        <header className="course-page-hero">
          <h1>Jiu-jitsu and self-defence courses in Jersey</h1>
          <p className="course-intro">
            Short Brazilian jiu-jitsu and self-defence courses and seminars at BPT Jersey, in the
            Channel Islands. Each one has its own dates and price, and a regular membership is not
            required.
          </p>
        </header>

        <CourseCatalogue />

        <section aria-labelledby="course-start-title" className="course-start">
          <h2 id="course-start-title">New to jiu-jitsu?</h2>
          <p>
            Two free classes if you have never trained, one if you have trained before. Call{" "}
            {academyContent.contact.phone} if you want help choosing.
          </p>
          <div className="lp course-start-actions">
            <a className="btn btn-lime" href="/enrol">
              Book a free class
            </a>
            <a className="btn btn-quiet" href="/beginners-jiu-jitsu">
              Jiu-jitsu for beginners
            </a>
            <a className="btn btn-quiet" href="/self-defence">
              Self-defence classes
            </a>
          </div>
        </section>
      </main>
      <div className="lp">
        <SiteFooter />
        <LandingEffects />
      </div>
    </>
  );
}
