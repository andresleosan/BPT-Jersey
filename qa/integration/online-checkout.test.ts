import { randomUUID } from "node:crypto";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { UserActorContext } from "@bpt-jersey/domain";
import type { AuditEventDraft } from "@bpt-jersey/domain/audit";
import type { InvoiceRecord } from "@bpt-jersey/domain/finance";
import type { VerifiedPaymentEvent } from "@bpt-jersey/domain/payments";

import { appendAuditEventInTransaction } from "../../apps/functions/src/audit/audit-writer.js";
import {
  createFinanceStore,
  type FinanceFirestore,
} from "../../apps/functions/src/finance/finance-service.js";
import {
  prepareOnlineCheckout,
  recoverNotifiedPayment,
  refreshOnlineCheckout,
  settleOnlinePayment,
} from "../../apps/functions/src/payments/online-checkout.js";
import type { OnlinePaymentProvider } from "../../apps/functions/src/payments/online-provider.js";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? "";
const localEmulator = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/u.test(emulatorHost);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function invoiceFixture() {
  const academyId = `online-checkout-${randomUUID()}` as UserActorContext["academyId"];
  const userId = "synthetic-payer" as UserActorContext["userId"];
  const actor: UserActorContext = { kind: "user", academyId, userId, role: "adultStudent" };
  const app = initializeApp({ projectId: "demo-bpt-jersey" }, academyId);
  onTestFinished(() => deleteApp(app));
  const db = getFirestore(app);
  const academy = db.collection("academies").doc(academyId);
  const finance = createFinanceStore({
    firestore: db as unknown as FinanceFirestore,
    appendAudit: (tx, ref, draft) =>
      appendAuditEventInTransaction(tx, ref, draft as unknown as AuditEventDraft),
  });
  const invoice: InvoiceRecord = {
    invoiceId: "synthetic-invoice",
    academyId,
    familyId: null,
    membershipId: null,
    status: "open",
    totalMinor: 1000,
    currency: "GBP",
    dueAt: "2026-12-15T00:00:00.000Z",
    paidAt: null,
    schemaVersion: 2,
    createdAt: "2026-12-01T10:00:00.000Z",
    createdBy: "synthetic-owner",
    updatedAt: "2026-12-01T10:00:00.000Z",
    updatedBy: "synthetic-owner",
    chargeKind: "course",
    sourceRef: "courses/synthetic-course",
    payer: { kind: "user", userId },
    invoiceReference: "synthetic-invoice-reference",
    description: "Synthetic course invoice",
  };
  const billing = {
    name: "Synthetic Payer",
    email: "payer@example.test",
    line1: "1 Example Street",
    line2: "",
    city: "St Helier",
    postalCode: "JE1 1AA",
    countryCode: "JE",
  };
  const session = {
    providerCheckoutId: "synthetic-session",
    checkoutUrl: "https://payments.example.test/checkout",
    providerToken: "synthetic-private-token",
  };
  const input = { invoiceId: invoice.invoiceId, method: "card", requestId: randomUUID(), billing };
  const provider: OnlinePaymentProvider = {
    name: "synthetic",
    methods: ["debit_card"],
    checkoutOrigins: ["https://payments.example.test"],
    safeCheckoutRetry: false,
    createCheckout: async () => session,
    async verifyWebhook() {
      throw new Error("This integration exercises settlement with a synthetic verified event");
    },
  };
  await academy.collection("invoices").doc(invoice.invoiceId).set(invoice);
  return { db, academy, actor, invoice, finance, billing, input, provider, session };
}

describe.skipIf(!localEmulator)("online invoice checkout against the Firestore emulator", () => {
  it("opens one hosted session and settles a concurrently redelivered payment once", async () => {
    const { db, academy, actor, invoice, finance, billing, input, provider, session } =
      await invoiceFixture();
    const started = deferred<void>();
    const pendingSession = deferred<typeof session>();
    const createCheckout = vi
      .fn<OnlinePaymentProvider["createCheckout"]>()
      .mockResolvedValue(session)
      .mockImplementationOnce(() => {
        started.resolve();
        return pendingSession.promise;
      });
    const adapter = { ...provider, createCheckout };
    const first = prepareOnlineCheckout(db, actor, input, adapter);
    const concurrent = (async () => {
      await Promise.race([started.promise, first]);
      try {
        return await prepareOnlineCheckout(db, actor, input, adapter);
      } finally {
        pendingSession.resolve(session);
      }
    })();
    const [checkout, duplicate] = await Promise.all([first, concurrent]);

    expect(createCheckout).toHaveBeenCalledTimes(1);
    expect(duplicate.checkoutId).toBe(checkout.checkoutId);
    expect(checkout).toMatchObject({
      status: "requires_action",
      amountMinor: invoice.totalMinor,
      ...session,
    });

    const event: VerifiedPaymentEvent = {
      eventId: "synthetic-payment-event",
      checkoutId: checkout.checkoutId,
      academyId: actor.academyId,
      providerCheckoutId: session.providerCheckoutId,
      transactionId: "synthetic-payment-transaction",
      amountMinor: checkout.amountMinor,
      currency: "GBP",
      status: "succeeded",
      method: "debit_card",
      occurredAt: "2026-12-01T10:01:00.000Z",
    };
    const raw = Buffer.from("untrusted notification");
    const recovery: OnlinePaymentProvider = {
      ...provider,
      notificationLookup: () => ({ academyId: actor.academyId, checkoutId: checkout.checkoutId }),
      inspectCheckout: async (saved) => {
        expect(saved.providerToken).toBe(session.providerToken);
        return { status: "succeeded", event };
      },
    };
    await expect(
      recoverNotifiedPayment(
        db,
        {
          ...recovery,
          inspectCheckout: async () => ({ status: "pending" }),
        },
        raw,
      ),
    ).resolves.toBeNull();
    await expect(
      recoverNotifiedPayment(
        db,
        {
          ...recovery,
          inspectCheckout: async () => ({
            status: "succeeded",
            event: { ...event, amountMinor: 1 },
          }),
        },
        raw,
      ),
    ).resolves.toBeNull();
    const recovered = await recoverNotifiedPayment(db, recovery, raw);
    expect(recovered).toEqual(event);
    // Hold the return-page lookup open until both webhook deliveries can race it.
    const inspecting = deferred<void>();
    const release = deferred<void>();
    const refresh = refreshOnlineCheckout(
      db,
      actor,
      { invoiceId: invoice.invoiceId },
      {
        ...provider,
        async inspectCheckout() {
          inspecting.resolve();
          await release.promise;
          return { status: "succeeded", event };
        },
      },
      finance,
    );
    await Promise.race([inspecting.promise, refresh]);
    release.resolve();
    const [result] = await Promise.all([
      refresh,
      settleOnlinePayment(db, finance, provider, recovered!),
      settleOnlinePayment(db, finance, provider, event),
    ]);
    expect(result.checkout?.status).toBe("succeeded");
    await expect(recoverNotifiedPayment(db, recovery, raw)).resolves.toBeNull();

    const [invoiceView, payments, savedCheckout, events, outbox, lock] = await Promise.all([
      finance.getInvoice({ academyId: actor.academyId }, invoice.invoiceId),
      academy.collection("payments").get(),
      academy.collection("onlineCheckouts").doc(checkout.checkoutId).get(),
      academy.collection("paymentProviderEvents").get(),
      academy.collection("invoiceEmailOutbox").get(),
      academy.collection("paymentInvoiceLocks").doc(invoice.invoiceId).get(),
    ]);

    expect(invoiceView).toMatchObject({ balanceMinor: 0, invoice: { status: "paid" } });
    expect(payments.docs.map((doc) => doc.data())).toEqual([
      expect.objectContaining({
        invoiceId: invoice.invoiceId,
        amountMinor: invoice.totalMinor,
        method: event.method,
        providerReference: `${provider.name}:${event.transactionId}`,
      }),
    ]);
    const paymentId = payments.docs[0]?.id;
    expect(savedCheckout.data()).toMatchObject({ status: "succeeded", paymentId });
    expect(events.docs.map((doc) => doc.data())).toEqual([
      expect.objectContaining({
        checkoutId: checkout.checkoutId,
        status: "succeeded",
        paymentId,
      }),
    ]);
    expect(outbox.docs.map((doc) => doc.data())).toEqual([
      expect.objectContaining({ invoiceId: invoice.invoiceId, paymentId, to: billing.email }),
    ]);
    expect(lock.exists).toBe(false);
  });

  it("keeps an uncertain checkout locked until authenticated expiration and allows a fresh attempt", async () => {
    const { db, academy, actor, invoice, finance, input, provider, session } =
      await invoiceFixture();
    const request = { invoiceId: invoice.invoiceId };
    const inspectCheckout = vi.fn<NonNullable<OnlinePaymentProvider["inspectCheckout"]>>();
    const createCheckout = vi
      .fn<OnlinePaymentProvider["createCheckout"]>()
      .mockRejectedValueOnce(new Error("Synthetic creation timeout"))
      .mockResolvedValue(session);
    const adapter = { ...provider, createCheckout, inspectCheckout };
    const paused = { ...adapter, acceptsNewCheckouts: false };
    const lock = academy.collection("paymentInvoiceLocks").doc(invoice.invoiceId);
    const retry = { ...input, requestId: randomUUID() };

    await expect(refreshOnlineCheckout(db, actor, request, adapter, finance)).resolves.toEqual({
      checkout: null,
    });
    await expect(prepareOnlineCheckout(db, actor, input, paused)).rejects.toMatchObject({
      code: "failed-precondition",
    });
    expect(createCheckout).not.toHaveBeenCalled();
    expect((await academy.collection("onlineCheckouts").get()).size).toBe(0);
    expect((await lock.get()).exists).toBe(false);
    const checkout = await prepareOnlineCheckout(db, actor, input, adapter);
    expect(checkout).toMatchObject({
      status: "review_required",
      failureCode: "provider_session_uncertain",
    });
    await expect(prepareOnlineCheckout(db, actor, input, paused)).resolves.toEqual(checkout);
    expect(createCheckout).toHaveBeenCalledTimes(1);

    await expect(
      refreshOnlineCheckout(
        db,
        { ...actor, userId: "other-payer" as UserActorContext["userId"] },
        request,
        paused,
        finance,
      ),
    ).rejects.toMatchObject({ code: "permission-denied" });
    expect(inspectCheckout).not.toHaveBeenCalled();
    inspectCheckout.mockRejectedValueOnce(new Error("Synthetic status timeout"));
    await expect(refreshOnlineCheckout(db, actor, request, paused, finance)).rejects.toMatchObject({
      code: "unavailable",
    });
    inspectCheckout.mockResolvedValueOnce({ status: "pending" });
    await expect(refreshOnlineCheckout(db, actor, request, paused, finance)).resolves.toEqual({
      checkout,
    });
    expect((await lock.get()).get("checkoutId")).toBe(checkout.checkoutId);
    await expect(prepareOnlineCheckout(db, actor, retry, adapter)).rejects.toMatchObject({
      code: "failed-precondition",
    });

    inspectCheckout.mockResolvedValueOnce({ status: "expired" });
    const result = await refreshOnlineCheckout(db, actor, request, paused, finance);
    expect(result.checkout).toMatchObject({
      checkoutId: checkout.checkoutId,
      status: "cancelled",
      failureCode: "provider_checkout_expired",
      checkoutUrl: null,
    });
    expect((await lock.get()).exists).toBe(false);
    await expect(refreshOnlineCheckout(db, actor, request, paused, finance)).resolves.toEqual(
      result,
    );
    const newCheckout = await prepareOnlineCheckout(db, actor, retry, adapter);
    expect(newCheckout).toMatchObject({
      status: "requires_action",
      providerToken: session.providerToken,
    });
    await expect(prepareOnlineCheckout(db, actor, retry, paused)).resolves.toEqual(newCheckout);
    expect(createCheckout).toHaveBeenCalledTimes(2);
    expect((await lock.get()).get("checkoutId")).not.toBe(checkout.checkoutId);
    expect((await academy.collection("payments").get()).size).toBe(0);
  });

  it("settles an authenticated success and keeps the lock during concurrent cancellation", async () => {
    const { db, academy, actor, invoice, finance, input, provider, session } =
      await invoiceFixture();
    const checkout = await prepareOnlineCheckout(db, actor, input, provider);
    const event: VerifiedPaymentEvent = {
      eventId: "inspected-payment-event",
      checkoutId: checkout.checkoutId,
      academyId: actor.academyId,
      providerCheckoutId: session.providerCheckoutId,
      transactionId: "inspected-payment-transaction",
      amountMinor: checkout.amountMinor,
      currency: "GBP",
      status: "succeeded",
      method: "debit_card",
      occurredAt: "2026-12-01T10:01:00.000Z",
    };
    const inspection = vi
      .fn<NonNullable<OnlinePaymentProvider["inspectCheckout"]>>()
      .mockResolvedValueOnce({ status: "succeeded", event })
      .mockResolvedValueOnce({ status: "cancelled" });
    const adapter = { ...provider, inspectCheckout: inspection };
    const record = finance.recordProviderPayment;
    if (!record) throw new Error("Expected a provider-capable FinanceStore");
    const started = deferred<void>();
    const resume = deferred<void>();
    const delayedFinance = {
      ...finance,
      recordProviderPayment: async (input: Parameters<typeof record>[0]) => {
        started.resolve();
        await resume.promise;
        return record(input);
      },
    };
    const request = { invoiceId: invoice.invoiceId };
    const lock = academy.collection("paymentInvoiceLocks").doc(invoice.invoiceId);
    const success = refreshOnlineCheckout(db, actor, request, adapter, delayedFinance);
    const cancellation = (async () => {
      await Promise.race([started.promise, success]);
      try {
        const concurrent = await refreshOnlineCheckout(db, actor, request, adapter, finance);
        expect(concurrent.checkout).toMatchObject({ status: "processing", checkoutUrl: null });
        expect((await lock.get()).get("checkoutId")).toBe(checkout.checkoutId);
      } finally {
        resume.resolve();
      }
    })();
    const [{ checkout: settled }] = await Promise.all([success, cancellation]);

    expect(settled).toMatchObject({ status: "succeeded", checkoutUrl: null });
    expect((await lock.get()).exists).toBe(false);
    await expect(refreshOnlineCheckout(db, actor, request, adapter, finance)).resolves.toEqual({
      checkout: settled,
    });
    expect(inspection).toHaveBeenCalledTimes(2);
    expect(inspection.mock.calls[0]?.[0].providerToken).toBe(session.providerToken);
    await settleOnlinePayment(db, finance, adapter, event);
    expect((await academy.collection("payments").get()).size).toBe(1);
    await expect(
      finance.getInvoice({ academyId: actor.academyId }, invoice.invoiceId),
    ).resolves.toMatchObject({ balanceMinor: 0, invoice: { status: "paid" } });
  });

  it("blocks manual changes to the invoice balance until the payment link is closed", async () => {
    const { db, academy, actor, finance, input, provider } = await invoiceFixture();
    const owner = { ...actor, role: "owner" as const };
    const familyId = "synthetic-family";
    await academy.collection("families").doc(familyId).set({
      familyId,
      academyId: actor.academyId,
      active: true,
    });
    const invoice = await finance.issueManualInvoice({
      academyId: actor.academyId,
      actorId: owner.userId,
      familyId,
      membershipId: null,
      totalMinor: 1000,
      dueAt: "2026-12-15T00:00:00.000Z",
      chargeKind: "manual_adjustment",
      invoiceReference: "synthetic-manual-invoice",
      description: "Synthetic invoice with several payment methods",
    });
    const scope = { academyId: actor.academyId, actorId: owner.userId };
    const request = { invoiceId: invoice.invoiceId };
    const adapter: OnlinePaymentProvider = {
      ...provider,
      inspectCheckout: async () => ({ status: "cancelled" }),
    };
    const pay = {
      ...scope,
      ...request,
      amountMinor: 400,
      method: "cash" as const,
      manualReference: "synthetic-cash-payment",
      occurredAt: "2026-12-01T10:01:00.000Z",
    };

    await prepareOnlineCheckout(db, owner, { ...input, ...request }, adapter);
    await expect(finance.recordManualPayment(pay)).rejects.toMatchObject({ code: "conflict" });
    await expect(finance.voidManualInvoice({ ...scope, ...request })).rejects.toMatchObject({
      code: "conflict",
    });
    await refreshOnlineCheckout(db, owner, request, adapter, finance);
    const payment = await finance.recordManualPayment(pay);
    await prepareOnlineCheckout(
      db,
      owner,
      { ...input, ...request, requestId: randomUUID() },
      adapter,
    );

    await expect(finance.recordManualPayment(pay)).resolves.toEqual(payment);
    const update = {
      ...scope,
      paymentId: payment.paymentId,
      actorName: "Synthetic Owner",
      reason: "Correct the amount logged by the office",
    };
    const edit = { ...update, amountMinor: 300, requestId: randomUUID() };
    const voidRequest = { ...update, requestId: randomUUID() };
    await expect(finance.editManualPayment(edit)).rejects.toMatchObject({ code: "conflict" });
    await expect(finance.voidManualPayment(voidRequest)).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(finance.getInvoice(scope, invoice.invoiceId)).resolves.toMatchObject({
      balanceMinor: 600,
    });

    await refreshOnlineCheckout(db, owner, request, adapter, finance);
    await finance.editManualPayment(edit);
    await expect(finance.getInvoice(scope, invoice.invoiceId)).resolves.toMatchObject({
      balanceMinor: 700,
    });
    await finance.voidManualPayment(voidRequest);
    await expect(finance.getInvoice(scope, invoice.invoiceId)).resolves.toMatchObject({
      balanceMinor: 1000,
    });
  });
});
