import Image from "next/image";

import { academyContent } from "../../content/academy";

const sections = [
  { href: "#courses", label: "Courses", bar: true },
  { href: "#programmes", label: "Who the classes are for", bar: false },
  { href: "#timetable", label: "Timetable", bar: true },
  { href: "#coaches", label: "Coaches", bar: true },
  { href: "#prices", label: "Prices", bar: true },
  { href: "#shop", label: "Club shop", bar: false },
  { href: "#locations", label: "Locations", bar: false },
  { href: "#questions", label: "Questions", bar: false },
] as const;

export const topicLinks = [
  { href: "/beginners-jiu-jitsu", label: "Beginners" },
  { href: "/kids-jiu-jitsu", label: "Kids’ jiu-jitsu" },
  { href: "/self-defence", label: "Self-defence" },
] as const;

/** The landing’s header. Away from the home page its section links lead back there. */
export function SiteHeader({ home = false }: Readonly<{ home?: boolean }>) {
  const to = (hash: string) => (home ? hash : `/${hash}`);
  return (
    <header className="bar">
      <a aria-label="BPT Jersey home" className="mark" href={home ? "#top" : "/"}>
        <Image alt="BPT Jersey logo" height={96} src="/bpt-jersey-logo.png" width={96} />
        <b>BPT Jersey</b>
      </a>
      <nav aria-label="Primary navigation">
        {sections
          .filter((section) => section.bar)
          .map((section) => (
            <a href={to(section.href)} key={section.href}>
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
            <a href={to(section.href)} key={section.href}>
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
  );
}

/** "2026-08-07" -> "7 August 2026", read as a calendar date so no time zone can shift it. */
function checkedOn(isoDate: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

// The comments keep Cloudflare’s email obfuscation off this address (see questions.tsx).
const footEmail = {
  __html: `<!--email_off--><a href="mailto:${academyContent.contact.email}">${academyContent.contact.email}</a><!--/email_off-->`,
};

export function SiteFooter() {
  const { contact } = academyContent;
  return (
    <footer>
      <nav aria-label="Classes and contact" className="foot-links">
        {topicLinks.map((link) => (
          <a href={link.href} key={link.href}>
            {link.label}
          </a>
        ))}
        <a href="/courses">Courses</a>
        <a href="/shop">Club shop</a>
        <a href={`tel:${contact.phoneE164}`}>{contact.phone}</a>
        <span dangerouslySetInnerHTML={footEmail} />
        <a href={contact.instagram} rel="noopener">
          Instagram
        </a>
      </nav>
      <p className="foot-sites">
        {academyContent.locations.map((site) => (
          <span key={site.key}>
            {`${site.name}: ${site.address}, ${site.locality} ${site.postcode.replace(" ", "\u00a0")}`}
          </span>
        ))}
      </p>
      <p>
        Brazilian Power Team Jersey, Channel Islands. Timetable checked{" "}
        {checkedOn(academyContent.lastVerified)}.
      </p>
      <p>
        Copyright © 2026 <strong>Jersey Jiu-Jitsu Limited</strong>, company number 163798. All
        rights reserved.
      </p>
      <a className="foot-staff" href="/staff/login">
        Staff sign-in
      </a>
    </footer>
  );
}

/** The free-class button that follows the reader on a phone. */
export function Dock() {
  return (
    <div className="dock">
      <a className="btn btn-lime" href="/enrol">
        Book a free class
      </a>
    </div>
  );
}
