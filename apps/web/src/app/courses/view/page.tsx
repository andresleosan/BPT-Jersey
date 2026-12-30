import type { Metadata } from "next";

import "../../landing/landing.css";
import { LandingEffects } from "../../landing/landing-effects";
import { SiteFooter, SiteHeader } from "../../landing/site-chrome";
import { CourseDetail } from "./course-detail";
import "../courses.css";

export const metadata: Metadata = {
  title: "Jiu-Jitsu Course in Jersey",
  // functions/courses/view.js writes the description of each course.
  description: null,
};

export default function CourseViewPage() {
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <div className="lp past-hero">
        <SiteHeader />
      </div>
      <main className="course-page course-public" id="main-content">
        <nav aria-label="Courses">
          <a className="course-back" href="/courses">
            All courses
          </a>
        </nav>
        <CourseDetail />
      </main>
      <div className="lp">
        <SiteFooter />
        <LandingEffects />
      </div>
    </>
  );
}
