"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  paymentMethodLabels,
  type CheckoutMethod,
  type CheckoutRecord,
} from "@bpt-jersey/domain/payments";
import {
  formatSortCode,
  type InvoiceView,
  type PaymentInstructions,
} from "../../lib/billing-client";
import {
  getPaymentOptions,
  listPaymentActivity,
  preparePayment,
  refreshPaymentCheckout,
} from "../../lib/payment-client";
import { PaymentMethodPicker } from "./payment-method-picker";
import { OnlinePaymentFields, type OnlinePaymentSubmission } from "./online-payment-fields";

const money = (minor: number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(minor / 100);
export const checkoutStatusLabels: Record<CheckoutRecord["status"], string> = {
  preparing: "Preparing payment",
  unconfigured: "Details saved, no payment taken",
  requires_action: "Awaiting your payment",
  processing: "Awaiting payment confirmation",
  succeeded: "Payment received",
  failed: "Payment failed",
  cancelled: "Payment cancelled",
  review_required: "Office review required",
};

const cityPayOrigin = "https://payments.citypay.com";
const cityPayProviders = new Set(["citypay", "citypay-sandbox"]);
const testingNotice =
  "For testing only. Do not use this button unless BPT has invited you to test.";
const unresolvedCheckoutStatuses: ReadonlySet<CheckoutRecord["status"]> = new Set([
  "preparing",
  "requires_action",
  "processing",
  "review_required",
]);

function hostedCheckoutUrl(checkout: CheckoutRecord): string | null {
  if (!checkout.checkoutUrl) return null;
  try {
    const destination = new URL(checkout.checkoutUrl);
    if (destination.protocol !== "https:" || destination.username || destination.password)
      return null;
    if (cityPayProviders.has(checkout.provider) && destination.origin !== cityPayOrigin)
      return null;
    return destination.href;
  } catch {
    return null;
  }
}

export function InvoiceCheckout({
  view,
  instructions,
  onRefresh,
  onConfirmed,
  checkOnReturn = false,
}: {
  view: InvoiceView;
  instructions: PaymentInstructions | null;
  onRefresh: () => void;
  onConfirmed: () => Promise<void>;
  checkOnReturn?: boolean;
}) {
  const { invoiceId, invoiceReference } = view.invoice;
  const canPay = view.balanceMinor > 0 && !["paid", "void"].includes(view.invoice.status);
  const [method, setMethod] = useState<CheckoutMethod>("bank_transfer");
  const [paymentOptions, setPaymentOptions] = useState<
    Awaited<ReturnType<typeof getPaymentOptions>> | "error" | null
  >(null);
  const [saved, setSaved] = useState<CheckoutRecord | null>(null);
  const [checked, setChecked] = useState<CheckoutRecord | null>();
  const [statusError, setStatusError] = useState("");
  const [isChecking, setIsChecking] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const checking = useRef(false);
  const submission = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const paymentNoticeId = useId();
  const availableOptions = paymentOptions === "error" ? null : paymentOptions;
  const availableOnlineMethods = availableOptions?.methods ?? [];
  const checkoutMode = availableOptions?.checkoutMode;
  const submitNotice =
    checkoutMode === "sandbox" || checkoutMode === "pilot" ? testingNotice : undefined;
  const restrictedPilot = checkoutMode === "pilot" && availableOnlineMethods.length === 0;
  const walletMethods = (["apple_pay", "google_pay"] as const).filter((option) =>
    availableOnlineMethods.includes(option),
  );
  const waitingForStatus = checkOnReturn && checked === undefined;
  const waitingForBalance =
    checked?.status === "succeeded" && (isChecking || isPaying || statusError !== "");
  const showPaymentMethods =
    canPay &&
    !waitingForStatus &&
    !waitingForBalance &&
    (!checked || !unresolvedCheckoutStatuses.has(checked.status));
  const resumeUrl =
    canPay &&
    availableOptions &&
    checkoutMode !== "off" &&
    (checkoutMode === undefined || availableOnlineMethods.length > 0) &&
    checked?.status === "requires_action" &&
    cityPayProviders.has(checked.provider)
      ? hostedCheckoutUrl(checked)
      : null;

  useEffect(() => {
    if (!canPay) return;
    let active = true;
    getPaymentOptions().then(
      (options) => {
        if (active) setPaymentOptions(options);
      },
      () => {
        if (active) setPaymentOptions("error");
      },
    );
    return () => {
      active = false;
    };
  }, [canPay]);

  const refreshConfirmedLedger = useCallback(async () => {
    try {
      await onConfirmed();
    } catch {
      setStatusError("Payment received. Check payment status again to refresh your balance.");
    }
  }, [onConfirmed]);

  const checkStatus = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    setIsChecking(true);
    setStatusError("");
    try {
      const result = await refreshPaymentCheckout(invoiceId);
      setChecked(result);
      setSaved(result);
      if (result?.status === "failed" || result?.status === "cancelled") submission.current = null;
      if (result?.status === "succeeded") await refreshConfirmedLedger();
    } catch {
      setStatusError("We could not check your payment status. Please try again.");
    } finally {
      checking.current = false;
      setIsChecking(false);
    }
  }, [invoiceId, refreshConfirmedLedger]);

  useEffect(() => {
    if (!checkOnReturn) return;
    statusHeading.current?.focus();
    void checkStatus();
  }, [checkOnReturn, checkStatus]);

  async function pay(payment: OnlinePaymentSubmission): Promise<string> {
    setIsPaying(true);
    setStatusError("");
    try {
      const fingerprint = JSON.stringify({ ...payment, invoiceId });
      if (submission.current?.fingerprint !== fingerprint)
        submission.current = { fingerprint, requestId: crypto.randomUUID() };
      const result = await preparePayment({
        invoiceId,
        ...payment,
        requestId: submission.current.requestId,
      });
      setSaved(result);
      if (checked !== undefined) setChecked(result);
      if (["failed", "cancelled"].includes(result.status)) submission.current = null;
      if (result.status === "requires_action" && result.checkoutUrl) {
        const destination = hostedCheckoutUrl(result);
        if (!destination) throw new Error("Payment destination is unavailable.");
        window.location.assign(destination);
        return "Opening secure payment...";
      }
      if (result.status === "unconfigured")
        return "The payment provider is not connected yet. Your billing details and selected method have been saved, but no payment has been taken.";
      if (result.status === "succeeded") {
        setChecked(result);
        await refreshConfirmedLedger();
        return "";
      }
      if (result.status === "review_required")
        return "Contact the academy before trying another payment. We need to check this attempt.";
      return `${checkoutStatusLabels[result.status]}. Check your payment status before starting another payment.`;
    } finally {
      setIsPaying(false);
    }
  }
  return (
    <section
      className="bpt-checkout"
      aria-label={
        canPay ? `Pay invoice ${invoiceReference}` : `Payment for invoice ${invoiceReference}`
      }
    >
      <div className="bpt-payment-notice">
        <h4 ref={statusHeading} tabIndex={-1}>
          Online payment status
        </h4>
        <p role="status">
          {isChecking
            ? "Checking payment status..."
            : checked
              ? checkoutStatusLabels[checked.status]
              : checked === null
                ? "No online payment attempt was found for this invoice."
                : null}
        </p>
        {checked?.status === "review_required" ? (
          <p>Contact the academy before trying another payment.</p>
        ) : null}
        {statusError ? <p role="alert">{statusError}</p> : null}
        <div className="bpt-checkout-actions">
          <button
            className="button button-secondary"
            type="button"
            disabled={isChecking || isPaying}
            onClick={() => void checkStatus()}
          >
            Check payment status
          </button>
          {resumeUrl && !isChecking ? (
            <>
              <a
                className="button button-primary"
                href={resumeUrl}
                referrerPolicy="no-referrer"
                aria-describedby={submitNotice ? paymentNoticeId : undefined}
              >
                Continue payment
              </a>
              {submitNotice ? (
                <p id={paymentNoticeId} className="bpt-checkout-help bpt-checkout-action-notice">
                  {submitNotice}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      {showPaymentMethods ? (
        <div className="bpt-checkout-layout">
          <div>
            <PaymentMethodPicker
              value={method}
              onChange={setMethod}
              availableOnlineMethods={availableOnlineMethods}
              disabled={isChecking || isPaying}
            />
            {paymentOptions === null ? (
              <p className="bpt-checkout-help" role="status">
                Checking available online payment methods...
              </p>
            ) : paymentOptions === "error" ? (
              <p className="bpt-checkout-help" role="status">
                We could not load online payment options.
              </p>
            ) : null}
            {restrictedPilot ? (
              <div className="bpt-checkout-actions">
                <button
                  className="button button-secondary"
                  type="button"
                  disabled
                  aria-describedby={paymentNoticeId}
                >
                  Pay by card
                </button>
                <p id={paymentNoticeId} className="bpt-checkout-help bpt-checkout-action-notice">
                  Card payments are currently limited to invited testers. Choose bank transfer to
                  pay your invoice.
                </p>
              </div>
            ) : null}
            {method === "bank_transfer" ? (
              <div>
                <p className="bpt-checkout-help">
                  Transfer the balance using your banking app. The academy will confirm it before
                  your invoice is marked paid.
                </p>
                {instructions ? (
                  <>
                    <dl className="bpt-bank-details">
                      <div>
                        <dt>Account name</dt>
                        <dd>{instructions.accountName}</dd>
                      </div>
                      {instructions.bankName ? (
                        <div>
                          <dt>Bank</dt>
                          <dd>{instructions.bankName}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt>Sort code</dt>
                        <dd>{formatSortCode(instructions.sortCode)}</dd>
                      </div>
                      <div>
                        <dt>Account number</dt>
                        <dd>{instructions.accountNumber}</dd>
                      </div>
                      <div>
                        <dt>Payment reference</dt>
                        <dd>{view.invoice.invoiceReference}</dd>
                      </div>
                    </dl>
                    <p className="bpt-checkout-help">{instructions.referenceHint}</p>
                    {instructions.acceptsCash ? (
                      <p className="bpt-checkout-help">You can also pay cash at reception.</p>
                    ) : null}
                  </>
                ) : (
                  <p className="bpt-payment-notice">
                    Bank details are not available yet. Contact the academy before making a
                    transfer.
                  </p>
                )}
                <div className="bpt-checkout-actions">
                  <button className="button button-secondary" type="button" onClick={onRefresh}>
                    Refresh invoice balance
                  </button>
                </div>
              </div>
            ) : (
              <OnlinePaymentFields
                key={method}
                method={method}
                amountMinor={view.balanceMinor}
                onPay={pay}
                disabled={isChecking}
                hostedCard
                walletMethods={walletMethods}
                submitNotice={submitNotice}
              />
            )}
          </div>
          <aside className="bpt-checkout-summary" aria-label="Payment summary">
            <h4>Payment summary</h4>
            <p>{view.invoice.description}</p>
            <p>{view.invoice.invoiceReference}</p>
            <p className="bpt-checkout-amount">{money(view.balanceMinor)}</p>
            <small>GBP / outstanding balance</small>
            <p>
              {method === "wallet" && walletMethods.length === 1 && walletMethods[0]
                ? paymentMethodLabels[walletMethods[0]]
                : paymentMethodLabels[method]}
            </p>
            <small>Your balance changes only after payment is confirmed.</small>
          </aside>
        </div>
      ) : null}
      <PaymentActivity invoiceId={invoiceId} version={saved?.updatedAt} />
    </section>
  );
}

export function PaymentActivity({
  invoiceId,
  version,
}: {
  invoiceId?: string;
  version?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<CheckoutRecord[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setItems(null);
    setError(false);
    listPaymentActivity(invoiceId).then(
      (rows) => {
        if (active) setItems(rows);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [open, invoiceId, version, attempt]);
  return (
    <details className="bpt-payment-activity" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Online payment activity</summary>
      <p>
        These are payment attempts and saved choices. Only confirmed payments count towards income.
      </p>
      {error ? (
        <p role="alert">Payment activity could not be loaded.</p>
      ) : items === null ? (
        <div
          className="bpt-checkout-loading"
          aria-busy="true"
          aria-label="Loading payment activity"
        />
      ) : items.length === 0 ? (
        <p>No online payment activity yet.</p>
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.checkoutId}>
              <strong>
                {paymentMethodLabels[item.settledMethod ?? item.method]} / {money(item.amountMinor)}
              </strong>
              <br />
              {checkoutStatusLabels[item.status]}
              <br />
              <small>
                {new Date(item.createdAt).toLocaleString("en-GB")} / {item.invoiceId}
              </small>
              {!invoiceId ? (
                <>
                  <br />
                  <small>
                    {item.billing.name} / {item.billing.email}
                  </small>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="button button-secondary"
        onClick={() => setAttempt((v) => v + 1)}
      >
        Refresh payment activity
      </button>
    </details>
  );
}
