import {
  enrolmentTrialAllowance,
  getEnrolmentPlans,
  trialPlanChoice,
  type EnrolmentLevelDeclaration,
  type EnrolmentPlanChoice,
} from "@bpt-jersey/domain/members/enrolment-requests";
import type { Site } from "@bpt-jersey/domain/memberships";
import { describePlanAccess, formatPlanPrice, unreleasedPlanIds } from "../../lib/plan-copy";

export function EnrolmentPlanChoices({
  id,
  fullName,
  dateOfBirth,
  trainingCenter,
  effectiveDate,
  selectedPlan,
  declaration,
  age,
  disabled,
  onChange,
}: Readonly<{
  id: string;
  fullName: string;
  dateOfBirth: string;
  trainingCenter: Site;
  effectiveDate: string;
  selectedPlan: EnrolmentPlanChoice | "";
  declaration: EnrolmentLevelDeclaration;
  age: number;
  disabled: boolean;
  onChange: (plan: EnrolmentPlanChoice) => void;
}>) {
  const plans = getEnrolmentPlans(dateOfBirth, trainingCenter, effectiveDate).filter(
    (plan) => !unreleasedPlanIds.includes(plan.planId),
  );
  const recommended =
    plans.find((plan) => plan.classSites.length === 1 && plan.billingPeriod !== "per-session") ??
    plans[0];
  // Adults book Free Trial classes (beginners at Town), while kids and teens join the classes of
  // their age group. The count comes from the domain allowance.
  const trialClasses = enrolmentTrialAllowance(declaration.experience);
  const trialAccess =
    age >= 16
      ? `${trialClasses} Free Trial ${trialClasses === 1 ? "class" : "classes"} at ${trainingCenter}`
      : `${trialClasses} free ${trialClasses === 1 ? "class" : "classes"} at ${trainingCenter}`;
  return (
    <fieldset className="enrol-plan-choices" disabled={disabled}>
      <legend>
        {fullName.trim()} · {trainingCenter}
      </legend>
      {/*
        The free trial comes first and is the choice nobody has to make: somebody who has never
        trained finds their own option at the top instead of guessing at a plan. The experience
        answered in the details only decides how many free classes are offered and where — the
        office confirms the level.
      */}
      <label className="enrol-plan-option">
        <input
          type="radio"
          name={`enrol-plan-${id}`}
          value={trialPlanChoice}
          checked={selectedPlan === trialPlanChoice}
          onChange={() => onChange(trialPlanChoice)}
          aria-describedby={`enrol-plan-${id}-trial-access`}
        />
        <span>
          <strong>Free Trial</strong>
          <span className="enrol-plan-access" id={`enrol-plan-${id}-trial-access`}>
            {trialAccess}
          </span>
        </span>
      </label>
      {plans.length === 0 ? (
        <p role="alert">
          No plans are available for these details. Go back and check the date of birth and training
          centre.
        </p>
      ) : (
        plans.map((plan) => (
          <label className="enrol-plan-option" key={plan.planId}>
            <input
              type="radio"
              name={`enrol-plan-${id}`}
              value={plan.planId}
              checked={selectedPlan === plan.planId}
              onChange={() => onChange(plan.planId)}
              aria-describedby={`enrol-plan-${id}-${plan.planId}-access`}
            />
            <span>
              <strong>{plan.displayName}</strong>
              {plan.planId === recommended?.planId ? (
                <span className="enrol-plan-access">
                  Suggested for your age group and {trainingCenter} training centre
                </span>
              ) : null}
              <span className="enrol-plan-access" id={`enrol-plan-${id}-${plan.planId}-access`}>
                {describePlanAccess(plan)}
              </span>
              <span className="enrol-plan-price">{formatPlanPrice(plan)}</span>
              {plan.billingPeriod === "per-session" ? (
                <span className="enrol-plan-access">
                  No payment or screenshot required at registration. Pay when you attend.
                </span>
              ) : null}
            </span>
          </label>
        ))
      )}
    </fieldset>
  );
}
