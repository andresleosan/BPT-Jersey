import type { PlanDraft } from "@bpt-jersey/domain/memberships";

import { describePlanAccess, publicPlanGroups } from "../../lib/plan-copy";

export type Row = Readonly<{
  key: string;
  title: string;
  /** What the plan buys, for the pages where every row is the same audience. */
  classes: string;
  lines: readonly string[];
  amount: string;
  per: string;
}>;

const per = { "per-session": "a class", monthly: "a month", term: "a term" } as const;
export const pounds = (minor: number) =>
  minor % 100 === 0
    ? `£${minor / 100}`
    : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(minor / 100);
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const planRow = (plan: PlanDraft): Row => ({
  key: plan.planId,
  title: plan.classSites.join(" and "),
  classes:
    plan.billingPeriod === "per-session"
      ? "One class"
      : plan.weeklyClassLimit === null
        ? "Unlimited classes"
        : `${plan.weeklyClassLimit} class${plan.weeklyClassLimit === 1 ? "" : "es"} a week`,
  lines: describePlanAccess(plan).split(" · ").map(sentence),
  amount: pounds(plan.priceMinor),
  per: per[plan.billingPeriod],
});

// Town, West, West by the class, then the plan that covers both; publicPlanGroups drops office-only plans.
const plans = publicPlanGroups()
  .flatMap((group) => group.plans)
  .sort(
    (a, b) =>
      a.classSites.length - b.classSites.length ||
      (a.classSites[0] ?? "").localeCompare(b.classSites[0] ?? "") ||
      Number(a.billingPeriod === "per-session") - Number(b.billingPeriod === "per-session"),
  );
export const rowsFor = (type: "adult" | "teens" | "kids") =>
  plans.filter((plan) => plan.eligibleParticipantTypes.includes(type)).map(planRow);

/** "£65" for a plan of the catalogue, so no price is ever typed into a sentence. */
export const planPrice = (planId: PlanDraft["planId"]) =>
  pounds(plans.find((plan) => plan.planId === planId)!.priceMinor);
