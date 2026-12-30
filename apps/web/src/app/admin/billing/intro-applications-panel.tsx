"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MembershipApplication, MembershipApplicationDecision } from "@bpt-jersey/domain";
import {
  getIntroMembershipProofUrl,
  listIntroMembershipApplications,
  reviewIntroMembershipApplication,
} from "../../../lib/intro-conversion-client";
import { formatMoney } from "./billing-format";

export function IntroApplicationsPanel({ reloadToken = 0 }: { reloadToken?: number }) {
  const [items, setItems] = useState<readonly MembershipApplication[]>([]);
  const [paidOnline, setPaidOnline] = useState<readonly string[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [saved, setSaved] = useState<string>();
  const generation = useRef(0);
  const load = useCallback(async () => {
    const id = ++generation.current;
    setState("loading");
    try {
      const { applications: rows, paidOnline: paid = [] } = await listIntroMembershipApplications();
      if (id !== generation.current) return;
      setPaidOnline(paid);
      setItems(rows.filter((item) => item.status === "pending_review"));
      setState("ready");
    } catch {
      if (id === generation.current) setState("error");
    }
  }, []);
  useEffect(() => {
    setSaved(undefined);
    void load();
    return () => {
      generation.current++;
    };
  }, [load, reloadToken]);

  return (
    <section
      className="admin-surface intro-applications"
      aria-labelledby="intro-applications-title"
    >
      <div className="enrolment-queue-heading">
        <h3 id="intro-applications-title">Membership requests</h3>
        <button
          className="staff-secondary-button"
          type="button"
          disabled={state === "loading"}
          onClick={() => {
            setSaved(undefined);
            void load();
          }}
        >
          Refresh memberships
        </button>
      </div>
      {saved ? <p role="status">{saved}</p> : null}
      {state === "loading" ? <p role="status">Loading applications...</p> : null}
      {state === "error" ? (
        <p role="alert">
          Membership requests could not be loaded. Refresh memberships to try again.
        </p>
      ) : null}
      {state === "ready" && items.length === 0 ? <p>No membership requests are waiting.</p> : null}
      {state === "ready"
        ? items.map((item) => (
            <ApplicationRow
              key={item.applicationId}
              item={item}
              paidOnline={paidOnline.includes(item.applicationId)}
              onSaved={(message) => {
                setSaved(message);
                void load();
              }}
            />
          ))
        : null}
    </section>
  );
}

function ApplicationRow({
  item,
  paidOnline,
  onSaved,
}: {
  item: MembershipApplication;
  /** CityPay confirmed the money for this request. */
  paidOnline: boolean;
  onSaved: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [link, setLink] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [evidenceError, setEvidenceError] = useState(false);
  const [separate, setSeparate] = useState<"none" | "check" | "confirmed">("none");
  const payAtClass = item.billingPeriod === "per-session";
  const online = !payAtClass && !item.proofId && !item.bankReference;
  const missing = !payAtClass && !paidOnline && (!item.proofId || !item.bankReference);
  const title = item.studentName ? item.studentName + " · " + item.planName : item.planName;

  async function evidence() {
    setBusy(true);
    setEvidenceError(false);
    try {
      const result = await getIntroMembershipProofUrl(item.applicationId);
      setLink(result.url);
    } catch {
      setEvidenceError(true);
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision: MembershipApplicationDecision["decision"]) {
    if (busy) return;
    if (decision === "approve") {
      if (missing || separate === "check") return;
      const prompt = payAtClass
        ? "Approve " + title + " (pay per class)?"
        : "Approve " +
          title +
          " and record " +
          formatMoney(item.priceMinor) +
          (separate === "confirmed" ? " as a separate transfer?" : " paid?");
      if (!window.confirm(prompt)) return;
    } else if (reason.trim().length < 2) return;
    setBusy(true);
    setFailure(undefined);
    const base = { applicationId: item.applicationId, expectedRevision: item.revision };
    try {
      await reviewIntroMembershipApplication(
        decision === "approve"
          ? {
              ...base,
              decision,
              occurredAt: new Date().toISOString(),
              ...(separate === "confirmed" ? { confirmSeparateTransfer: true as const } : {}),
            }
          : { ...base, decision, reason: reason.trim() },
      );
      onSaved(
        title +
          " · " +
          (decision === "approve"
            ? "Approved"
            : decision === "reject"
              ? "Rejected"
              : "Correction requested"),
      );
    } catch (error) {
      setSeparate(
        error instanceof Error && "reason" in error && error.reason === "reference_reused"
          ? "check"
          : "none",
      );
      setFailure(
        error instanceof Error
          ? error.message
          : "Refresh requests to check whether the decision was saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="intro-application-row">
      <div>
        <strong>{title}</strong>
        <span>
          {item.conversionId === null ? "Plan request from the account" : "After the Intro Class"}
        </span>
        <span>
          {item.site} · {formatMoney(item.priceMinor)} ·{" "}
          {payAtClass
            ? "Pay as you go — no transfer"
            : paidOnline
              ? "Paid online with CityPay"
              : item.bankReference}
        </span>
        {missing ? (
          online ? (
            <p role="status">Online payment not completed yet. Approve once CityPay confirms it.</p>
          ) : (
            <p role="alert">Payment evidence or reference missing. Request a correction.</p>
          )
        ) : null}
        {paidOnline ? (
          <p>If you reject this request, refund the payment in CityPay first.</p>
        ) : null}
        {evidenceError ? (
          <p role="alert">
            Payment evidence could not be opened. Try again or request a correction.
          </p>
        ) : null}
        {failure ? <p role="alert">{failure}</p> : null}
      </div>
      <div className="intro-application-actions">
        {!payAtClass && item.proofId ? (
          <>
            {link ? (
              <a href={link} target="_blank" rel="noreferrer">
                Open payment evidence
              </a>
            ) : null}
            <button
              className="staff-secondary-button"
              type="button"
              disabled={busy}
              onClick={() => void evidence()}
            >
              {link ? "Refresh evidence link" : "View evidence"}
            </button>
          </>
        ) : null}
        {separate !== "none" ? (
          <label className="transfer-check">
            <input
              type="checkbox"
              disabled={busy}
              checked={separate === "confirmed"}
              onChange={(event) => setSeparate(event.target.checked ? "confirmed" : "check")}
            />
            I checked the bank statement and evidence. This is a separate transfer.
          </label>
        ) : null}
        <button
          className="staff-primary-button"
          type="button"
          disabled={busy || missing || separate === "check"}
          onClick={() => void decide("approve")}
        >
          Approve
        </button>
        <label className="shop-admin-field">
          Review reason
          <input
            value={reason}
            maxLength={500}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <button
          className="staff-secondary-button"
          type="button"
          disabled={busy || reason.trim().length < 2}
          onClick={() => void decide("needs_correction")}
        >
          Request correction
        </button>
        <button
          className="staff-secondary-button"
          type="button"
          disabled={busy || reason.trim().length < 2}
          onClick={() => void decide("reject")}
        >
          Reject
        </button>
      </div>
    </article>
  );
}
