import { academyContent } from "../../content/academy";
import { JsonLd, faqData } from "../structured-data";
import { planPrice } from "./plans";
import { landingClasses, weekdays } from "./schedule";

export type Question = Readonly<{
  question: string;
  answer: string;
  /** The page that goes further, shown under the answer. */
  link?: Readonly<{ href: string; label: string }>;
}>;

const [town, west] = academyContent.locations;
const mma = landingClasses.find((entry) => entry.discipline === "MMA")!;

/** Every price, time and address below is read from the same data as the rest of the page. */
export const homeQuestions: readonly Question[] = [
  {
    question: "Do I need experience to start jiu-jitsu?",
    answer:
      "No. If you have never trained you start at Town, in St Helier, and a coach helps you pick the right class after that.",
    link: { href: "/beginners-jiu-jitsu", label: "Jiu-jitsu for beginners" },
  },
  {
    question: "How many free classes do I get?",
    answer:
      "Two free classes if you have never trained, one if you have trained before. No payment is required for a trial.",
  },
  {
    question: "How much does it cost to train at BPT Jersey?",
    answer: `Adult memberships start at ${planPrice("town-adult-2x")} a month for two classes a week. Unlimited classes at Town cost ${planPrice("town-adult")} a month, and Town and West together ${planPrice("bpt-jersey-adult")}. A single adult class at West is ${planPrice("payg")}. Kids’ memberships start at ${planPrice("town-kids-1x")} a term.`,
  },
  {
    question: "What age can children start?",
    answer:
      "From 3 years old. Children train in age groups up to 12, teens are 12 to 15, and adult classes start at 16.",
    link: { href: "/kids-jiu-jitsu", label: "Kids’ jiu-jitsu classes" },
  },
  {
    question: "Where in Jersey are the classes?",
    answer: `At two sites in Jersey, Channel Islands. Town is at ${town!.address}, St Helier, ${town!.postcode}. West is at ${west!.address}, St Peter, ${west!.postcode}. Call ${academyContent.contact.phone} if you need help finding us.`,
  },
  {
    question: "What is the difference between Gi and No-Gi?",
    answer:
      "In Gi classes you wear the gi, the jiu-jitsu kimono, and can use it to grip. In No-Gi you train in a rashguard and shorts, so you hold the body instead of the cloth.",
  },
  {
    question: "Do you teach MMA?",
    answer: `Yes. The adult MMA class is on ${mma.days.map((day) => weekdays[day]).join(" and ")} from ${mma.start} to ${mma.end} at ${mma.site}.`,
  },
  {
    question: "What is BPT Jersey?",
    answer: `BPT Jersey (Brazilian Power Team Jersey) is a martial arts academy in Jersey, Channel Islands. It teaches Brazilian jiu-jitsu (BJJ), MMA and self-defence to adults and to children from 3, at two sites: Town, in St Helier, and West, in St Peter. The first class is free, and adult memberships start at ${planPrice("town-adult-2x")} a month.`,
  },
];

// Cloudflare’s email obfuscation would replace the address in the HTML that crawlers read; these
// comments, which React cannot render as elements, leave this one link alone.
const emailLink = {
  __html: `<!--email_off--><a class="btn btn-quiet" href="mailto:${academyContent.contact.email}">${academyContent.contact.email}</a><!--/email_off-->`,
};

/** Answers in the open HTML, folded with native details; any number can stay open at once. */
export function Questions({
  title,
  questions,
}: Readonly<{ title: string; questions: readonly Question[] }>) {
  const { contact } = academyContent;
  return (
    <section aria-labelledby="questions-title" className="ask" id="questions">
      <div className="ask-say">
        <h2 data-r="rise" id="questions-title">
          {title}
        </h2>
        <p>Still have a question? Call or email the academy.</p>
        <div className="ask-act">
          <a className="btn btn-ink" href={`tel:${contact.phoneE164}`}>
            Call {contact.phone}
          </a>
          <span dangerouslySetInnerHTML={emailLink} />
        </div>
      </div>
      <div className="ask-list">
        {questions.map((item, index) => (
          <details key={item.question} open={index === 0}>
            <summary>
              <h3>{item.question}</h3>
            </summary>
            <p>{item.answer}</p>
            {item.link ? (
              <a className="btn btn-quiet" href={item.link.href}>
                {item.link.label}
              </a>
            ) : null}
          </details>
        ))}
      </div>
      <JsonLd data={faqData(questions)} />
    </section>
  );
}
