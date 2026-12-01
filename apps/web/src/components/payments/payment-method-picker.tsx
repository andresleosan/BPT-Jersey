"use client";

import { useId } from "react";
import {
  checkoutMethods,
  paymentMethodLabels,
  supportsCheckoutMethod,
  type CheckoutMethod,
  type OnlinePaymentMethod,
} from "@bpt-jersey/domain/payments";
import { PaymentBrandIcon, PaymentCardBrands } from "./payment-brands";
import "./payment.css";

export function PaymentMethodPicker({
  value,
  onChange,
  disabled = false,
  onChooseAtVenue,
  availableOnlineMethods,
}: {
  value: CheckoutMethod | "at_venue" | undefined;
  onChange: (method: CheckoutMethod) => void;
  disabled?: boolean;
  onChooseAtVenue?: () => void;
  availableOnlineMethods?: readonly OnlinePaymentMethod[];
}) {
  const group = useId();
  const methods = availableOnlineMethods
    ? checkoutMethods.filter(
        (method) =>
          method === "bank_transfer" || supportsCheckoutMethod(availableOnlineMethods, method),
      )
    : checkoutMethods;
  const wallets = (["apple_pay", "google_pay"] as const).filter(
    (method) => !availableOnlineMethods || availableOnlineMethods.includes(method),
  );
  return (
    <fieldset className="bpt-payment-methods" disabled={disabled}>
      <legend>How would you like to pay?</legend>
      <div className="bpt-payment-method-grid">
        {[...methods, ...(onChooseAtVenue ? ["at_venue" as const] : [])].map((method) => {
          return (
            <label
              className="bpt-payment-choice"
              data-method={method}
              data-selected={value === method}
              key={method}
            >
              <input
                type="radio"
                name={group}
                value={method}
                checked={value === method}
                onChange={() => (method === "at_venue" ? onChooseAtVenue?.() : onChange(method))}
              />
              <span>
                <strong>
                  {method === "at_venue"
                    ? "Pay at the academy"
                    : method === "wallet" && wallets.length === 1 && wallets[0]
                      ? paymentMethodLabels[wallets[0]]
                      : paymentMethodLabels[method]}
                </strong>
                <small>
                  {method === "bank_transfer"
                    ? "Use your banking app"
                    : method === "at_venue"
                      ? "Pay at reception before class"
                      : method === "card"
                        ? availableOnlineMethods
                          ? "Continue to secure payment"
                          : "Card details and billing address"
                        : "Pay with your digital wallet"}
                </small>
                {method === "wallet" ? (
                  <span className="bpt-wallet-brand-row" aria-hidden="true">
                    {wallets.map((wallet) => (
                      <PaymentBrandIcon key={wallet} brand={wallet} decorative />
                    ))}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
      {methods.includes("card") ? <PaymentCardBrands /> : null}
    </fieldset>
  );
}
