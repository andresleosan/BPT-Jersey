"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { OnlineCheckoutMethod } from "@bpt-jersey/domain/payments";
import { PaymentMethodPicker } from "../../components/payments/payment-method-picker";
import { OnlinePayButton } from "../../components/payments/online-payment";
import { startOnlinePayment } from "../../lib/payment-client";

import {
  formatShopPrice,
  shopOrderMaximumQuantity,
  type ShopOrderProjection,
  type ShopPaymentMethod,
  type ShopPickupLocationId,
  type ShopProductProjection,
} from "@bpt-jersey/domain/shop";
import { academyContent } from "../../content/academy";
import type { ClientSession } from "../../lib/client-auth";
import {
  basketLineKey,
  basketTotalMinor,
  setBasketQuantity,
  type BasketLine,
} from "../../lib/shop-basket";
import { getGuardianProfile } from "../../lib/guardian-profile-client";
import { getClientProfile } from "../../lib/profile-client";
import { placeShopOrder, uploadShopOrderProof } from "../../lib/shop-client";
import { EnrolmentBankDetails, useEnrolmentBankDetails } from "../enrol/payment-instructions";

const quantityOptions = Array.from({ length: shopOrderMaximumQuantity }, (_, index) => index + 1);

function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function ShopCheckout({
  products,
  lines,
  onLinesChange,
  session,
  signedIn,
  onPlaced,
}: {
  products: readonly ShopProductProjection[];
  lines: readonly BasketLine[];
  onLinesChange: (lines: readonly BasketLine[]) => void;
  session: ClientSession | undefined;
  signedIn: boolean;
  onPlaced: (order: ShopOrderProjection) => void;
}) {
  const byId = new Map(products.map((product) => [product.productId, product]));
  const [requestId, setRequestId] = useState(() => globalThis.crypto.randomUUID());
  const [contactName, setContactName] = useState(session?.displayName ?? "");
  const [contactPhone, setContactPhone] = useState("");
  const [note, setNote] = useState("");
  const [pickup, setPickup] = useState<ShopPickupLocationId>();
  const [method, setMethod] = useState<ShopPaymentMethod>();
  const [onlineMethod, setOnlineMethod] = useState<OnlineCheckoutMethod | null>(null);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [busy, setBusy] = useState(false);
  // A second click can land before React re-renders the disabled button; the ref closes that gap.
  const submitting = useRef(false);
  const [error, setError] = useState<string>();
  const bank = useEnrolmentBankDetails(
    signedIn && method === "bank_transfer" ? requestId : undefined,
  );
  const total = basketTotalMinor(lines, products);
  const madeToOrder = lines.some(
    (line) => byId.get(line.productId)?.stockStatus === "made-to-order",
  );

  // Prefill from what the academy already holds: the member or guardian profile, else the account
  // name. A field the customer has typed in is never overwritten.
  const typed = useRef({ name: false, phone: false });
  const sessionUid = session?.uid;
  const sessionRole = session?.role;
  const sessionName = session?.displayName;
  useEffect(() => {
    if (!sessionUid) return;
    let active = true;
    const fill = (name: string | undefined, phone: string | undefined): void => {
      if (!active) return;
      if (name && !typed.current.name) setContactName(name);
      if (phone && !typed.current.phone) setContactPhone(phone);
    };
    fill(sessionName, undefined);
    const role = sessionRole;
    const lookup =
      role === "adultStudent" || role === "teenStudent"
        ? getClientProfile().then((profile) =>
            fill(profile?.student.fullName, profile?.student.phoneNumber),
          )
        : role === "guardian"
          ? getGuardianProfile().then((profile) => fill(profile?.displayName, profile?.phoneNumber))
          : Promise.resolve();
    // A failed lookup leaves the fields as they are; the customer can still type them.
    lookup.catch(() => undefined);
    return () => {
      active = false;
    };
  }, [sessionUid, sessionRole, sessionName]);

  useEffect(() => {
    if (!file) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // The first thing still missing, in the order the form asks for it; undefined once ready.
  const missing =
    contactName.trim().length === 0
      ? "Enter a name for the order to place it."
      : pickup === undefined
        ? "Choose a centre to place the order."
        : method === undefined && !onlineMethod
          ? "Choose how you will pay to place the order."
          : method === "bank_transfer" && file === undefined
            ? "Add the transfer screenshot to place the order."
            : undefined;
  const ready = lines.length > 0 && missing === undefined;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (method === undefined) return;
    await place(method);
  }

  /** Paying online places the order first; if the payment is not finished it stays unpaid. */
  async function place(
    paymentMethod: ShopPaymentMethod,
    payOnline?: OnlineCheckoutMethod,
  ): Promise<void> {
    if (missing || lines.length === 0 || submitting.current || pickup === undefined) return;
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const proofId =
        paymentMethod === "bank_transfer" && file
          ? await uploadShopOrderProof(requestId, file)
          : null;
      const placed = await placeShopOrder({
        requestId,
        lines: [...lines],
        pickupLocationId: pickup,
        paymentMethod,
        proofId,
        contactName: contactName.trim(),
        contactPhone: optionalText(contactPhone),
        note: optionalText(note),
      });
      setRequestId(globalThis.crypto.randomUUID());
      setFile(undefined);
      if (payOnline) await startOnlinePayment(placed.orderId, payOnline).catch(() => undefined);
      onPlaced(placed);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to place the order.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <aside className="shop-basket" aria-label="Basket and checkout">
      <section aria-labelledby="shop-basket-title">
        <p className="account-eyebrow">Basket</p>
        <h2 id="shop-basket-title">Your basket</h2>
        {lines.length === 0 ? (
          <p className="shop-basket-empty">Your basket is empty. Add an item to start an order.</p>
        ) : (
          <ul className="shop-basket-lines">
            {lines.map((line) => {
              const product = byId.get(line.productId);
              const key = basketLineKey(line);
              if (!product) return null;
              return (
                <li key={key}>
                  <span>
                    {product.name}
                    {line.size ? ` (${line.size})` : ""}
                  </span>
                  <label className="visually-hidden" htmlFor={`basket-${key}`}>
                    Quantity of {product.name}
                    {line.size ? ` ${line.size}` : ""}
                  </label>
                  <select
                    disabled={busy}
                    id={`basket-${key}`}
                    name={`quantity-${key}`}
                    onChange={(event) =>
                      onLinesChange(setBasketQuantity(lines, key, Number(event.target.value)))
                    }
                    value={line.quantity}
                  >
                    {quantityOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                  <span className="shop-money">
                    {formatShopPrice(product.priceMinor * line.quantity)}
                  </span>
                  <button
                    aria-label={`Remove ${product.name}${line.size ? ` ${line.size}` : ""}`}
                    className="shop-text-button"
                    disabled={busy}
                    onClick={() => onLinesChange(setBasketQuantity(lines, key, 0))}
                    type="button"
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="shop-basket-total">
          <span>Total</span>
          <strong className="shop-money">{formatShopPrice(total)}</strong>
        </p>
      </section>

      {!signedIn ? (
        <div className="shop-checkout-signin">
          <p>Sign in to check out. New here? A buyer account takes a minute.</p>
          <a className="button button-primary" href="/login?returnTo=%2Fshop">
            Sign in or create a buyer account
          </a>
        </div>
      ) : lines.length > 0 ? (
        <form className="shop-checkout" onSubmit={(event) => void submit(event)}>
          <fieldset disabled={busy}>
            <legend>Your details</legend>
            <label className="shop-field" htmlFor="shop-contact-name">
              Name for the order (required)
              <input
                autoComplete="name"
                id="shop-contact-name"
                maxLength={160}
                name="contactName"
                onChange={(event) => {
                  typed.current.name = true;
                  setContactName(event.target.value);
                }}
                required
                value={contactName}
              />
            </label>
            {session?.email ? (
              <p className="shop-field-hint">We will contact you at {session.email}.</p>
            ) : null}
            <label className="shop-field" htmlFor="shop-contact-phone">
              Phone (optional)
              <input
                autoComplete="tel"
                id="shop-contact-phone"
                maxLength={64}
                onChange={(event) => {
                  typed.current.phone = true;
                  setContactPhone(event.target.value);
                }}
                type="tel"
                value={contactPhone}
              />
            </label>
            <label className="shop-field" htmlFor="shop-order-note">
              Note for the academy (optional)
              <input
                id="shop-order-note"
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
                value={note}
              />
            </label>
          </fieldset>

          <fieldset disabled={busy}>
            <legend>Collect from</legend>
            {academyContent.locations.map((location) => (
              <label className="shop-choice" key={location.key}>
                <input
                  checked={pickup === location.key}
                  name="shop-pickup"
                  onChange={() => setPickup(location.key as ShopPickupLocationId)}
                  type="radio"
                  value={location.key}
                />
                <span>
                  <strong>{location.name}</strong> {location.address}, {location.locality}
                </span>
              </label>
            ))}
          </fieldset>

          <fieldset disabled={busy}>
            <legend>Payment</legend>
            {madeToOrder ? (
              <p className="shop-field-hint">
                Some items are made to order and take longer. You can still pay now or when you
                collect.
              </p>
            ) : null}
            <PaymentMethodPicker
              value={onlineMethod ?? (method === "bank_transfer" ? method : undefined)}
              disabled={busy}
              onChange={(value) => {
                if (value === "bank_transfer") {
                  setMethod(value);
                  setOnlineMethod(null);
                } else {
                  setOnlineMethod(value);
                  setMethod(undefined);
                }
              }}
            />
            {onlineMethod ? (
              <OnlinePayButton
                key={onlineMethod}
                method={onlineMethod}
                amountMinor={total}
                disabled={busy || missing !== undefined}
                onPay={() => place("at_collection", onlineMethod)}
              />
            ) : null}
            <label className="shop-choice">
              <input
                checked={method === "at_collection"}
                name="shop-payment"
                onChange={() => {
                  setMethod("at_collection");
                  setOnlineMethod(null);
                  setFile(undefined);
                }}
                type="radio"
                value="at_collection"
              />
              <span>Pay when you collect</span>
            </label>
            {method === "bank_transfer" ? (
              <div className="shop-transfer">
                <EnrolmentBankDetails {...bank} />
                <p>
                  Use your name
                  {contactName.trim() ? (
                    <>
                      , <strong>{contactName.trim()}</strong>,
                    </>
                  ) : null}{" "}
                  as the reference and transfer{" "}
                  <strong className="shop-money">{formatShopPrice(total)}</strong>. Your order
                  number arrives as soon as you place it.
                </p>
                <label className="shop-field" htmlFor="shop-proof">
                  Transfer screenshot (required)
                  <input
                    accept="image/png,image/jpeg"
                    id="shop-proof"
                    onChange={(event) => setFile(event.target.files?.[0])}
                    type="file"
                  />
                </label>
                <p className="shop-field-hint">Required: PNG or JPEG, up to 2 MB.</p>
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
                  <img
                    alt="Transfer screenshot preview"
                    className="shop-proof-preview"
                    src={preview}
                  />
                ) : null}
              </div>
            ) : null}
            {method === "at_collection" ? (
              <p className="shop-field-hint">Pay at the academy when you collect.</p>
            ) : null}
          </fieldset>

          {error ? (
            <p className="shop-message shop-message-error" role="alert">
              {error}
            </p>
          ) : null}
          {missing ? (
            <p aria-live="polite" className="shop-field-hint" id="shop-checkout-missing">
              {missing}
            </p>
          ) : null}
          {!onlineMethod ? (
            <button
              aria-describedby={missing ? "shop-checkout-missing" : undefined}
              className="button button-primary shop-place-order"
              disabled={!ready || busy}
              type="submit"
            >
              {busy ? "Placing order…" : `Place order · ${formatShopPrice(total)}`}
            </button>
          ) : null}
        </form>
      ) : null}
    </aside>
  );
}
