import type { Metadata } from "next";

import { LandingCourses } from "../landing/landing-courses";
import { CoachRow } from "../landing/landing-coaches";
import { planPrice } from "../landing/plans";
import type { Question } from "../landing/questions";
import { landingClasses } from "../landing/schedule";
import { ClassTimes, Passages, TopicPage } from "../landing/topic-page";
import { publicPage } from "../site-metadata";

export const metadata: Metadata = publicPage({
  path: "/self-defence",
  title: "Self-Defence Classes and Courses in Jersey",
  description:
    "Self-defence classes in St Helier, Jersey: women’s only and short courses, weekly jiu-jitsu and MMA. Your first class is free.",
});

const classes = landingClasses.filter(
  (entry) => entry.level === "Adults" && ["No-Gi", "MMA"].includes(entry.discipline),
);

const questions: readonly Question[] = [
  {
    question: "Do I need a membership to join a course?",
    answer:
      "No. Each course has its own dates and its own price, and a regular membership is not required.",
  },
  {
    question: "Are there self-defence courses for women?",
    answer:
      "Yes. The academy runs women’s only self-defence courses at Town. When one is open, its dates, ages and price are in the list on this page.",
  },
  {
    question: "Can children learn self-defence?",
    answer:
      "Yes. The kids’ programme takes children from 3 years old and is based on Brazilian jiu-jitsu, in groups by age.",
    link: { href: "/kids-jiu-jitsu", label: "Kids’ jiu-jitsu classes" },
  },
  {
    question: "Should I take a course or a weekly class?",
    answer: `A course covers one subject over a few set dates. Weekly classes go further and start at ${planPrice("town-adult-2x")} a month, after your free class.`,
    link: { href: "/beginners-jiu-jitsu", label: "Jiu-jitsu for beginners" },
  },
];

export default function SelfDefencePage() {
  return (
    <TopicPage
      path="/self-defence"
      closing={{
        title: "Start with one class",
        text: "Meet the coaches, try it, and choose a course or a weekly class after that.",
      }}
      facts={[
        { name: "Two ways in", value: "Course or class" },
        { name: "Courses", value: "A few set dates, no membership" },
        { name: "Weekly classes", value: `From ${planPrice("town-adult-2x")} a month` },
        { name: "Where", value: "Town, Library Place, St Helier" },
        { name: "First class", value: "Free" },
      ]}
      lead="BPT Jersey teaches self-defence through Brazilian jiu-jitsu: how to keep your balance, get out of a hold and control someone without hitting them. Take a short course or train every week."
      questions={questions}
      questionsTitle="Before you choose"
      title="Self-defence classes in Jersey"
    >
      <section aria-labelledby="courses-title" className="courses" id="courses">
        <h2 data-r="rise" id="courses-title">
          Courses open now
        </h2>
        <LandingCourses />
      </section>
      <Passages
        passages={[
          {
            title: "Women’s only courses",
            text: "The academy runs women’s only self-defence courses at Town, in St Helier. They have a few set dates and you do not need a membership. When one is open, its dates, ages, coach and price are in the list on this page.",
          },
          {
            title: "Holds before strikes",
            text: "Jiu-jitsu trains what to do when somebody grabs you: posture, distance, getting free and getting back to your feet.",
          },
          {
            title: "Practised with a partner",
            text: "You repeat each technique with another person who gives a little more resistance each time, under a coach.",
          },
          {
            title: "Striking, if you want it",
            text: "The adult MMA class mixes martial arts, standing and on the ground, and is the next step for those who want both.",
          },
        ]}
        title="Why jiu-jitsu works for self-defence"
      />
      <ClassTimes
        by="discipline"
        classes={classes}
        intro="No-Gi is trained in a rashguard and shorts. MMA adds striking."
        title="Weekly classes"
      />
      <CoachRow />
    </TopicPage>
  );
}
