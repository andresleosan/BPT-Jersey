import type { Metadata } from "next";

import { publicPage } from "../site-metadata";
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
    <main className="course-page">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <nav className="course-topnav" aria-label="Course navigation">
        <a className="course-wordmark" href="/">
          BPT Jersey
        </a>
        <a href="/account/courses">My courses</a>
      </nav>

      <header className="course-page-hero" id="main-content">
        <p className="course-eyebrow">Focused training at BPT Jersey</p>
        <h1>Courses &amp; seminars</h1>
        <p className="course-intro">
          Train one subject across a clear set of dates. A regular membership is not required.
        </p>
      </header>

      <CourseCatalogue />
    </main>
  );
}
