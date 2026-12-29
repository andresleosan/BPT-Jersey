import type { PublicCourse } from "@bpt-jersey/domain/courses";

import { academyContent } from "../content/academy";
import type { PublicCourseSlot } from "../lib/courses/course-public-client";
import { landingClasses, minutes, weekdays } from "./landing/schedule";
import { SITE_URL } from "./site-metadata";

/** Data for search engines. "<" is escaped so that no value can close the script element. */
export function JsonLd({ data }: Readonly<{ data: object }>) {
  return (
    <script
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</gu, "\\u003c") }}
      type="application/ld+json"
    />
  );
}

const organisationId = `${SITE_URL}/#academy`;
const siteId = (key: string) => `${SITE_URL}/#${key}`;

function postalAddress(location: (typeof academyContent.locations)[number]) {
  return {
    "@type": "PostalAddress",
    streetAddress: location.address,
    addressLocality: location.key === "town" ? "St Helier" : "St Peter",
    addressRegion: "Jersey",
    postalCode: location.postcode,
    addressCountry: "JE",
  };
}

/** Hours with classes on, from the published week. Breaks of 15 minutes or less count as open. */
export function classHours(site: string) {
  return weekdays.flatMap((dayOfWeek, day) => {
    const spans: { opens: string; closes: string }[] = [];
    const entries = landingClasses
      .filter((entry) => entry.site === site && entry.days.includes(day))
      .sort((a, b) => minutes(a.start) - minutes(b.start));
    for (const entry of entries) {
      const last = spans.at(-1);
      if (last && minutes(entry.start) - minutes(last.closes) <= 15) {
        if (minutes(entry.end) > minutes(last.closes)) last.closes = entry.end;
      } else spans.push({ opens: entry.start, closes: entry.end });
    }
    return spans.map((span) => ({ "@type": "OpeningHoursSpecification", dayOfWeek, ...span }));
  });
}

const { contact } = academyContent;

/** Who the academy is, once, on the home page: one organisation with two places to train. */
export const academyData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "SportsOrganization",
      "@id": organisationId,
      name: "Brazilian Power Team Jersey",
      alternateName: "BPT Jersey",
      legalName: "Jersey Jiu-Jitsu Limited",
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}/bpt-jersey-logo.png`,
      sport: ["Brazilian Jiu-Jitsu", "Mixed Martial Arts"],
      telephone: contact.phoneE164,
      email: contact.email,
      sameAs: [contact.instagram, contact.googleMaps],
      member: academyContent.instructors.map((coach) => ({
        "@type": "Person",
        name: coach.name.replace(/^Professor /u, ""),
        jobTitle: "Brazilian Jiu-Jitsu coach",
        description: coach.credential,
      })),
    },
    ...academyContent.locations.map((location) => ({
      "@type": "SportsActivityLocation",
      "@id": siteId(location.key),
      name: `Brazilian Power Team Jersey, ${location.name}`,
      parentOrganization: { "@id": organisationId },
      url: `${SITE_URL}/`,
      image: `${SITE_URL}/og/bpt-jersey.jpg`,
      telephone: contact.phoneE164,
      address: postalAddress(location),
      ...(location.key === "town"
        ? {
            geo: { "@type": "GeoCoordinates", latitude: 49.18395, longitude: -2.10714 },
            hasMap: contact.googleMaps,
          }
        : {}),
      openingHoursSpecification: classHours(location.name),
      currenciesAccepted: "GBP",
    })),
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: "BPT Jersey",
      alternateName: "Brazilian Power Team Jersey",
      url: `${SITE_URL}/`,
      inLanguage: "en-GB",
      publisher: { "@id": organisationId },
    },
  ],
};

export const faqData = (questions: readonly Readonly<{ question: string; answer: string }>[]) => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: questions.map((item) => ({
    "@type": "Question",
    name: item.question,
    acceptedAnswer: { "@type": "Answer", text: item.answer },
  })),
});

/** Where a page sits, and which academy it is about. */
export const topicData = (path: string, name: string) => ({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebPage",
      "@id": `${SITE_URL}${path}`,
      url: `${SITE_URL}${path}`,
      name,
      inLanguage: "en-GB",
      about: {
        "@type": "SportsOrganization",
        "@id": organisationId,
        name: "Brazilian Power Team Jersey",
        url: `${SITE_URL}/`,
      },
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "BPT Jersey", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name, item: `${SITE_URL}${path}` },
      ],
    },
  ],
});

/** One event for the whole course, from its next date to its last: one payment covers them all. */
export function courseEvents(course: PublicCourse, slots: readonly PublicCourseSlot[]) {
  const url = `${SITE_URL}/courses/view?course=${course.courseId}`;
  const location = academyContent.locations.find((site) => course.locationName.includes(site.name));
  const now = new Date().toISOString();
  const upcoming = slots
    .filter((slot) => slot.startAt > now)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  const standing = upcoming.filter((slot) => slot.status !== "cancelled");
  // A course called off keeps its dates and says so; dropping it would leave the old event listed.
  const dates = standing.length ? standing : upcoming;
  if (!location || !dates.length) return null;
  return {
    "@context": "https://schema.org",
    "@type": "SportsEvent",
    name: course.title,
    description: course.description,
    startDate: dates[0]!.startAt,
    endDate: dates.at(-1)!.endAt,
    eventStatus: `https://schema.org/${standing.length ? "EventScheduled" : "EventCancelled"}`,
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    image: `${SITE_URL}/og/bpt-jersey.jpg`,
    location: {
      "@type": "Place",
      name: `Brazilian Power Team Jersey, ${location.name}`,
      address: postalAddress(location),
    },
    organizer: {
      "@type": "SportsOrganization",
      "@id": organisationId,
      name: "BPT Jersey",
      url: `${SITE_URL}/`,
    },
    performer: { "@type": "Person", name: course.instructorName },
    // Price 0 without openToAll means "included with membership", which is not a free ticket.
    ...(course.priceMinor > 0 || course.openToAll
      ? {
          offers: {
            "@type": "Offer",
            url,
            price: course.priceMinor / 100,
            priceCurrency: "GBP",
            availability:
              course.availability === "available"
                ? "https://schema.org/InStock"
                : "https://schema.org/SoldOut",
          },
        }
      : {}),
  };
}
