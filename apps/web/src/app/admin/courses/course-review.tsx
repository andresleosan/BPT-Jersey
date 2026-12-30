"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  awaitsCourseApproval,
  type CourseEnrolment,
  type CoursePage,
  type CoursePaymentIncident,
  type CourseRefund,
} from "@bpt-jersey/domain/courses";
import { courseApi, courseError } from "../../../lib/courses/course-client";
import { courseDate, courseMoney, coursePrice } from "../../../lib/courses/course-public-client";
import { useCourseAction } from "../../../lib/courses/use-course-action";
import { CourseLoading } from "../../courses/course-ui";
import { CourseStatus } from "../../courses/course-status";
type Detail = Awaited<ReturnType<typeof courseApi.detail>>;
export function CourseReview({
  enrolmentId,
  onChanged,
  onClose,
}: {
  enrolmentId: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [proof, setProof] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [duplicate, setDuplicate] = useState(false);
  // History can be loading (undefined) or unavailable (null) without blocking the decision.
  const [incidents, setIncidents] = useState<CoursePage<CoursePaymentIncident> | null>();
  const [refunds, setRefunds] = useState<CoursePage<CourseRefund> | null>();
  const unavailable = [incidents === null && "payment incidents", refunds === null && "refunds"]
    .filter(Boolean)
    .join(" and ");
  const action = useCourseAction();
  const draftRefundId = useRef(crypto.randomUUID());
  const loadGeneration = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++loadGeneration.current;
    setError("");
    setIncidents(undefined);
    setRefunds(undefined);
    void courseApi
      .incidents({ enrolmentId })
      .catch(() => null)
      .then((page) => {
        if (ticket === loadGeneration.current) setIncidents(page);
      });
    void courseApi
      .refunds({ enrolmentId })
      .catch(() => null)
      .then((page) => {
        if (ticket === loadGeneration.current) setRefunds(page);
      });
    try {
      const request = await courseApi.detail({ enrolmentId });
      if (ticket === loadGeneration.current) setDetail(request);
    } catch (e) {
      if (ticket !== loadGeneration.current) return;
      setDetail(null);
      setError(courseError(e));
    }
  }, [enrolmentId]);
  useEffect(() => {
    setDetail(null);
    setProof(null);
    setError("");
    void refresh();
    return () => {
      loadGeneration.current++;
    };
  }, [refresh]);
  async function decide(kind: "approve" | "reject" | "correction" | "withdraw" | "keep") {
    if (!detail) return;
    const input = { enrolmentId, expectedRevision: detail.enrolment.revision };
    const result = await action.run(
      JSON.stringify({ kind, ...input, reason, duplicate }),
      (requestId) =>
        kind === "approve"
          ? courseApi.approve({ ...input, requestId, acknowledgeDuplicate: duplicate })
          : kind === "withdraw" || kind === "keep"
            ? courseApi.decideWithdrawal({
                ...input,
                requestId,
                approve: kind === "withdraw",
                reason,
              })
            : courseApi.review({ ...input, requestId, decision: kind, reason }),
      "Decision saved.",
    );
    if (result) {
      setDetail({ ...detail, enrolment: result });
      setReason("");
      setDuplicate(false);
      await refresh();
      onChanged();
    }
  }
  async function incidentDecision(incident: CoursePaymentIncident, received: boolean) {
    if (!detail || !reason.trim()) return;
    const input = {
      enrolmentId,
      expectedRevision: detail.enrolment.revision,
      incidentId: incident.incidentId,
      received,
      reason,
    };
    const result = await action.run(
      JSON.stringify(input),
      (requestId) => courseApi.resolveIncident({ ...input, requestId }),
      "Payment incident reviewed. No course access was added.",
    );
    if (result) {
      await refresh();
      onChanged();
    }
  }
  async function refund(form: HTMLFormElement) {
    if (!detail) return;
    const data = new FormData(form);
    const id = String(data.get("refundId") || draftRefundId.current);
    const input = {
      enrolmentId,
      expectedRevision: detail.enrolment.revision,
      refundId: id,
      amountMinor: Math.round(Number(data.get("amount")) * 100),
      reason: String(data.get("refundReason")),
      status: String(data.get("status")) as CourseRefund["status"],
      reference: data.get("reference") ? String(data.get("reference")) : null,
      occurredAt: data.get("occurredAt")
        ? new Date(String(data.get("occurredAt"))).toISOString()
        : null,
    };
    const result = await action.run(
      JSON.stringify(input),
      (requestId) => courseApi.refund({ ...input, requestId }),
      input.status === "recorded"
        ? "Manual refund recorded."
        : "Refund request saved. No bank payment has been made.",
    );
    if (result) {
      draftRefundId.current = crypto.randomUUID();
      form.reset();
      await refresh();
      onChanged();
    }
  }
  const feedback = (
    <>
      {action.message && (
        <p role="status" className="course-feedback">
          {action.message}
        </p>
      )}
      {action.error && (
        <p role="alert" className="course-error">
          {action.error}
        </p>
      )}
      {error && (
        <p role="alert" className="course-error">
          {error}
        </p>
      )}
    </>
  );
  if (!detail)
    return (
      <div className="course-panel">
        {feedback}
        {error ? (
          <button className="course-link" onClick={() => void refresh()}>
            Refresh request
          </button>
        ) : (
          <CourseLoading label="Loading enrolment" />
        )}
        <button className="course-link" onClick={onClose}>
          Close
        </button>
      </div>
    );
  const e: CourseEnrolment = detail.enrolment;
  return (
    <section className="course-panel course-review-panel" aria-label="Enrolment review">
      <div className="course-panel-heading">
        <h3>{detail.participant.fullName}</h3>
        <button className="course-link" onClick={onClose}>
          Back to requests
        </button>
        <button className="course-link" onClick={() => void refresh()}>
          Refresh request
        </button>
      </div>
      <p>{detail.courseTitle}</p>
      {unavailable && (
        <p role="status" className="course-notice">
          Could not load {unavailable}. Select Refresh request to try again.
        </p>
      )}
      {feedback}
      <dl className="course-facts">
        <div>
          <dt>Status</dt>
          <dd>
            <CourseStatus status={e.status} noPayment={e.priceMinor === 0} />
          </dd>
        </div>
        <div>
          <dt>Course price</dt>
          <dd>{coursePrice(e)}</dd>
        </div>
        <div>
          <dt>Date of birth</dt>
          <dd>{detail.participant.dateOfBirth || "Not available"}</dd>
        </div>
        <div>
          <dt>Payment reference</dt>
          <dd>{e.reference || "Not submitted"}</dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd>{courseMoney(e.receivedMinor)}</dd>
        </div>
        <div>
          <dt>Refunded / pending</dt>
          <dd>
            {courseMoney(e.refundedMinor)} / {courseMoney(e.pendingRefundMinor)}
          </dd>
        </div>
      </dl>
      {e.decisionReason && <p className="course-notice">{e.decisionReason}</p>}
      {!e.proofId &&
        e.receivedMinor === 0 &&
        e.reference.startsWith("CityPay ") &&
        ["rejected", "cancelled", "expired"].includes(e.status) && (
          <p role="status" className="course-notice">
            This place was paid online and closed without approval. Refund the payment in CityPay if
            you have not done so.
          </p>
        )}
      {e.proofId && (
        <button
          className="course-button secondary"
          onClick={() =>
            void courseApi
              .proof({ proofId: e.proofId! })
              .then((p) => setProof(p.url))
              .catch((err) => setError(courseError(err)))
          }
        >
          View payment screenshot
        </button>
      )}
      {proof && (
        <div>
          <p className="course-meta">Private link expires after one minute. Reopen if needed.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- 60-second signed private R2 URL on a static export (images.unoptimized) */}
          <img
            className="course-proof"
            src={proof}
            alt="Payment evidence submitted for this enrolment"
            referrerPolicy="no-referrer"
          />
          <button className="course-link" onClick={() => setProof(null)}>
            Hide screenshot
          </button>
        </div>
      )}
      <div className="course-decision">
        <h3>Review decision</h3>
        <p>
          {e.priceMinor === 0
            ? "There is no payment to check. Approval adds the remaining course sessions."
            : e.status === "review" && !e.proofId
              ? "Paid online and confirmed by CityPay. Approval adds the remaining course sessions. If you reject it, refund the payment in CityPay first."
              : "Check the participant and payment evidence. Approval adds the remaining course sessions."}
        </p>
        <label>
          Reason for correction, rejection, withdrawal or payment decision
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={1000}
          />
        </label>
        {awaitsCourseApproval(e) && (
          <>
            {e.proofId && (
              <label className="course-check">
                <input
                  type="checkbox"
                  checked={duplicate}
                  onChange={(event) => setDuplicate(event.target.checked)}
                />
                If a duplicate is reported, I have confirmed this transfer covers this participant.
              </label>
            )}
            <div className="course-actions">
              <button
                className="course-button"
                disabled={action.busy}
                onClick={() => void decide("approve")}
              >
                {action.busy
                  ? "Saving…"
                  : e.proofId
                    ? "Approve payment & enrolment"
                    : "Approve enrolment"}
              </button>
              {e.status === "review" && (
                <>
                  {e.proofId && (
                    <button
                      className="course-button secondary"
                      disabled={action.busy || !reason.trim()}
                      onClick={() => void decide("correction")}
                    >
                      Request correction
                    </button>
                  )}
                  <button
                    className="course-button secondary"
                    disabled={action.busy || !reason.trim()}
                    onClick={() => void decide("reject")}
                  >
                    Reject request
                  </button>
                </>
              )}
            </div>
          </>
        )}
        {e.status === "withdrawal_requested" && (
          <div className="course-actions">
            <button
              className="course-button"
              disabled={action.busy || !reason.trim()}
              onClick={() => void decide("withdraw")}
            >
              Confirm withdrawal
            </button>
            <button
              className="course-button secondary"
              disabled={action.busy || !reason.trim()}
              onClick={() => void decide("keep")}
            >
              Keep enrolment active
            </button>
          </div>
        )}
      </div>
      <details>
        <summary>Accepted cancellation terms</summary>
        <p className="course-prose">{e.acceptedTerms}</p>
        <p className="course-meta">
          {Number.isFinite(Date.parse(e.acceptedAt))
            ? `Accepted ${courseDate(e.acceptedAt)}`
            : "Acceptance date unavailable"}
        </p>
      </details>
      {!!incidents?.items.length && (
        <section>
          <h3>Payment incidents</h3>
          {incidents.items.map((i) => (
            <div key={i.incidentId} className="course-row">
              <div>
                <strong>{i.reason.replaceAll("_", " ")}</strong>
                <p>
                  {i.reference} · {i.state}
                </p>
                {i.resolution && <p>{i.resolution}</p>}
              </div>
              {i.state === "open" && (
                <div className="course-actions">
                  <button
                    className="course-button secondary"
                    disabled={action.busy || !reason.trim()}
                    onClick={() => void incidentDecision(i, true)}
                  >
                    Confirm payment received
                  </button>
                  <button
                    className="course-link"
                    disabled={action.busy || !reason.trim()}
                    onClick={() => void incidentDecision(i, false)}
                  >
                    Payment not confirmed
                  </button>
                </div>
              )}
            </div>
          ))}
          {incidents.cursor && (
            <button
              className="course-link"
              onClick={() =>
                void courseApi
                  .incidents({ enrolmentId, cursor: incidents.cursor! })
                  .then((p) => setIncidents({ ...p, items: [...incidents.items, ...p.items] }))
                  .catch((err) => setError(courseError(err)))
              }
            >
              Load more incidents
            </button>
          )}
        </section>
      )}
      {e.receivedMinor > 0 && refunds && (
        <section>
          <h3>Manual refunds</h3>
          <p>
            No bank transfer is made by this form. Record a completed transfer only after paying it
            through your bank.
          </p>
          {refunds?.items.map((r) => (
            <p key={r.refundId}>
              {courseMoney(r.amountMinor)} · {r.status} · {r.reference || r.reason}
            </p>
          ))}
          {refunds?.cursor && (
            <button
              className="course-link"
              onClick={() =>
                void courseApi
                  .refunds({ enrolmentId, cursor: refunds.cursor! })
                  .then((p) => setRefunds({ ...p, items: [...refunds.items, ...p.items] }))
                  .catch((err) => setError(courseError(err)))
              }
            >
              Load more refunds
            </button>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void refund(event.currentTarget);
            }}
          >
            <div className="course-form-grid">
              <label>
                Refund
                <select name="refundId">
                  <option value="">New refund</option>
                  {refunds?.items
                    .filter((r) => r.status === "pending")
                    .map((r) => (
                      <option key={r.refundId} value={r.refundId}>
                        {courseMoney(r.amountMinor)} · pending
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Amount (£)
                <input name="amount" type="number" step="0.01" min="0.01" required />
              </label>
              <label>
                Status
                <select name="status">
                  <option value="pending">Pending transfer</option>
                  <option value="recorded">Transfer completed</option>
                  <option value="cancelled">Cancel pending refund</option>
                </select>
              </label>
              <label>
                Bank reference
                <input name="reference" maxLength={160} />
              </label>
              <label>
                Transfer date and time (your local time)
                <input name="occurredAt" type="datetime-local" />
              </label>
              <label>
                Refund reason
                <input name="refundReason" maxLength={1000} required />
              </label>
            </div>
            <button className="course-button secondary" disabled={action.busy}>
              Save refund record
            </button>
          </form>
        </section>
      )}
    </section>
  );
}
