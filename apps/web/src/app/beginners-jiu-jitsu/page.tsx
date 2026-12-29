import type { Metadata } from "next";

import { CoachRow } from "../landing/landing-coaches";
import { planPrice, rowsFor } from "../landing/plans";
import type { Question } from "../landing/questions";
import { landingClasses } from "../landing/schedule";
import { ClassTimes, Passages, TopicPage, TopicPrices } from "../landing/topic-page";
import { publicPage } from "../site-metadata";

export const metadata: Metadata = publicPage({
  path: "/beginners-jiu-jitsu",
  title: "Jiu-Jitsu for Beginners in Jersey: Start Free",
  description:
    "New to Brazilian jiu-jitsu? Adults start with two free classes at Town in St Helier. No experience needed. See how to book, class times and prices.",
});

const classes = landingClasses.filter((entry) => entry.level === "Adults");

const questions: readonly Question[] = [
  {
    question: "Are my first classes really free?",
    answer:
      "Yes. Two free classes if you have never trained, one if you have trained before. No payment is required for a trial.",
  },
  {
    question: "What time are the adult classes?",
    answer:
      "At Town, on Monday and Wednesday at 06:00, 07:00 and 17:30, and on Tuesday and Thursday at 12:00, 17:30 and 18:30. At West, on Tuesday and Thursday at 18:30.",
  },
  {
    question: "Can I have my free class at West?",
    answer:
      "Adults who have never trained start at Town. If you have trained before, you can use your free class at West.",
  },
  {
    question: "Should I take the free classes or a beginners’ course?",
    answer:
      "Start with the free classes if you want to see how it feels. A beginners’ course has set dates and its own price, and you do not need a membership to join one.",
    link: { href: "/courses", label: "Courses and dates" },
  },
  {
    question: "How much is it after the free classes?",
    answer: `Two classes a week at Town cost ${planPrice("town-adult-2x")} a month, and unlimited classes at Town cost ${planPrice("town-adult")}. At West you can also pay ${planPrice("payg")} for a single class.`,
  },
  {
    question: "From what age can I join the adult classes?",
    answer: "From 16. Children and teens have their own groups and memberships.",
    link: { href: "/kids-jiu-jitsu", label: "Kids’ jiu-jitsu classes" },
  },
];

export default function BeginnersPage() {
  return (
    <TopicPage
      path="/beginners-jiu-jitsu"
      closing={{
        title: "Everyone starts with a white belt",
        text: "Come to one class, see how it feels, and decide after that.",
      }}
      facts={[
        { name: "To start", value: "2 free classes" },
        { name: "Experience", value: "None needed" },
        { name: "Where", value: "Town, Library Place, St Helier" },
        { name: "Class length", value: "One hour" },
        { name: "Afterwards", value: `From ${planPrice("town-adult-2x")} a month` },
      ]}
      lead="If you have never trained, your first two Brazilian jiu-jitsu classes at BPT Jersey are free. They are at Town, in the centre of St Helier, and you need no experience."
      questions={questions}
      questionsTitle="Before you come"
      title="Jiu-jitsu for beginners in Jersey"
    >
      <section aria-labelledby="steps-title" className="about" id="steps">
        <h2 data-r="rise" id="steps-title">
          How to book your free class
        </h2>
        <ol className="about-list">
          <li>
            <h3>Create your account</h3>
            <p>Or sign in if you have one, so the academy knows who is asking.</p>
          </li>
          <li>
            <h3>Fill in one form</h3>
            <p>Say who is joining, whether you have trained before, and the times that suit you.</p>
          </li>
          <li>
            <h3>Wait for the reply</h3>
            <p>The academy reviews your request and confirms your first free classes.</p>
          </li>
          <li>
            <h3>Come to your class</h3>
            <p>Office 9, 13 Library Place, St Helier. Tell the coach it is your first class.</p>
          </li>
        </ol>
      </section>
      <ClassTimes
        by="discipline"
        classes={classes}
        intro="Before work, at lunch or in the evening. New to jiu-jitsu? You start at Town."
        title="Adult class times"
      />
      <CoachRow />
      <Passages
        passages={[
          {
            title: "What it is",
            text: "Brazilian jiu-jitsu, or BJJ, is a grappling martial art. You learn to control and submit a partner with holds and leverage, mostly on the ground, and there are no punches or kicks.",
          },
          {
            title: "Gi or No-Gi",
            text: "In Gi classes you wear the gi, the jiu-jitsu kimono, and can use it to grip. In No-Gi you wear a rashguard and shorts, and hold the body instead of the cloth.",
          },
          {
            title: "What the belts mean",
            text: "Adults start with a white belt and move on to blue, purple, brown and black.",
          },
        ]}
        title="Brazilian jiu-jitsu, in short"
      />
      <TopicPrices
        intro="You only choose a plan after your free classes."
        rows={rowsFor("adult")}
        title="Prices for adults"
      />
    </TopicPage>
  );
}
