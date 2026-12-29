import type { Metadata } from "next";

import { CoachRow } from "../landing/landing-coaches";
import { planPrice, rowsFor } from "../landing/plans";
import type { Question } from "../landing/questions";
import { forKids, landingClasses } from "../landing/schedule";
import { ClassTimes, Passages, TopicPage, TopicPrices } from "../landing/topic-page";
import { publicPage } from "../site-metadata";

export const metadata: Metadata = publicPage({
  path: "/kids-jiu-jitsu",
  title: "Kids’ Jiu-Jitsu Classes in Jersey, Ages 3 to 12",
  description:
    "Kids’ martial arts in Jersey: Brazilian jiu-jitsu in age groups from 3 to 12, in St Helier and the west. See times and prices. The first class is free.",
});

const classes = landingClasses.filter(forKids);

const questions: readonly Question[] = [
  {
    question: "What age can my child start jiu-jitsu?",
    answer:
      "From 3 years old. At Town the groups are 3 to 6, 7 to 9 and 10 to 12. At West they are 3 to 7 and 8 to 12.",
  },
  {
    question: "What days are the kids’ classes?",
    answer:
      "At Town, on Monday and Wednesday afternoons and Saturday mornings. At West, children from 3 to 7 train on Tuesday and children from 8 to 12 on Thursday, from 17:30 to 18:15.",
  },
  {
    question: "How much do kids’ classes cost?",
    answer: `One class a week costs ${planPrice("town-kids-1x")} a term at either site. Two classes a week cost ${planPrice("town-kids-2x")} a term at Town and ${planPrice("west-kids-2x")} at West, with the kids’ open mat included.`,
  },
  {
    question: "Is the first class free for children too?",
    answer:
      "Yes. A child who has never trained gets two free classes at Town, in St Helier. A child who has trained before gets one, at Town or West. No payment is required for a trial.",
  },
  {
    question: "What about teenagers?",
    answer: `Teens are 12 to 15. At Town they share the kids’ memberships, and at West a teens’ membership costs ${planPrice("west-teens")} a month. From 16 they join the adult classes.`,
    link: { href: "/beginners-jiu-jitsu", label: "Adult beginners, from 16" },
  },
  {
    question: "How do I book for my child?",
    answer:
      "You sign in with your own account, choose My child or children, and fill in one form for all of them. The academy confirms each place.",
  },
];

export default function KidsPage() {
  return (
    <TopicPage
      path="/kids-jiu-jitsu"
      closing={{
        title: "Let them try one class",
        text: "Book one class and decide after that.",
      }}
      facts={[
        { name: "Ages", value: "3 to 12" },
        { name: "Class length", value: "45 minutes, one hour for the oldest group on Saturday" },
        {
          name: "Where",
          value: "Town (13 Library Place, St Helier) and West. New starters begin at Town",
        },
        { name: "Price", value: `From ${planPrice("town-kids-1x")} a term` },
        { name: "First class", value: "Free" },
      ]}
      lead="Martial arts for kids in Jersey: Brazilian jiu-jitsu (BJJ) from 3 years old, in St Helier and the west of the island. Children train with others close to their age, and the first class is free."
      questions={questions}
      questionsTitle="What parents ask"
      title="Kids’ jiu-jitsu in Jersey"
    >
      <ClassTimes
        by="level"
        classes={classes}
        intro="Find your child’s age, then the day that suits you. Children who have never trained start at Town."
        title="Class times by age"
      />
      <CoachRow />
      <Passages
        passages={[
          {
            title: "A martial art without punches",
            text: "Jiu-jitsu is grappling. Children learn to hold, to escape and to keep their balance with a partner, and there are no punches or kicks.",
          },
          {
            title: "Groups by age",
            text: "Children train with others close to their age. At Town the 7 to 9 and 10 to 12 groups share two of their classes, and the youngest always train on their own.",
          },
          {
            title: "More than technique",
            text: "The programme works on focus, coordination, teamwork and confidence, with Brazilian jiu-jitsu as its base.",
          },
        ]}
        title="What children learn"
      />
      <TopicPrices
        intro="Kids’ memberships are paid by the term."
        rows={rowsFor("kids")}
        title="Prices for kids"
      />
    </TopicPage>
  );
}
