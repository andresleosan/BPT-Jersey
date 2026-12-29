"use client";

import { useEffect, useRef, useState } from "react";
import type { CoachBelt } from "@bpt-jersey/domain/staff/team-access";

import { academyContent } from "../../content/academy";
import { paintFor, useBelt } from "./belt";

type Coach = Readonly<{
  name: string;
  belt: CoachBelt;
  beltLabel: string;
  bio?: string | undefined;
  photoUrl?: string | undefined;
}>;

const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const emulatorPort = process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT;
const endpoint =
  process.env.NEXT_PUBLIC_COACHES_API_URL ??
  (process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === "true" && projectId && emulatorPort
    ? `http://127.0.0.1:${emulatorPort}/${projectId}/europe-west9/coachesPublic`
    : projectId
      ? `https://europe-west9-${projectId}.cloudfunctions.net/coachesPublic`
      : "");

/** If the live list cannot be read, the published names still show, without photos. */
const fallback: readonly Coach[] = academyContent.instructors.map((instructor) => {
  const degree = /^(\d)\w* degree black/u.exec(instructor.credential)?.[1];
  const belt = (
    degree ? `black-${degree}` : (instructor.credential.split(" ")[0]?.toLowerCase() ?? "black")
  ) as CoachBelt;
  return { name: instructor.name, belt, beltLabel: instructor.credential };
});

const quoted = (name: string) => name.replace(/"(.+?)"/u, "\u201C$1\u201D");

function initials(name: string): string {
  return name
    .replace(/^Professor /u, "")
    .split(/\s+/u)
    .filter((part) => /^\p{Lu}/u.test(part))
    .slice(0, 2)
    .map((part) => part[0])
    .join("");
}

function Photo({ coach, eager }: Readonly<{ coach: Coach; eager?: boolean }>) {
  return coach.photoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- short-lived signed R2 URL, static export
    <img
      alt=""
      decoding="async"
      height={800}
      loading={eager ? "eager" : "lazy"}
      src={coach.photoUrl}
      width={600}
    />
  ) : (
    <span aria-hidden="true" className="initials">
      {initials(coach.name)}
    </span>
  );
}

/** The live list, or null while it loads. */
function useCoaches(): readonly Coach[] | null {
  const [coaches, setCoaches] = useState<readonly Coach[] | null>(endpoint ? null : fallback);
  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal })
      .then((response) =>
        response.ok ? response.json() : Promise.reject(new Error("unavailable")),
      )
      .then(async (body) => {
        // Loaded with the answer, so the page does not carry the validator while it opens.
        const { publicCoachesResponseSchema } =
          await import("@bpt-jersey/domain/staff/team-access");
        if (controller.signal.aborted) return;
        const rows = publicCoachesResponseSchema.parse(body).coaches;
        setCoaches(rows.length ? rows : fallback);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCoaches(fallback);
      });
    return () => controller.abort();
  }, []);
  return coaches;
}

/** Who teaches, in one still row, for the pages of one audience. The whole story is on the home page. */
export function CoachRow() {
  const coaches = useCoaches();
  return (
    <section aria-labelledby="crew-title" className="crew" id="coaches">
      <h2 data-r="rise" id="crew-title">
        Who teaches
      </h2>
      <ul>
        {(coaches ?? fallback).map((coach) => (
          <li key={coach.name}>
            <div className="team-photo">{coaches ? <Photo coach={coach} /> : null}</div>
            <h3>{quoted(coach.name)}</h3>
            <p>{coach.beltLabel}</p>
          </li>
        ))}
      </ul>
      <a className="btn btn-white" href="/#coaches">
        Meet the coaches
      </a>
    </section>
  );
}

/**
 * Who teaches. A plain grid by default; when motion is welcome and the window is tall enough, one
 * frame stays pinned, the scroll changes the coach, and the belt behind takes that coach's rank.
 */
export function LandingCoaches() {
  const coaches = useCoaches();
  const [pinned, setPinned] = useState(false);
  const [active, setActive] = useState(0);
  const track = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!coaches?.length) return;
    setPinned(
      typeof IntersectionObserver !== "undefined" &&
        !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches &&
        window.innerHeight >= 560,
    );
  }, [coaches]);

  useEffect(() => {
    const element = track.current;
    if (!pinned || !element) return;
    const steps = [...element.children] as HTMLElement[];
    // The coach on stage is read from where the track sits, so a jump never leaves a stale face.
    const sync = () => {
      const step = steps[0]?.offsetHeight || 1;
      const index = Math.floor((2 - element.getBoundingClientRect().top) / step);
      setActive(Math.max(0, Math.min(steps.length - 1, index)));
    };
    let observer: IntersectionObserver | undefined;
    const wire = () => {
      observer?.disconnect();
      observer = new IntersectionObserver(sync, {
        rootMargin: `-1px 0px -${Math.max(0, window.innerHeight - 3)}px 0px`,
      });
      steps.forEach((step) => observer!.observe(step));
      sync();
    };
    wire();
    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(wire, 150);
    };
    window.addEventListener("resize", onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
      window.clearTimeout(timer);
    };
  }, [pinned]);

  function jump(index: number) {
    const step = track.current?.children[index] as HTMLElement | undefined;
    if (!step) return;
    window.scrollTo({
      top: step.getBoundingClientRect().top + window.scrollY + 6,
      behavior: "smooth",
    });
  }

  if (pinned && coaches) {
    return (
      <section aria-labelledby="coaches-title" className="team pinned" id="coaches">
        <div className="team-stage">
          <h2 id="coaches-title">Your coaches</h2>
          <div className="team-frame" data-subject>
            {coaches.map((coach, index) => (
              <div
                className="team-photo"
                data-at={index === active ? "on" : index < active ? "past" : "next"}
                key={coach.name}
              >
                <Photo coach={coach} eager />
              </div>
            ))}
          </div>
          <RankBelt belt={coaches[active]?.belt ?? "black"} />
          <ol className="team-names">
            {coaches.map((coach, index) => (
              <li
                aria-current={index === active ? "true" : undefined}
                data-at={index === active ? "on" : index < active ? "past" : "next"}
                key={coach.name}
              >
                <h3>{quoted(coach.name)}</h3>
                <p>{coach.beltLabel}</p>
                {coach.bio ? <p className="team-bio">{coach.bio}</p> : null}
              </li>
            ))}
          </ol>
          <div className="team-index">
            {coaches.map((coach, index) => (
              <button
                aria-label={quoted(coach.name)}
                aria-pressed={index === active}
                key={coach.name}
                onClick={() => jump(index)}
                type="button"
              >
                <Photo coach={coach} eager />
              </button>
            ))}
          </div>
        </div>
        <div aria-hidden="true" className="team-track" ref={track}>
          {coaches.map((coach) => (
            <i key={coach.name} />
          ))}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-busy={coaches === null}
      aria-labelledby="coaches-title"
      className="team"
      id="coaches"
    >
      <h2 id="coaches-title">Your coaches</h2>
      <ol className="team-grid">
        {coaches === null
          ? // The names are in the static page; the live list brings the photos.
            fallback.map((coach) => (
              <li key={coach.name}>
                <div className="team-photo" />
                <h3>{quoted(coach.name)}</h3>
                <p>{coach.beltLabel}</p>
              </li>
            ))
          : coaches.map((coach) => (
              <li key={coach.name}>
                <div className="team-photo">
                  <Photo coach={coach} />
                </div>
                <h3>{quoted(coach.name)}</h3>
                <p>{coach.beltLabel}</p>
                {coach.bio ? <p className="team-bio">{coach.bio}</p> : null}
              </li>
            ))}
      </ol>
    </section>
  );
}

/** The belt behind the frame. Its colour, bar and stripes are the rank of the coach on stage. */
function RankBelt({ belt }: Readonly<{ belt: CoachBelt }>) {
  const { canvas, scene } = useBelt((element) => ({
    subject: element.parentElement?.querySelector<HTMLElement>("[data-subject]") ?? null,
    radius: 16,
    paint: paintFor(belt),
    rest: 1,
    width: ({ subject }) => (subject ? subject.w * 0.26 : 110),
    knots: ({ w, subject }) => {
      const s = subject ?? { x: w * 0.5, y: 0, w: 400, h: 530 };
      const x = (value: number) => s.x + s.w * value;
      const y = (value: number) => s.y + s.h * value;
      return [
        [Math.max(w + 400, x(2.4)), y(0.02), -120, 0, 1, 0.1],
        [Math.max(w + 160, x(1.9)), y(0.1), -140, 0, 1, 0.1],
        [x(1.35), y(0.34), -150, 0.1, 1, 0.2],
        [x(0.7), y(0.36), -170, 0.1, 1, 0.2],
        [x(0.1), y(0.3), -150, 0, 1, 0.3],
        [x(-0.32), y(0.44), -40, -0.2, 1, 0.3],
        [x(-0.2), y(0.7), 150, -0.2, 1, 0.3],
        [x(0.2), y(0.86), 170, 0, 1, 0.2],
        [x(0.7), y(0.9), 170, 0.1, 1, 0.2],
        [x(1.12), y(0.84), 120, 0.2, 1, 0.2],
        [x(1.4), y(0.74), 80, 0.4, 1, 0.2],
        [x(1.7), y(0.6), 60, 0.5, 1, 0.2],
      ];
    },
  }));
  useEffect(() => {
    scene.current?.turn(paintFor(belt));
  }, [belt, scene]);
  return <canvas aria-hidden="true" className="belt-stage" ref={canvas} />;
}
