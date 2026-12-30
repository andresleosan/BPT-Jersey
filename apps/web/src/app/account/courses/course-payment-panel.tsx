"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CheckoutMethod } from "@bpt-jersey/domain/payments";
import { PaymentMethodPicker } from "../../../components/payments/payment-method-picker";
import {
  OnlinePayButton,
  OnlinePaymentStatus,
  paymentReturnId,
} from "../../../components/payments/online-payment";
import { startOnlinePayment } from "../../../lib/payment-client";
import type { CourseEnrolment, CoursePage, CourseRefund } from "@bpt-jersey/domain/courses";
import { courseApi, courseError } from "../../../lib/courses/course-client";
import {
  courseDate,
  courseMoney,
  type PublicCourseSlot,
} from "../../../lib/courses/course-public-client";
import { useCourseAction } from "../../../lib/courses/use-course-action";
import { CourseEnrolmentSteps, CourseLoading, CourseNextStep } from "../../courses/course-ui";
import { CourseStatus } from "../../courses/course-status";
type Detail = Awaited<ReturnType<typeof courseApi.detail>>;
export function CoursePaymentPanel({
  enrolmentId,
  onChanged,
  onClose,
}: {
  enrolmentId: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [paymentMethod, setPaymentMethod] = useState<CheckoutMethod>("bank_transfer");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [bank, setBank] =
    useState<Awaited<ReturnType<typeof courseApi.bank>>["instructions"]>(null);
  const [dates, setDates] = useState<CoursePage<PublicCourseSlot> | null>(null);
  const [refunds, setRefunds] = useState<CoursePage<CourseRefund> | null>(null);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const upload = useRef<{ file: File; proofId: string } | null>(null);
  const action = useCourseAction();
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [checkPayment, setCheckPayment] = useState(
    () => paymentReturnId() === `course-place-${enrolmentId}`,
  );
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const refresh = useCallback(async () => {
    setError("");
    try {
      const [d, b, r] = await Promise.all([
        courseApi.detail({ enrolmentId }),
        courseApi.bank({ enrolmentId }),
        courseApi.refunds({ enrolmentId }),
      ]);
      setDetail(d);
      setBank(b.instructions);
      setRefunds(r);
      setDates(await courseApi.dates({ courseId: d.enrolment.courseId, enrolmentId }));
    } catch (e) {
      setError(courseError(e));
    }
  }, [enrolmentId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  async function submit() {
    if (paymentMethod !== "bank_transfer") return;
    if (!detail || !file || !reference.trim()) return;
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 2097152) {
      setError("Choose a PNG or JPEG image no larger than 2 MiB.");
      return;
    }
    const e = detail.enrolment;
    const fileKey = `${file.name}:${file.size}:${file.lastModified}`;
    let proofId = upload.current?.file === file ? upload.current.proofId : null;
    if (!proofId) {
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(new Error("Cannot read file"));
        reader.readAsDataURL(file);
      }).catch(() => null);
      if (!encoded) {
        setError("The screenshot could not be read. Choose it again.");
        return;
      }
      const result = await action.run(
        `upload:${e.revision}:${fileKey}`,
        (requestId) =>
          courseApi.upload({
            enrolmentId,
            expectedRevision: e.revision,
            requestId,
            base64: encoded,
            mime: file.type as "image/png" | "image/jpeg",
          }),
        "Screenshot uploaded. Sending payment reference…",
      );
      if (!result) return;
      proofId = result.proofId;
      upload.current = { file, proofId };
    }
    const id = proofId;
    const result = await action.run(
      `submit:${e.revision}:${id}:${reference}`,
      (requestId) =>
        courseApi.submit({
          enrolmentId,
          expectedRevision: e.revision,
          requestId,
          proofId: id,
          reference,
        }),
      "Payment evidence sent for office review.",
    );
    if (result) {
      setFile(null);
      upload.current = null;
      await refresh();
      onChanged();
    }
  }
  async function cancel(withdraw: boolean) {
    if (!detail) return;
    const input = { enrolmentId, expectedRevision: detail.enrolment.revision };
    const result = await action.run(
      JSON.stringify({ ...input, withdraw, reason }),
      (requestId) =>
        withdraw
          ? courseApi.withdraw({ ...input, requestId, reason })
          : courseApi.cancelReservation({ ...input, requestId }),
      withdraw
        ? "Withdrawal requested. Your access remains active until the office confirms."
        : "Reservation cancelled.",
    );
    if (result) {
      await refresh();
      onChanged();
    }
  }
  if (!detail)
    return (
      <section className="course-panel">
        {error ? (
          <p className="course-error" role="alert">
            {error}
          </p>
        ) : (
          <CourseLoading label="Loading your enrolment" />
        )}
        <button className="course-link" onClick={onClose}>
          Close
        </button>
      </section>
    );
  const e: CourseEnrolment = detail.enrolment;
  const transferReference =
    e.transferReference ?? `BPT${e.enrolmentId.replaceAll("-", "").slice(0, 15).toUpperCase()}`;
  const approved = ["approved", "withdrawal_requested"].includes(e.status);
  const accepts =
    ["held", "offered", "correction", "expired", "rejected", "cancelled"].includes(e.status) &&
    e.receivedMinor === 0 &&
    e.priceMinor > 0;
  // Only a place still held can be paid online; a late transfer goes to office review instead.
  const payable =
    accepts &&
    e.seatCommitted &&
    ["held", "offered", "correction"].includes(e.status) &&
    e.expiresAt !== null &&
    Date.parse(e.expiresAt) > now;
  const paymentId = `course-place-${e.enrolmentId}`;
  return (
    <section className="course-panel course-payment-panel">
      <CourseEnrolmentSteps status={e.status} included={e.priceMinor === 0} />
      <div className="course-panel-heading">
        <h2>{detail.courseTitle}</h2>
        <button className="course-link" onClick={onClose}>
          Close details
        </button>
        <button className="course-link" onClick={() => void refresh()}>
          Refresh status
        </button>
      </div>
      <p>{detail.participant.fullName}</p>
      <p>
        <CourseStatus status={e.status} noPayment={e.priceMinor === 0} />
      </p>
      <CourseNextStep status={e.status} included={e.priceMinor === 0} />
      {(error || action.error) && (
        <p role="alert" className="course-error">
          {error || action.error}
        </p>
      )}
      {action.message && (
        <p role="status" className="course-feedback">
          {action.message}
        </p>
      )}
      {e.decisionReason && <p className="course-notice">{e.decisionReason}</p>}
      {e.status === "waitlisted" && detail.waitlistPosition && (
        <p>
          Waiting list position: <strong>{detail.waitlistPosition}</strong>
        </p>
      )}
      {e.expiresAt && ["held", "offered", "correction"].includes(e.status) && (
        <p className="course-deadline">
          Reservation deadline: <strong>{courseDate(e.expiresAt)}</strong> ·{" "}
          {Date.parse(e.expiresAt) <= now
            ? "Deadline passed"
            : `${Math.ceil((Date.parse(e.expiresAt) - now) / 60000)} minutes remaining`}
        </p>
      )}
      {checkPayment && payable ? (
        <OnlinePaymentStatus
          amountMinor={e.priceMinor}
          recordId={paymentId}
          onPaid={() => {
            setCheckPayment(false);
            void refresh();
            onChanged();
          }}
        />
      ) : accepts ? (
        <PaymentMethodPicker
          value={paymentMethod}
          onChange={setPaymentMethod}
          disabled={action.busy}
          {...(payable ? {} : { availableOnlineMethods: [] })}
        />
      ) : null}
      {payable && !checkPayment && paymentMethod !== "bank_transfer" ? (
        <OnlinePayButton
          key={paymentMethod}
          method={paymentMethod}
          amountMinor={e.priceMinor}
          disabled={action.busy}
          onPay={() => startOnlinePayment(paymentId, paymentMethod)}
        />
      ) : null}
      {bank && e.priceMinor > 0 && paymentMethod === "bank_transfer" && (
        <section className="course-bank-details">
          <h3>Bank transfer details</h3>
          <p>
            Pay <strong>{courseMoney(e.priceMinor)}</strong> once, then send the reference and
            screenshot below.
          </p>
          <dl className="course-facts">
            <div>
              <dt>Account name</dt>
              <dd>{bank.accountName}</dd>
            </div>
            <div>
              <dt>Bank</dt>
              <dd>{bank.bankName}</dd>
            </div>
            <div>
              <dt>Sort code</dt>
              <dd>{bank.sortCode}</dd>
            </div>
            <div>
              <dt>Account number</dt>
              <dd>{bank.accountNumber}</dd>
            </div>
          </dl>
          <div>
            <p>
              Use this payment reference: <strong>{transferReference}</strong>
            </p>
            <button
              type="button"
              className="course-link"
              onClick={() =>
                void navigator.clipboard
                  .writeText(transferReference)
                  .then(() => setCopied(true))
                  .catch(() => setError("Select and copy the reference above."))
              }
            >
              {copied ? "Reference copied" : "Copy reference"}
            </button>
          </div>
          <p>{bank.referenceHint}</p>
        </section>
      )}
      {accepts && paymentMethod === "bank_transfer" && (
        <form
          className="course-evidence-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h3>Send payment evidence</h3>
          <p>The office will review your transfer before approving your place.</p>
          {!bank && (
            <p className="course-notice">
              Do not make a new payment for this request. If you already paid, send your evidence
              for the office to review. This does not reserve a place.
            </p>
          )}
          <label>
            Bank transfer reference
            <input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              maxLength={160}
              required
            />
          </label>
          <label>
            Payment screenshot (PNG or JPEG, up to 2 MiB)
            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                upload.current = null;
              }}
              required
            />
          </label>
          <button className="course-button" disabled={action.busy || !file || !reference.trim()}>
            {action.busy ? "Sending…" : "Send payment for approval"}
          </button>
        </form>
      )}
      {dates && (
        <section>
          <h3>Course dates</h3>
          <ol className="course-slots">
            {dates.items.map((s) => (
              <li key={s.sessionId}>
                <span>
                  Session {s.ordinal} · {courseDate(s.startAt)}
                </span>
                <span>
                  {s.status === "cancelled"
                    ? "Cancelled"
                    : e.accessFrom && s.startAt < e.accessFrom
                      ? "Before enrolment"
                      : s.startAt <= new Date().toISOString()
                        ? "Started / finished"
                        : approved
                          ? "Included"
                          : "Awaiting approval"}
                </span>
              </li>
            ))}
          </ol>
          {dates.cursor && (
            <button
              className="course-link"
              onClick={() =>
                void courseApi
                  .dates({ courseId: e.courseId, enrolmentId, cursor: dates.cursor! })
                  .then((p) => setDates({ ...p, items: [...dates.items, ...p.items] }))
                  .catch((err) => setError(courseError(err)))
              }
            >
              Load more dates
            </button>
          )}
          {e.approvedAt && (
            <a className="course-button secondary" href="/account/courses/calendar">
              {approved ? "Open my calendar" : "View my course history"}
            </a>
          )}
        </section>
      )}
      {!!refunds?.items.length && (
        <section>
          <h3>Refunds</h3>
          {refunds.items.map((r) => (
            <p key={r.refundId}>
              {courseMoney(r.amountMinor)} ·{" "}
              {r.status === "recorded"
                ? "Transfer recorded"
                : r.status === "pending"
                  ? "Pending, not paid yet"
                  : "Cancelled"}
            </p>
          ))}
          {refunds.cursor && (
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
        </section>
      )}
      {(["held", "offered", "correction", "waitlisted"].includes(e.status) ||
        (e.priceMinor === 0 && e.status === "review")) && (
        <button className="course-link" disabled={action.busy} onClick={() => void cancel(false)}>
          {e.priceMinor === 0 ? "Cancel this request" : "Cancel this unpaid reservation"}
        </button>
      )}
      {e.status === "approved" && (
        <details>
          <summary>Request withdrawal</summary>
          <p>
            Your access stays active until the office confirms your withdrawal. Any refund is
            handled separately under the terms you accepted.
          </p>
          <label>
            Reason
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={1000}
            />
          </label>
          <button
            className="course-button secondary"
            disabled={action.busy || !reason.trim()}
            onClick={() => void cancel(true)}
          >
            Request withdrawal
          </button>
        </details>
      )}
      <details>
        <summary>Your accepted terms</summary>
        <p className="course-prose">{e.acceptedTerms}</p>
      </details>
    </section>
  );
}
