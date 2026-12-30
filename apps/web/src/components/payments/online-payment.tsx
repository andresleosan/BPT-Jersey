"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CheckoutRecord, OnlineCheckoutMethod } from "@bpt-jersey/domain/payments";
import {
  hostedCheckoutUrl,
  refreshPaymentCheckout,
  startOnlinePayment,
} from "../../lib/payment-client";
import "./payment.css";

const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
export const formatAmount = (minor: number) => money.format(minor / 100);

/** The record a payer comes back to from the payment page, taken from the return address. */
export function paymentReturnId(): string | null {
  const query = new URLSearchParams(globalThis.location?.search ?? "");
  return query.get("payment") === "return" ? query.get("invoice") : null;
}

/** One button to the provider's page: card and wallet details are never typed on this site. */
export function OnlinePayButton({
  amountMinor,
  method,
  onPay,
  disabled = false,
}: {
  amountMinor: number;
  method: OnlineCheckoutMethod;
  /** Leaves for the payment page, or throws with a message for the payer. */
  onPay: () => Promise<void>;
  disabled?: boolean;
}) {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function pay() {
    if (inFlight.current || disabled) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await onPay();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Payment could not be started. Please try again.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="bpt-checkout-form">
      <p className="bpt-checkout-help">
        {method === "wallet"
          ? "You will go to CityPay’s secure page to pay. Apple Pay and Google Pay appear there on devices that support them."
          : "You will go to CityPay’s secure page to enter your card."}
      </p>
      {error ? (
        <p className="bpt-checkout-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bpt-checkout-actions">
        <button
          className="button button-primary"
          type="button"
          disabled={busy || disabled}
          onClick={() => void pay()}
        >
          {busy ? "Opening secure payment..." : `Pay ${formatAmount(amountMinor)}`}
        </button>
      </div>
    </div>
  );
}

/** Where an online payment stands for one saved record, with the way to finish it. */
export function OnlinePaymentStatus({
  recordId,
  amountMinor,
  onPaid,
}: {
  recordId: string;
  amountMinor: number;
  onPaid?: () => void;
}) {
  const [checkout, setCheckout] = useState<CheckoutRecord | null>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const paid = useRef(onPaid);
  useEffect(() => {
    paid.current = onPaid;
  }, [onPaid]);
  const check = useCallback(async () => {
    setBusy(true);
    setFailed(false);
    try {
      const latest = await refreshPaymentCheckout(recordId);
      setCheckout(latest);
      if (latest?.status === "succeeded") paid.current?.();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [recordId]);
  useEffect(() => {
    void check();
  }, [check]);

  const status = checkout?.status;
  const unfinished =
    checkout === null || status === "failed" || status === "cancelled" || status === "unconfigured";
  const resumable = checkout ? hostedCheckoutUrl(checkout) !== null : false;
  return (
    <section className="bpt-payment-notice" aria-label="Online payment">
      <h3>Online payment</h3>
      <p role="status">
        {busy
          ? "Checking your payment..."
          : failed
            ? "We could not check your payment. Please try again."
            : status === "succeeded"
              ? `Payment of ${formatAmount(checkout!.amountMinor)} received. Thank you.`
              : status === "review_required"
                ? "The academy needs to check this payment. Please contact us before paying again."
                : unfinished
                  ? `${formatAmount(amountMinor)} still to pay. No payment has been taken.`
                  : "Your payment is not confirmed yet. If you have already paid, check again in a moment."}
      </p>
      {!busy && !failed && (unfinished || resumable) ? (
        <OnlinePayButton
          amountMinor={amountMinor}
          method="wallet"
          onPay={() => startOnlinePayment(recordId, "card")}
        />
      ) : null}
      {status === "succeeded" || (unfinished && !failed) ? null : (
        <div className="bpt-checkout-actions">
          <button
            className="button button-secondary"
            type="button"
            disabled={busy}
            onClick={() => void check()}
          >
            Check payment status
          </button>
        </div>
      )}
    </section>
  );
}
