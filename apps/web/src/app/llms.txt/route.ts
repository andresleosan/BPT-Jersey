import { academyContent } from "../../content/academy";
import { homeQuestions } from "../landing/questions";
import { SITE_URL } from "../site-metadata";

export const dynamic = "force-static";

/** A plain summary for assistants that look for one, written from the same data as the pages. */
export function GET(): Response {
  const { contact, instructors, schedule } = academyContent;
  const text = [
    "# BPT Jersey (Brazilian Power Team Jersey)",
    "",
    "> Brazilian jiu-jitsu, MMA and self-defence academy in Jersey, Channel Islands, with two sites: Town (St Helier) and West. Classes for adults and for kids from 3. The first class is free.",
    "",
    "## Pages",
    "",
    `- [Home](${SITE_URL}/): timetable, coaches, prices and locations`,
    `- [Beginners](${SITE_URL}/beginners-jiu-jitsu): how the free classes work`,
    `- [Kids](${SITE_URL}/kids-jiu-jitsu): class times by age and term prices`,
    `- [Self-defence](${SITE_URL}/self-defence): courses and weekly classes`,
    `- [Courses](${SITE_URL}/courses): courses and seminars with fixed dates`,
    `- [Book a free class](${SITE_URL}/enrol)`,
    "",
    "## Questions",
    "",
    ...homeQuestions.flatMap((item) => [`### ${item.question}`, "", item.answer, ""]),
    "## Timetable",
    "",
    ...schedule.map(
      (entry) =>
        `- ${entry.location}, ${entry.days}, ${entry.time}: ${entry.discipline}, ${entry.level}`,
    ),
    "",
    "## Coaches",
    "",
    ...instructors.map((coach) => `- ${coach.name}: ${coach.credential}`),
    "",
    "## Contact",
    "",
    `- Phone: ${contact.phoneE164}`,
    `- Email: ${contact.email}`,
    `- Instagram: ${contact.instagram}`,
    "",
    `Timetable checked on ${academyContent.lastVerified}.`,
    "",
  ].join("\n");
  return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
