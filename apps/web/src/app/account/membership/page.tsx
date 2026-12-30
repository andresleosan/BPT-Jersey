"use client";

import Link from "next/link";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { PLAN_CATALOG, type ParticipantType, type PlanId } from "@bpt-jersey/domain/memberships";
import type { MembershipApplication } from "@bpt-jersey/domain/memberships/intro-conversion";
import type { CheckoutMethod, OnlineCheckoutMethod } from "@bpt-jersey/domain/payments";
import { PaymentMethodPicker } from "../../../components/payments/payment-method-picker";
import {
  OnlinePayButton,
  OnlinePaymentStatus,
  paymentReturnId,
} from "../../../components/payments/online-payment";
import { startOnlinePayment } from "../../../lib/payment-client";

import { ClientAuthGate, ClientAuthProvider, useClientSession } from "../../../lib/client-auth";
import { loadAccountPeople } from "../../../lib/account-people";
import {
  listAvailableMembershipPlans,
  listClientMemberships,
  type AvailableMembershipPlan,
  type ClientMembership,
} from "../../../lib/membership-client";
import { participantBand } from "../../../lib/participant-band";
import { getTrialAccess } from "../../../lib/schedule-client";
import {
  getIntroMembershipContext,
  submitIntroMembershipApplication,
  uploadIntroMembershipProof,
  type IntroMembershipContext,
} from "../../../lib/intro-conversion-client";
import type { TrialAccessView } from "@bpt-jersey/domain/memberships/trial-access";
import { describePlanAccess, formatPlanPrice } from "../../../lib/plan-copy";
import { EnrolmentBankDetails } from "../../enrol/payment-instructions";

import "./membership.css";

type Subject = Readonly<{
  studentId: string;
  displayName: string;
  trainingCenter: "Town" | "West";
  participantType: ParticipantType;
}>;

type Workspace = Readonly<{
  plans: readonly AvailableMembershipPlan[];
  memberships: readonly ClientMembership[];
  subjects: readonly Subject[];
  /** The account has its own student link, so "Train yourself" is not offered. */
  hasSelf: boolean;
  context: IntroMembershipContext;
}>;

const statusLabels: Readonly<Record<ClientMembership["status"], string>> = {
  trial: "Trial",
  active: "Active",
  paused: "Paused",
  overdue: "Payment due",
  cancelled: "Ended",
};

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-GB");
const planName = (planId: PlanId) =>
  PLAN_CATALOG.find((plan) => plan.planId === planId)?.displayName ?? planId;

/**
 * Choose, change or renew a plan. Payment is the registration's own: a bank transfer with its
 * reference and screenshot, which the academy checks before the plan starts. Pay as you go needs
 * no transfer. The server re-checks eligibility, one open request per member, and the evidence.
 */
function MembershipContent() {
  const [paymentMethod, setPaymentMethod] = useState<CheckoutMethod>("bank_transfer");
  const { session } = useClientSession();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [selectedPlanId, setSelectedPlanId] = useState<PlanId | "">("");
  const [reference, setReference] = useState("");
  const [proof, setProof] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [trial, setTrial] = useState<TrialAccessView>();
  const [notice, setNotice] = useState<Readonly<{ kind: "success" | "error"; text: string }>>();
  const paymentHeading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    if (!session) return;
    setState("loading");
    setNotice(undefined);
    try {
      // "For whom" is the account's own profile list (A3): "You" when the account trains, then
      // the children. Each source is only asked for when a profile of its kind exists.
      const subjectsPromise = loadAccountPeople().then((people) => ({
        hasSelf: people.some((person) => person.via === "self"),
        subjects: people.map((person): Subject => ({
          studentId: person.studentId,
          displayName: person.via === "self" ? "You" : person.fullName,
          trainingCenter: person.trainingCenter,
          participantType: person.dateOfBirth
            ? participantBand(person.dateOfBirth)
            : ("adult" as const),
        })),
      }));
      const [plans, memberships, { subjects, hasSelf }, context] = await Promise.all([
        listAvailableMembershipPlans(),
        listClientMemberships(),
        subjectsPromise,
        getIntroMembershipContext(),
      ]);
      const next = Object.freeze({ plans, memberships, subjects, hasSelf, context });
      setWorkspace(next);
      setSelectedStudentId((current) =>
        next.subjects.some((subject) => subject.studentId === current)
          ? current
          : (context.applications.find((item) => item.applicationId === paymentReturnId())
              ?.studentId ??
            next.subjects[0]?.studentId ??
            ""),
      );
      setState("ready");
    } catch {
      setWorkspace(undefined);
      setState("error");
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  const subject = workspace?.subjects.find((item) => item.studentId === selectedStudentId);
  const current = workspace?.memberships.find(
    (membership) => membership.studentId === selectedStudentId && membership.status !== "cancelled",
  );
  const applications: readonly MembershipApplication[] =
    workspace?.context.applications.filter((item) => item.studentId === selectedStudentId) ?? [];
  const pending = applications.find((item) => item.status === "pending_review");
  const returned = applications.find(
    (item) => item.status === "needs_correction" || item.status === "rejected",
  );
  // An attended Intro Class leaves a conversion; applying through it closes the intro funnel too.
  const conversion = workspace?.context.conversions.find(
    (item) => item.studentId === selectedStudentId && item.status === "ready",
  );
  const plans = useMemo(
    () =>
      subject === undefined
        ? []
        : (workspace?.plans.filter((plan) =>
            plan.eligibleParticipantTypes.includes(subject.participantType),
          ) ?? []),
    [subject, workspace?.plans],
  );
  const selectedPlan = plans.find((plan) => plan.planId === selectedPlanId);
  const perSession = selectedPlan?.billingPeriod === "per-session";

  // Only a member without a plan can still be on the free trial.
  useEffect(() => {
    setTrial(undefined);
    if (selectedStudentId === "" || current) return;
    let active = true;
    void getTrialAccess(selectedStudentId)
      .then((value) => {
        if (active && value) setTrial(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [selectedStudentId, current]);

  useEffect(() => {
    setSelectedPlanId("");
    setReference("");
    setProof(undefined);
  }, [selectedStudentId]);

  function choosePlan(planId: PlanId): void {
    setSelectedPlanId(planId);
    setNotice(undefined);
    // Move to the payment step the choice just opened.
    requestAnimationFrame(() => {
      paymentHeading.current?.focus();
      paymentHeading.current?.scrollIntoView({ block: "start" });
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!perSession && paymentMethod !== "bank_transfer") return;
    await send();
  }

  /** With `payOnline` the request is saved first, then the member goes to the payment page. */
  async function send(payOnline?: OnlineCheckoutMethod): Promise<void> {
    if (!workspace || !subject || !selectedPlan || busy || pending) return;
    if (!perSession && !payOnline && (!proof || reference.trim().length < 2)) {
      setNotice({
        kind: "error",
        text: "Add the transfer reference and a PNG or JPEG screenshot before sending.",
      });
      return;
    }
    setBusy(true);
    setNotice(undefined);
    try {
      const requestId = crypto.randomUUID();
      const proofId =
        perSession || payOnline ? null : await uploadIntroMembershipProof(requestId, proof!);
      const saved = await submitIntroMembershipApplication({
        requestId,
        conversionId: conversion?.conversionId ?? null,
        studentId: subject.studentId,
        site: selectedPlan.classSites.includes(subject.trainingCenter)
          ? subject.trainingCenter
          : selectedPlan.classSites[0]!,
        planId: selectedPlan.planId,
        proofId,
        bankReference: perSession || payOnline ? null : reference.trim(),
        ...(payOnline ? { payOnline: true as const } : {}),
      });
      // If the payment page cannot open, the saved request below keeps its own Pay button.
      if (payOnline)
        await startOnlinePayment(saved.applicationId, payOnline).catch(() => undefined);
      setWorkspace({
        ...workspace,
        context: {
          ...workspace.context,
          applications: [saved, ...workspace.context.applications],
        },
      });
      setSelectedPlanId("");
      setReference("");
      setProof(undefined);
      setNotice({
        kind: "success",
        text: payOnline
          ? "Your request is saved. Your plan starts once it is paid and the academy confirms it."
          : "Sent. The academy will check it and your plan starts once they confirm.",
      });
    } catch (error) {
      setNotice({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "The request could not be sent. Check the details and try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  const liveRenewal = current !== undefined;
  return (
    <main className="client-destination client-membership-page" aria-labelledby="membership-title">
      <Link className="client-membership-back" href="/account">
        <span aria-hidden="true">&larr;</span> Back to calendar
      </Link>
      <p className="account-eyebrow">BPT Jersey / Membership</p>
      <h1 id="membership-title">Your plan</h1>
      <p className="client-destination-intro">
        Choose a plan, change it or renew it. Pay online or by bank transfer and the academy
        confirms it, just like registration.
      </p>

      {state === "loading" ? (
        <div className="client-membership-skeleton" aria-busy="true" aria-label="Loading plans">
          <div />
          <div />
          <div />
        </div>
      ) : null}
      {state === "error" ? (
        <section className="client-membership-state" role="alert">
          <h2>Plans are unavailable</h2>
          <p>We could not load your plan. Please try again.</p>
          <button className="button button-secondary" onClick={() => void load()} type="button">
            Try again
          </button>
        </section>
      ) : null}

      {state === "ready" && workspace ? (
        workspace.subjects.length === 0 ? (
          <section className="client-membership-state">
            <h2>No member on this account</h2>
            <p>Add a child or train yourself below.</p>
          </section>
        ) : (
          <>
            <fieldset className="client-membership-people">
              <legend>Plan for</legend>
              {workspace.subjects.map((item) => (
                <label className="client-membership-person" key={item.studentId}>
                  <input
                    checked={selectedStudentId === item.studentId}
                    name="membership-student"
                    onChange={() => {
                      setSelectedStudentId(item.studentId);
                      setNotice(undefined);
                    }}
                    type="radio"
                    value={item.studentId}
                  />
                  {item.displayName}
                </label>
              ))}
            </fieldset>

            <section className="client-current-membership" aria-labelledby="current-plan-title">
              <h2 id="current-plan-title">{current ? planName(current.planId) : "No plan yet"}</h2>
              {current ? (
                <p className="client-current-line">
                  <strong>{statusLabels[current.status]}</strong>
                  {current.endsAt
                    ? ` · expires ${dateLabel(current.endsAt)}`
                    : ` · since ${dateLabel(current.startsAt)}`}
                </p>
              ) : trial ? (
                <p className="client-current-line">
                  {trial.status !== "active"
                    ? "Your free trial has ended. Choose a plan to keep training."
                    : trial.attendedCount > 0
                      ? `You've had your first class. Choose a plan below to keep training after your trial (${Math.max(0, trial.allowance - trial.attendedCount - trial.futureBookings)} free class left · ends ${dateLabel(trial.expiresAt)}).`
                      : trial.allowance - trial.attendedCount - trial.futureBookings > 0
                        ? `Free trial · ${trial.allowance - trial.attendedCount - trial.futureBookings} of ${trial.allowance} classes left · ends ${dateLabel(trial.expiresAt)}`
                        : "Your free classes are booked. Choose a plan to keep training after them."}
                </p>
              ) : (
                <p className="client-current-line">
                  Choose a plan below to book classes beyond your free trial classes.
                </p>
              )}
              {pending ? (
                <p className="client-plan-band client-plan-band-waiting" role="status">
                  Waiting for the academy: {pending.planName}, sent {dateLabel(pending.createdAt)}.
                  You can send another request once they reply.
                </p>
              ) : returned && returned.updatedAt > (current?.startsAt ?? "") ? (
                <p className="client-plan-band client-plan-band-returned" role="status">
                  {returned.status === "rejected"
                    ? "The academy did not approve your last request"
                    : "The academy asked you to change your last request"}
                  {returned.decisionReason ? `: ${returned.decisionReason}` : "."}
                </p>
              ) : null}
              {pending && pending.billingPeriod !== "per-session" && !pending.proofId ? (
                <OnlinePaymentStatus
                  amountMinor={pending.priceMinor}
                  key={pending.applicationId}
                  recordId={pending.applicationId}
                />
              ) : null}
            </section>

            <section className="client-plan-list" aria-labelledby="available-plans-title">
              <h2 id="available-plans-title">{current ? "Change or renew" : "Choose a plan"}</h2>
              {plans.length === 0 ? (
                <p>No plan is open to this member right now. Please contact the academy.</p>
              ) : (
                <>
                  <fieldset className="client-plan-grid" disabled={busy || pending !== undefined}>
                    <legend className="visually-hidden">Plans</legend>
                    {plans.map((plan) => {
                      const isCurrent = current?.planId === plan.planId;
                      // Billing opens Pay as you go only as a new subscription.
                      const blocked = plan.billingPeriod === "per-session" && liveRenewal;
                      return (
                        <label
                          className={`client-plan-card${isCurrent ? " client-plan-card-current" : ""}`}
                          key={plan.planId}
                        >
                          <input
                            checked={selectedPlanId === plan.planId}
                            disabled={blocked}
                            name="plan"
                            onChange={() => choosePlan(plan.planId)}
                            type="radio"
                            value={plan.planId}
                          />
                          {isCurrent ? <span className="client-plan-tag">Your plan</span> : null}
                          <span className="client-plan-name">{plan.displayName}</span>
                          <strong className="client-plan-price">{formatPlanPrice(plan)}</strong>
                          <span className="client-plan-access">{describePlanAccess(plan)}</span>
                          {blocked ? (
                            <span className="client-plan-access">
                              Ask the academy to move you to Pay as you go.
                            </span>
                          ) : null}
                        </label>
                      );
                    })}
                  </fieldset>
                  {plans.some(
                    (plan) =>
                      plan.classSites.some((site) => site === subject?.trainingCenter) &&
                      plan.weeklyClassLimit !== null &&
                      plan.openMatSites.length > 0,
                  ) ? (
                    <p className="client-destination-intro">
                      Open mats don&apos;t count towards your weekly classes.
                    </p>
                  ) : null}
                </>
              )}
            </section>

            {selectedPlan && !pending ? (
              <form
                className="client-trial-form client-plan-payment"
                onSubmit={(event) => void submit(event)}
              >
                <h2 ref={paymentHeading} tabIndex={-1}>
                  {perSession ? "Confirm" : "Pay for"} {selectedPlan.displayName}
                </h2>
                {perSession ? (
                  <p>
                    No payment now. You pay for each class when you book it, online, by bank
                    transfer or at the academy.
                  </p>
                ) : (
                  <>
                    <PaymentMethodPicker
                      value={paymentMethod}
                      onChange={setPaymentMethod}
                      disabled={busy}
                    />
                    {paymentMethod !== "bank_transfer" ? (
                      <OnlinePayButton
                        key={paymentMethod}
                        method={paymentMethod}
                        amountMinor={selectedPlan.priceMinor}
                        disabled={busy}
                        onPay={() => send(paymentMethod)}
                      />
                    ) : (
                      <fieldset className="client-plan-transfer" disabled={busy}>
                        <legend className="visually-hidden">Bank transfer evidence</legend>
                        <EnrolmentBankDetails
                          details={
                            workspace.context.instructions && {
                              ...workspace.context.instructions,
                              acceptsCash: false,
                            }
                          }
                          error={false}
                          onRetry={() => void load()}
                        />
                        <p className="client-plan-total">
                          Transfer total{" "}
                          <strong>£{(selectedPlan.priceMinor / 100).toFixed(2)}</strong>
                        </p>
                        <label htmlFor="plan-reference">Transfer reference</label>
                        <input
                          id="plan-reference"
                          maxLength={120}
                          onChange={(event) => setReference(event.target.value)}
                          value={reference}
                        />
                        <label htmlFor="plan-proof">
                          Payment screenshot (PNG or JPEG, up to 2 MB)
                        </label>
                        <input
                          accept="image/png,image/jpeg"
                          id="plan-proof"
                          onChange={(event) => setProof(event.target.files?.[0])}
                          type="file"
                        />
                        <p>
                          Only academy administrators see your screenshot.
                          {current
                            ? " Your new period starts when they confirm the transfer."
                            : " Your plan starts when they confirm the transfer."}
                        </p>
                      </fieldset>
                    )}
                  </>
                )}
                <div className="client-trial-actions">
                  {perSession || paymentMethod === "bank_transfer" ? (
                    <button className="button button-primary" disabled={busy} type="submit">
                      {busy ? "Sending..." : "Send to the academy"}
                    </button>
                  ) : null}
                  <button
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => setSelectedPlanId("")}
                    type="button"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}
          </>
        )
      ) : null}
      {state === "ready" && workspace ? (
        <section className="client-plan-people" aria-labelledby="plan-people-title">
          <h2 id="plan-people-title">Add someone</h2>
          <div className="client-plan-people-actions">
            <Link className="client-plan-people-card" href="/enrol?for=child">
              <strong>Add a child</strong>
              <span>Register a child under 18 on your account, with their plan and waiver.</span>
            </Link>
            {workspace.hasSelf ? null : (
              <>
                <Link className="client-plan-people-card" href="/enrol?for=self">
                  <strong>Train yourself</strong>
                  <span>Join as a member on this account, with your own plan.</span>
                </Link>
                <Link className="client-plan-people-card" href="/enrol?for=both">
                  <strong>Me and a child</strong>
                  <span>Join yourself and register a child in one request.</span>
                </Link>
              </>
            )}
          </div>
        </section>
      ) : null}
      {notice ? (
        <p
          className={`client-membership-notice client-membership-notice-${notice.kind}`}
          role={notice.kind === "error" ? "alert" : "status"}
        >
          {notice.text}
        </p>
      ) : null}
    </main>
  );
}

export default function ClientMembershipPage() {
  return (
    <ClientAuthProvider>
      <ClientAuthGate allow={["guardian", "adultStudent"]} returnPath="/account/membership">
        <MembershipContent />
      </ClientAuthGate>
    </ClientAuthProvider>
  );
}
