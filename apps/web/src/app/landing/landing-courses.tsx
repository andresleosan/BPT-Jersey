"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { CoursePage, PublicCourse } from "@bpt-jersey/domain/courses";

import { courseMoney, publicCourses } from "../../lib/courses/course-public-client";

const kindLabel = (course: PublicCourse) =>
  course.kind === "seminar" ? "Seminar" : "Weekly course";
const agesLabel = (course: PublicCourse) =>
  course.maxAge === null ? `Ages ${course.minAge}+` : `Ages ${course.minAge} to ${course.maxAge}`;
const availabilityLabel = (course: PublicCourse) =>
  course.availability === "waitlist"
    ? "Waitlist open"
    : course.availability === "closed"
      ? "Enrolment closed"
      : "Places available";

/** "£50" for whole pounds, "£12.50" otherwise. */
const price = (minor: number) => (minor % 100 === 0 ? `£${minor / 100}` : courseMoney(minor));

/** Jersey time in the pieces the ticket prints at different sizes. */
function sessionParts(iso: string) {
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Jersey", ...options }).format(
      new Date(iso),
    );
  return {
    day: part({ day: "numeric" }),
    month: part({ month: "long" }),
    year: part({ year: "numeric" }),
    weekday: part({ weekday: "long" }),
    time: part({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  };
}

function preview(text: string): string {
  return text.length > 220 ? `${text.slice(0, 220).trimEnd()}…` : text;
}

/** Live courses as tickets, with loading, empty and error states. */
export function LandingCourses() {
  const [page, setPage] = useState<CoursePage<PublicCourse> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const controller = useRef<AbortController | null>(null);

  async function load(cursor?: string) {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setBusy(true);
    setError("");
    try {
      const value = await publicCourses(next.signal, cursor);
      if (next.signal.aborted) return;
      setPage((current) => ({
        ...value,
        items: cursor ? [...(current?.items ?? []), ...value.items] : value.items,
      }));
    } catch {
      if (!next.signal.aborted) setError("Courses could not be loaded. Please try again.");
    } finally {
      if (!next.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    return () => controller.current?.abort();
  }, []);

  if (error) {
    return (
      <div className="state" role="alert">
        <p>{error}</p>
        <button className="btn btn-quiet" type="button" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  if (!page) {
    return (
      <div className="tickets" role="status" aria-label="Loading courses">
        <div className="ticket ghost" />
        <div className="ticket ghost" />
      </div>
    );
  }

  if (!page.items.length) {
    return (
      <div className="state">
        <p>New courses are on the way. Ask the academy about the next one.</p>
        <a className="btn btn-quiet" href="/#questions">
          Ask about the next course
        </a>
      </div>
    );
  }

  return (
    <>
      <div className="tickets">
        {page.items.map((course, index) => {
          const session = course.nextSessionAt ? sessionParts(course.nextSessionAt) : null;
          const about = course.description?.trim();
          return (
            <article
              className="ticket"
              key={course.courseId}
              style={{ "--i": index } as CSSProperties}
            >
              <p className="ticket-date">
                {session ? (
                  <>
                    <span className="sr">Next session: </span>
                    <span>{session.weekday}</span>
                    <b>{session.day}</b>
                    <strong>{session.month}</strong>
                    <span>
                      {session.year}, {session.time}
                    </span>
                  </>
                ) : (
                  <strong>Dates coming soon</strong>
                )}
              </p>
              <div className="ticket-main">
                <div>
                  <h3>{course.title}</h3>
                  {about && about !== course.title.trim() ? (
                    <p className="ticket-about">{preview(about)}</p>
                  ) : null}
                </div>
                <dl>
                  <div>
                    <dt>{kindLabel(course)}</dt>
                    <dd>
                      {course.sessionCount} sessions, {agesLabel(course).toLowerCase()}
                    </dd>
                  </div>
                  <div>
                    <dt>Coach</dt>
                    <dd>{course.instructorName}</dd>
                  </div>
                  <div>
                    <dt>Where</dt>
                    <dd>{course.locationName}</dd>
                  </div>
                </dl>
              </div>
              <div className="ticket-stub" data-free={course.openToAll}>
                <p
                  className="ticket-price"
                  data-included={(course.priceMinor === 0 && !course.openToAll) || undefined}
                >
                  <b>
                    {course.openToAll
                      ? "Free"
                      : course.priceMinor === 0
                        ? "Included"
                        : price(course.priceMinor)}
                  </b>
                  <span>
                    {course.openToAll
                      ? "Open to everyone"
                      : course.priceMinor === 0
                        ? "with membership"
                        : "One payment"}
                  </span>
                </p>
                <p className="ticket-state" data-state={course.availability}>
                  {availabilityLabel(course)}
                </p>
                <a className="btn btn-ink" href={`/courses/view?course=${course.courseId}`}>
                  {course.availability === "waitlist" ? "View waitlist" : "View programme"}
                </a>
              </div>
            </article>
          );
        })}
      </div>
      {page.cursor ? (
        <button
          className="btn btn-quiet more"
          type="button"
          disabled={busy}
          onClick={() => void load(page.cursor!)}
        >
          {busy ? "Loading more courses" : "Load more courses"}
        </button>
      ) : null}
    </>
  );
}
