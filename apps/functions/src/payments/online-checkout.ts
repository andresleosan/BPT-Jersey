import { createHash } from "node:crypto";
import type { DocumentReference, Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { z } from "zod";
import {
  calculateInvoiceBalance,
  parseInvoiceRecord,
  parseManualPaymentRecord,
  sameInvoicePayer,
  type InvoiceRecord,
} from "@bpt-jersey/domain/finance";
import {
  checkoutRecordSchema,
  prepareCheckoutSchema,
  savedBillingDetailsSchema,
  supportsCheckoutMethod,
  verifiedPaymentEventSchema,
  type CheckoutRecord,
  type BillingDetails,
  type VerifiedPaymentEvent,
} from "@bpt-jersey/domain/payments";
import type { UserActorContext } from "@bpt-jersey/domain";
import type { FinanceStore } from "../finance/finance-service.js";
import { requireUserActor } from "../auth/user-authorization.js";
import { isCurrentActorSession } from "../auth/active-session.js";
import { requireMemberAccountActor } from "../members/member-access-callables.js";
import { renderPaidInvoiceEmail } from "./invoice-email.js";
import type { OnlinePaymentProvider } from "./online-provider.js";
import {
  holdMilliseconds,
  onlinePaymentRef,
  payableKind,
  payableReturnUrl,
  readOnlinePayment,
  readPayable,
  type OnlinePayment,
} from "./payables.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const idSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u);
const denied = () => new HttpsError("permission-denied", "Payment access is unavailable.");
const root = (actor: { academyId: string }) => `academies/${idSchema.parse(actor.academyId)}`;

export async function paymentActor(request: CallableRequest<unknown>, officeOnly = false) {
  const actor = requireUserActor(request);
  const office = ["owner", "administrator"].includes(actor.role);
  if (
    (!office && (officeOnly || !["guardian", "adultStudent"].includes(actor.role))) ||
    !(await isCurrentActorSession(actor, request))
  )
    throw denied();
  if (!office) await requireMemberAccountActor(request);
  return actor;
}

/** Any signed-in account may pay for what it owns; a new applicant is still only a buyer. */
export async function payerActor(request: CallableRequest<unknown>) {
  const actor = requireUserActor(request);
  if (!(await isCurrentActorSession(actor, request))) throw denied();
  return actor;
}

/** Read payer ownership in the same transaction as the invoice. Child-profile access is insufficient. */
async function authorisedInvoice(
  db: Firestore,
  tx: Transaction,
  actor: UserActorContext,
  invoiceId: string,
): Promise<InvoiceRecord> {
  const snapshot = await tx.get(db.doc(`${root(actor)}/invoices/${idSchema.parse(invoiceId)}`));
  const invoice = parseInvoiceRecord(snapshot.data());
  if (
    !invoice.ok ||
    invoice.value.invoiceId !== snapshot.id ||
    invoice.value.academyId !== actor.academyId
  )
    throw denied();
  if (["owner", "administrator"].includes(actor.role)) return invoice.value;
  if (invoice.value.schemaVersion === 2 && invoice.value.payer.kind === "user") {
    if (invoice.value.payer.userId !== actor.userId) throw denied();
  } else {
    if (!invoice.value.familyId) throw denied();
    const family = (
      await tx.get(db.doc(`${root(actor)}/families/${idSchema.parse(invoice.value.familyId)}`))
    ).data();
    if (
      !family ||
      family.academyId !== actor.academyId ||
      family.familyId !== invoice.value.familyId ||
      family.billingContactUserId !== actor.userId
    )
      throw denied();
  }
  return invoice.value;
}

async function invoiceBalance(db: Firestore, tx: Transaction, invoice: InvoiceRecord) {
  const snapshot = await tx.get(
    db
      .collection(`academies/${invoice.academyId}/payments`)
      .where("invoiceId", "==", invoice.invoiceId),
  );
  const payments = snapshot.docs.map((doc) => {
    const parsed = parseManualPaymentRecord(doc.data());
    if (
      !parsed.ok ||
      parsed.value.paymentId !== doc.id ||
      parsed.value.academyId !== invoice.academyId ||
      !sameInvoicePayer(invoice, parsed.value)
    )
      throw new HttpsError("failed-precondition", "The invoice needs office review.");
    return parsed.value;
  });
  return calculateInvoiceBalance(invoice, payments);
}

/** Resolve the authorised invoice payer, never a browser-supplied account or a child's profile. */
async function savedPayerBilling(
  db: Firestore,
  tx: Transaction,
  invoice: InvoiceRecord,
): Promise<BillingDetails> {
  const base = `academies/${invoice.academyId}`;
  let payerUid: unknown =
    invoice.schemaVersion === 2 && invoice.payer.kind === "user" ? invoice.payer.userId : null;
  if (!payerUid && invoice.familyId) {
    const family = (
      await tx.get(db.doc(`${base}/families/${idSchema.parse(invoice.familyId)}`))
    ).data();
    if (family?.academyId === invoice.academyId && family?.familyId === invoice.familyId)
      payerUid = family.billingContactUserId;
  }
  const snapshot =
    typeof payerUid === "string" && idSchema.safeParse(payerUid).success
      ? await tx.get(db.doc(`${base}/users/${payerUid}`))
      : null;
  const user = snapshot?.data();
  const ownsProfile = user?.academyId === invoice.academyId && user?.userId === payerUid;
  // Reuse an existing billing snapshot for this invoice, without reading restricted student data.
  const history = await tx.get(
    db
      .collection(`${base}/onlineCheckouts`)
      .where("invoiceId", "==", invoice.invoiceId)
      .orderBy("createdAt", "desc")
      .limit(1),
  );
  const previous = checkoutRecordSchema.safeParse(history.docs[0]?.data());
  const saved =
    previous.success &&
    previous.data.academyId === invoice.academyId &&
    previous.data.invoiceId === invoice.invoiceId
      ? previous.data.billing
      : { name: "", email: "", line1: "", line2: "", city: "", postalCode: "", countryCode: "" };
  const name = savedBillingDetailsSchema.shape.name.safeParse(ownsProfile ? user?.displayName : "");
  const email = savedBillingDetailsSchema.shape.email.safeParse(ownsProfile ? user?.email : "");
  return savedBillingDetailsSchema.parse({
    ...saved,
    name: name.success && name.data ? name.data : saved.name,
    email: email.success && email.data ? email.data : saved.email,
  });
}

function contactBilling(payer: Readonly<{ name: string; email: string }>): BillingDetails {
  const name = savedBillingDetailsSchema.shape.name.safeParse(payer.name);
  const email = savedBillingDetailsSchema.shape.email.safeParse(payer.email);
  return savedBillingDetailsSchema.parse({
    name: name.success ? name.data : "",
    email: email.success ? email.data : "",
    line1: "",
    line2: "",
    city: "",
    postalCode: "",
    countryCode: "",
  });
}

export async function prepareOnlineCheckout(
  db: Firestore,
  actor: UserActorContext,
  raw: unknown,
  provider: OnlinePaymentProvider,
): Promise<CheckoutRecord> {
  const parsed = prepareCheckoutSchema.safeParse(raw);
  if (!parsed.success) throw new HttpsError("invalid-argument", "Check your billing details.");
  const input = parsed.data;
  const checkoutId = `checkout-${digest(`${actor.academyId}:${actor.userId}:${input.requestId}`).slice(0, 40)}`;
  const ref = db.doc(`${root(actor)}/onlineCheckouts/${checkoutId}`);
  const now = new Date().toISOString();
  const configured =
    supportsCheckoutMethod(provider.methods, input.method) && provider.name !== "unconfigured";
  const kind = payableKind(input.invoiceId);
  const claimed = await db.runTransaction(async (tx) => {
    const payable = kind ? await readPayable(db, tx, actor.academyId, input.invoiceId) : null;
    if (kind && payable?.ownerId !== actor.userId) throw denied();
    const invoice = payable ? null : await authorisedInvoice(db, tx, actor, input.invoiceId);
    const previous = await tx.get(ref);
    if (previous.exists) {
      const record = checkoutRecordSchema.parse(previous.data());
      if (
        record.invoiceId !== input.invoiceId ||
        record.requestedBy !== actor.userId ||
        record.method !== input.method ||
        (input.billing !== undefined &&
          JSON.stringify(record.billing) !== JSON.stringify(input.billing))
      )
        throw new HttpsError(
          "already-exists",
          "This request was already used with different details.",
        );
      return { record, created: false };
    }
    if (provider.acceptsNewCheckouts === false)
      throw new HttpsError("failed-precondition", "Online checkout is temporarily paused.");
    const balance = invoice ? await invoiceBalance(db, tx, invoice) : payable!.amountMinor;
    if (
      invoice
        ? invoice.status === "void" || invoice.status === "paid" || balance <= 0
        : !payable!.payable ||
          (await readOnlinePayment(db, actor.academyId, input.invoiceId, tx)) !== null
    )
      throw new HttpsError(
        "failed-precondition",
        "This no longer needs a payment. Refresh the page to see its status.",
      );
    const rateRef = db.doc(
      `${root(actor)}/paymentRateLimits/${digest(`${actor.userId}:${now.slice(0, 10)}`)}`,
    );
    const rate = await tx.get(rateRef);
    const count = Number(rate.get("count") ?? 0);
    if (!Number.isSafeInteger(count) || count >= 20)
      throw new HttpsError("resource-exhausted", "Too many payment requests. Contact the academy.");
    const lockRef = db.doc(`${root(actor)}/paymentInvoiceLocks/${input.invoiceId}`);
    const lock = await tx.get(lockRef);
    if (configured && lock.exists)
      throw new HttpsError(
        "failed-precondition",
        "A payment is already in progress. Check its status before paying again.",
      );
    const billing =
      input.billing ??
      (invoice ? await savedPayerBilling(db, tx, invoice) : contactBilling(payable!));
    const record = checkoutRecordSchema.parse({
      checkoutId,
      academyId: actor.academyId,
      invoiceId: input.invoiceId,
      requestedBy: actor.userId,
      method: input.method,
      billing,
      amountMinor: balance,
      currency: "GBP",
      status: configured ? "preparing" : "unconfigured",
      provider: provider.name,
      providerCheckoutId: null,
      checkoutUrl: null,
      paymentId: null,
      failureCode: configured ? null : "provider_unconfigured",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    });
    tx.create(ref, record);
    tx.set(rateRef, { count: count + 1, updatedAt: now });
    if (configured) {
      tx.create(lockRef, { checkoutId, createdAt: now });
      payable?.hold?.(tx, now);
    }
    return { record, created: true };
  });
  if (
    !configured ||
    provider.acceptsNewCheckouts === false ||
    (!claimed.created &&
      (claimed.record.status !== "preparing" || provider.safeCheckoutRetry === false)) ||
    claimed.record.provider !== provider.name
  )
    return claimed.record;
  try {
    // A provider without idempotent creation can only create the original claimed session.
    const session = await provider.createCheckout(
      claimed.record,
      kind ? payableReturnUrl(kind) : "https://www.bptjersey.com/account/billing",
    );
    const url = new URL(session.checkoutUrl);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !provider.checkoutOrigins.includes(url.origin)
    )
      throw new Error("Invalid provider destination");
    const result = await db.runTransaction(async (tx) => {
      const latest = checkoutRecordSchema.parse((await tx.get(ref)).data());
      // A webhook may have completed while checkout creation was returning.
      if (latest.status !== "preparing") {
        if (
          session.providerToken !== undefined &&
          latest.providerToken === undefined &&
          latest.providerCheckoutId === session.providerCheckoutId
        ) {
          const next = checkoutRecordSchema.parse({
            ...latest,
            providerToken: session.providerToken,
          });
          tx.set(ref, next);
          return next;
        }
        return latest;
      }
      const next = checkoutRecordSchema.parse({
        ...latest,
        providerCheckoutId: session.providerCheckoutId,
        ...(session.providerToken === undefined ? {} : { providerToken: session.providerToken }),
        checkoutUrl: url.href,
        status: "requires_action",
        updatedAt: new Date().toISOString(),
      });
      tx.set(ref, next);
      return next;
    });
    return result;
  } catch {
    // A timeout may have created a real session: retain the lock until reconciled.
    return db.runTransaction(async (tx) => {
      const latest = checkoutRecordSchema.parse((await tx.get(ref)).data());
      if (latest.status !== "preparing") return latest;
      const next = {
        ...latest,
        status: "review_required" as const,
        failureCode: "provider_session_uncertain",
        updatedAt: new Date().toISOString(),
      };
      tx.set(ref, next);
      return next;
    });
  }
}

export async function listOnlineCheckouts(db: Firestore, actor: UserActorContext, raw: unknown) {
  const parsed = z.strictObject({ invoiceId: idSchema.optional() }).safeParse(raw);
  if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid payment history request.");
  if (!parsed.data.invoiceId && !["owner", "administrator"].includes(actor.role)) throw denied();
  return db.runTransaction(async (tx) => {
    if (parsed.data.invoiceId) await authorisedInvoice(db, tx, actor, parsed.data.invoiceId);
    const collection = db.collection(`${root(actor)}/onlineCheckouts`);
    const query = parsed.data.invoiceId
      ? collection
          .where("invoiceId", "==", parsed.data.invoiceId)
          .orderBy("createdAt", "desc")
          .limit(50)
      : collection.orderBy("createdAt", "desc").limit(50);
    const snapshot = await tx.get(query);
    const items = snapshot.docs.map((doc) => checkoutRecordSchema.parse(doc.data()));
    if (items.some((item) => item.academyId !== actor.academyId)) throw denied();
    return { items };
  });
}

export async function refreshOnlineCheckout(
  db: Firestore,
  actor: UserActorContext,
  raw: unknown,
  provider: OnlinePaymentProvider,
  finance: FinanceStore,
): Promise<{ checkout: CheckoutRecord | null }> {
  const parsed = z.strictObject({ invoiceId: idSchema }).safeParse(raw);
  if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid payment status request.");
  const { invoiceId } = parsed.data;
  const base = root(actor);
  const collection = db.collection(`${base}/onlineCheckouts`);
  const lockRef = db.doc(`${base}/paymentInvoiceLocks/${invoiceId}`);
  const checkout = await db.runTransaction(async (tx) => {
    if (payableKind(invoiceId)) {
      // The office may check an attempt the payer abandoned; it cannot start one.
      const payable = await readPayable(db, tx, actor.academyId, invoiceId);
      const office = ["owner", "administrator"].includes(actor.role);
      if (!payable || (payable.ownerId !== actor.userId && !office)) throw denied();
    } else await authorisedInvoice(db, tx, actor, invoiceId);
    const lock = await tx.get(lockRef);
    const snapshot = lock.exists
      ? await tx.get(collection.doc(idSchema.parse(lock.get("checkoutId"))))
      : (
          await tx.get(
            collection.where("invoiceId", "==", invoiceId).orderBy("createdAt", "desc").limit(1),
          )
        ).docs[0];
    if (!snapshot) return null;
    const record = checkoutRecordSchema.safeParse(snapshot.data());
    if (
      !record.success ||
      record.data.checkoutId !== snapshot.id ||
      record.data.invoiceId !== invoiceId ||
      record.data.academyId !== actor.academyId
    )
      throw new HttpsError("failed-precondition", "This checkout needs office review.");
    return record.data;
  });
  if (
    !checkout ||
    !provider.inspectCheckout ||
    checkout.provider !== provider.name ||
    ["succeeded", "cancelled", "unconfigured"].includes(checkout.status)
  )
    return { checkout };

  const ref = collection.doc(checkout.checkoutId);
  let inspection;
  try {
    inspection = await provider.inspectCheckout(checkout);
  } catch {
    throw new HttpsError("unavailable", "Payment status is temporarily unavailable.");
  }
  // Without a token the payer never received a link, and any link has expired by now.
  if (
    payableKind(invoiceId) &&
    inspection.status === "pending" &&
    !checkout.providerToken &&
    Date.parse(checkout.createdAt) + holdMilliseconds < Date.now()
  )
    inspection = { status: "expired" as const };
  if (inspection.status === "succeeded") {
    const { event } = inspection;
    if (
      event.academyId !== checkout.academyId ||
      event.checkoutId !== checkout.checkoutId ||
      event.status !== "succeeded"
    )
      throw new HttpsError("failed-precondition", "This checkout needs office review.");
    await settleOnlinePayment(db, finance, provider, event);
  }
  if (inspection.status !== "cancelled" && inspection.status !== "expired") {
    return { checkout: checkoutRecordSchema.parse((await ref.get()).data()) };
  }

  return db.runTransaction(async (tx) => {
    const latest = checkoutRecordSchema.parse((await tx.get(ref)).data());
    const lock = await tx.get(lockRef);
    if (
      lock.get("checkoutId") !== latest.checkoutId ||
      latest.status !== checkout.status ||
      latest.providerCheckoutId !== checkout.providerCheckoutId ||
      latest.providerToken !== checkout.providerToken ||
      ["processing", "succeeded"].includes(latest.status) ||
      latest.failureCode === "settlement_requires_review"
    )
      return { checkout: latest };

    const next: CheckoutRecord = {
      ...latest,
      status: "cancelled",
      checkoutUrl: null,
      failureCode: inspection.status === "expired" ? "provider_checkout_expired" : null,
      updatedAt: new Date().toISOString(),
    };
    tx.set(ref, next);
    tx.delete(lockRef);
    return { checkout: next };
  });
}

// A rejected notification can only prompt a status check. All settlement data must come
// from the authenticated provider lookup using the token stored when the link was issued.
export async function recoverNotifiedPayment(
  db: Firestore,
  provider: OnlinePaymentProvider,
  rawBody: Buffer,
): Promise<VerifiedPaymentEvent | null> {
  const hint = provider.notificationLookup?.(rawBody);
  if (!hint || !provider.inspectCheckout) return null;
  const base = root(hint);
  const snapshot = await db.doc(`${base}/onlineCheckouts/${idSchema.parse(hint.checkoutId)}`).get();
  const parsed = checkoutRecordSchema.safeParse(snapshot.data());
  if (!parsed.success) return null;
  const checkout = parsed.data;
  if (
    checkout.academyId !== hint.academyId ||
    checkout.checkoutId !== hint.checkoutId ||
    checkout.provider !== provider.name ||
    !checkout.providerToken ||
    !["requires_action", "processing"].includes(checkout.status)
  )
    return null;
  const lock = await db
    .doc(`${base}/paymentInvoiceLocks/${idSchema.parse(checkout.invoiceId)}`)
    .get();
  if (lock.get("checkoutId") !== checkout.checkoutId) return null;
  const result = await provider.inspectCheckout(checkout);
  if (result.status !== "succeeded") return null;
  const { event } = result;
  if (
    event.status !== "succeeded" ||
    event.academyId !== checkout.academyId ||
    event.checkoutId !== checkout.checkoutId ||
    event.providerCheckoutId !== checkout.providerCheckoutId ||
    event.amountMinor !== checkout.amountMinor ||
    event.currency !== checkout.currency
  )
    return null;
  return event;
}

/** Called exclusively after provider verification. Retried delivery resumes after any lost response. */
export async function settleOnlinePayment(
  db: Firestore,
  finance: FinanceStore,
  provider: OnlinePaymentProvider,
  raw: unknown,
) {
  const event = verifiedPaymentEventSchema.parse(raw);
  const base = `academies/${event.academyId}`;
  const ref = db.doc(`${base}/onlineCheckouts/${event.checkoutId}`);
  const eventRef = db.doc(
    `${base}/paymentProviderEvents/${digest(`${provider.name}:${event.eventId}`)}`,
  );
  const fingerprint = digest(JSON.stringify(event));
  const checkout = await db.runTransaction(async (tx) => {
    const seen = await tx.get(eventRef);
    if (seen.exists) {
      if (seen.get("fingerprint") !== fingerprint) throw new Error("Provider event conflict");
      return null;
    }
    const stored = checkoutRecordSchema.parse((await tx.get(ref)).data());
    if (
      stored.academyId !== event.academyId ||
      stored.checkoutId !== event.checkoutId ||
      stored.provider !== provider.name ||
      stored.amountMinor !== event.amountMinor ||
      stored.currency !== event.currency ||
      (stored.providerCheckoutId !== null &&
        stored.providerCheckoutId !== event.providerCheckoutId) ||
      !provider.methods.includes(event.method)
    )
      throw new Error("Payment event does not match checkout");
    // Keep reconciliation from releasing the invoice while a verified success is being recorded.
    const processing = event.status === "succeeded" && stored.status !== "succeeded";
    if (stored.providerCheckoutId === null || (processing && stored.status !== "processing")) {
      const next: CheckoutRecord = {
        ...stored,
        providerCheckoutId: event.providerCheckoutId,
        ...(processing
          ? { status: "processing", checkoutUrl: null, updatedAt: new Date().toISOString() }
          : {}),
      };
      tx.set(ref, next);
      return next;
    }
    return stored;
  });
  if (checkout === null) return;
  if (event.status !== "succeeded") {
    await db.runTransaction(async (tx) => {
      const seen = await tx.get(eventRef);
      const latest = checkoutRecordSchema.parse((await tx.get(ref)).data());
      const lockRef = db.doc(`${base}/paymentInvoiceLocks/${checkout.invoiceId}`);
      const lock = await tx.get(lockRef);
      if (seen.exists) {
        if (seen.get("fingerprint") !== fingerprint) throw new Error("Provider event conflict");
        return;
      }
      // Success is terminal. Late decline/cancel messages cannot undo recorded money.
      const terminalFailure = !["processing", "succeeded", "review_required"].includes(
        latest.status,
      );
      if (terminalFailure)
        tx.update(ref, { status: event.status, updatedAt: new Date().toISOString() });
      tx.create(eventRef, {
        fingerprint,
        checkoutId: checkout.checkoutId,
        status: event.status,
        receivedAt: new Date().toISOString(),
      });
      if (terminalFailure && lock.get("checkoutId") === checkout.checkoutId) tx.delete(lockRef);
    });
    return;
  }
  if (payableKind(checkout.invoiceId))
    return settlePayable(db, provider, checkout, event, eventRef, fingerprint);
  if (!finance.recordProviderPayment) throw new Error("Provider settlement is unavailable");
  const manualReference = `online-${digest(`${provider.name}:${event.transactionId}`).slice(0, 40)}`;
  let payment;
  try {
    payment = await finance.recordProviderPayment({
      academyId: checkout.academyId,
      actorId: checkout.requestedBy,
      invoiceId: checkout.invoiceId,
      amountMinor: checkout.amountMinor,
      method: event.method,
      manualReference,
      providerReference: `${provider.name}:${event.transactionId}`,
      occurredAt: event.occurredAt,
    });
  } catch (error) {
    await db.runTransaction(async (tx) => {
      const latest = checkoutRecordSchema.parse((await tx.get(ref)).data());
      if (latest.status === "succeeded") return;
      tx.update(ref, {
        status: "review_required",
        failureCode: "settlement_requires_review",
        updatedAt: new Date().toISOString(),
      });
    });
    throw error;
  }
  const invoiceView = await finance.getInvoice(
    { academyId: checkout.academyId },
    checkout.invoiceId,
  );
  const email = renderPaidInvoiceEmail(
    invoiceView.invoice,
    payment,
    checkout.billing,
    invoiceView.balanceMinor,
  );
  await db.runTransaction(async (tx) => {
    const seen = await tx.get(eventRef);
    const latest = checkoutRecordSchema.parse((await tx.get(ref)).data());
    const outboxRef = db.doc(`${base}/invoiceEmailOutbox/${payment.paymentId}`);
    const outbox = await tx.get(outboxRef);
    const lockRef = db.doc(`${base}/paymentInvoiceLocks/${checkout.invoiceId}`);
    const lock = await tx.get(lockRef);
    if (seen.exists) {
      if (seen.get("fingerprint") !== fingerprint) throw new Error("Provider event conflict");
      return;
    }
    if (latest.paymentId !== null && latest.paymentId !== payment.paymentId)
      throw new Error("Checkout already settled with another payment");
    const now = new Date().toISOString();
    tx.update(ref, {
      status: "succeeded",
      settledMethod: event.method,
      paymentId: payment.paymentId,
      failureCode: null,
      checkoutUrl: null,
      updatedAt: now,
    });
    tx.create(eventRef, {
      fingerprint,
      checkoutId: checkout.checkoutId,
      paymentId: payment.paymentId,
      status: "succeeded",
      receivedAt: now,
    });
    if (!outbox.exists)
      tx.create(outboxRef, {
        academyId: checkout.academyId,
        invoiceId: checkout.invoiceId,
        paymentId: payment.paymentId,
        to: checkout.billing.email || null,
        ...email,
        status: checkout.billing.email ? "awaiting_configuration" : "missing_recipient",
        createdAt: now,
        sentAt: null,
        schemaVersion: 1,
      });
    if (lock.get("checkoutId") === checkout.checkoutId) tx.delete(lockRef);
  });
}

/**
 * Money confirmed before an invoice exists. It is written once per payable and moves the record on;
 * the ledger entry follows with the office approval. If the record closed while the payer was on
 * the provider's page, the money is still kept and the attempt is left for the office to refund.
 */
async function settlePayable(
  db: Firestore,
  provider: OnlinePaymentProvider,
  checkout: CheckoutRecord,
  event: VerifiedPaymentEvent,
  eventRef: DocumentReference,
  fingerprint: string,
) {
  const { academyId, checkoutId, invoiceId: payableId } = checkout;
  const base = `academies/${academyId}`;
  const ref = db.doc(`${base}/onlineCheckouts/${checkoutId}`);
  const paymentRef = onlinePaymentRef(db, academyId, payableId);
  const lockRef = db.doc(`${base}/paymentInvoiceLocks/${payableId}`);
  await db.runTransaction(async (tx) => {
    const seen = await tx.get(eventRef);
    if (seen.exists) {
      if (seen.get("fingerprint") !== fingerprint) throw new Error("Provider event conflict");
      return;
    }
    const lock = await tx.get(lockRef);
    const paid = await tx.get(paymentRef);
    const payable = await readPayable(db, tx, academyId, payableId);
    const now = new Date().toISOString();
    const applies =
      !paid.exists && payable?.live === true && payable.amountMinor === event.amountMinor;
    const transactionId = `${provider.name}:${event.transactionId}`;
    if (applies) {
      const payment: OnlinePayment = {
        payableId,
        academyId,
        checkoutId,
        payerUserId: checkout.requestedBy,
        amountMinor: event.amountMinor,
        currency: event.currency,
        method: event.method,
        reference: `online-${digest(transactionId).slice(0, 40)}`,
        providerReference: transactionId,
        paidAt: event.occurredAt,
        schemaVersion: 1,
      };
      tx.create(paymentRef, payment);
      payable.settle?.(tx, now, `CityPay ${event.transactionId}`);
    }
    tx.update(ref, {
      status: applies ? "succeeded" : "review_required",
      settledMethod: event.method,
      failureCode: applies ? null : "paid_after_record_closed",
      checkoutUrl: null,
      updatedAt: now,
    });
    tx.create(eventRef, {
      fingerprint,
      checkoutId,
      transactionId: event.transactionId,
      status: "succeeded",
      receivedAt: now,
    });
    if (lock.get("checkoutId") === checkoutId) tx.delete(lockRef);
  });
}
