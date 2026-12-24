import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { PLAN_CATALOG } from "@bpt-jersey/domain/memberships";
import type { UserActorContext } from "@bpt-jersey/domain";
import type { ManualSubscriptionInput } from "@bpt-jersey/domain/memberships/admin";
import { expiryNotificationId } from "../notifications/notification-identifiers.js";
import {
  listSubscriptionBilling,
  saveManualSubscription,
  saveManualSubscriptionInTransaction,
} from "./manual-subscription-service.js";

const actor = {
  kind: "user",
  academyId: "academy-1",
  userId: "owner-1",
  role: "owner",
} as UserActorContext;
const base = "academies/academy-1/";
const time = "2026-08-01T10:00:00.000Z";
const envelope = {
  academyId: actor.academyId,
  active: true,
  status: "active",
  schemaVersion: "1",
  createdAt: time,
  createdBy: "owner-1",
  updatedAt: time,
  updatedBy: "owner-1",
};
const selectedPlan = PLAN_CATALOG[0]!;
type Data = Record<string, unknown>;
type Ref = {
  path: string;
  id: string;
  field?: string;
  op?: string;
  value?: unknown;
  cap?: number;
  after?: string;
  equalities?: [string, unknown][];
  collection: (name: string) => ReturnType<typeof collection>;
};
function collection(path: string) {
  return {
    doc: (id = randomUUID()) => reference(`${path}/${id}`),
    where: (field: string, op: string, value: unknown) => ({
      limit: (cap: number) => ({ ...reference(path), field, op, value, cap }),
    }),
  };
}
function reference(path: string): Ref {
  return { path, id: path.split("/").at(-1)!, collection: (name) => collection(`${path}/${name}`) };
}
function harness() {
  const records = new Map<string, Data>([
    [
      base + "users/owner-1",
      {
        ...envelope,
        userId: "owner-1",
        adminRole: "owner",
      },
    ],
    [
      base + "students/student-1",
      {
        ...envelope,
        studentId: "student-1",
        familyId: "family-1",
        fullName: "Fixture member",
        dateOfBirth: "1990-01-01",
        participantType: "adult",
        trainingCenter: "Town",
        trainingTimePreferences: ["evening"],
      },
    ],
    [
      base + "families/family-1",
      {
        ...envelope,
        familyId: "family-1",
        primaryContactUserId: "member-1",
        billingContactUserId: "member-1",
      },
    ],
    [base + "plans/" + selectedPlan.planId, { ...selectedPlan, ...envelope }],
  ]);
  delete records.get(base + "plans/" + selectedPlan.planId)!.status;
  const snapshot = (r: Ref, data = records) => ({
    id: r.id,
    exists: data.has(r.path),
    data: () => data.get(r.path),
    get: (key: string) => data.get(r.path)?.[key],
    updateTime: { seconds: 1_700_000_000, nanoseconds: 0 },
  });
  const read = (r: Ref, data = records) => {
    if (!r.field) return snapshot(r, data);
    const docs = [...data]
      .filter(
        ([path, value]) =>
          path.startsWith(r.path + "/") &&
          (r.equalities ?? []).every(([key, expected]) => value[key] === expected) &&
          (r.after === undefined || path.split("/").at(-1)! > r.after) &&
          (r.op === "in"
            ? (r.value as unknown[]).includes(value[r.field!])
            : value[r.field!] === r.value),
      )
      .slice(0, r.cap)
      .map(([path]) => snapshot(reference(path), data));
    return { docs, size: docs.length };
  };
  function readable(r: Ref): object {
    return {
      ...r,
      get: async () => read(r),
      collection: (name: string) => ({
        doc: (id = randomUUID()) => readable(reference(`${r.path}/${name}/${id}`)),
        where: (field: string, op: string, value: unknown) => ({
          limit: (cap: number) =>
            readable({ ...reference(`${r.path}/${name}`), field, op, value, cap }),
        }),
      }),
    };
  }
  const db = {
    doc: (path: string) => readable(reference(path)),

    collection: (path: string) => {
      const query = {
        ...reference(path),
        orderBy: () => query,
        where: (field: string, op: string, value: unknown) => {
          if (op === "==") (query.equalities ??= []).push([field, value]);
          query.field = field;
          query.op = op;
          query.value = value;
          return query;
        },
        startAfter: (after: string) => {
          query.after = after;
          return query;
        },
        limit: (cap: number) => {
          query.cap = cap;
          return query;
        },
      } as Ref & {
        orderBy: () => unknown;
        where: (field: string, op: string, value: unknown) => unknown;
        startAfter: (after: string) => unknown;
        limit: (cap: number) => unknown;
      };
      return query;
    },
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const staged = new Map(records);
      let wrote = false;
      const tx = {
        get: async (r: Ref) => {
          if (wrote) throw Error("Read after write");
          return read(r, staged);
        },
        set: (r: Ref, d: Data) => {
          wrote = true;
          staged.set(r.path, d);
        },
        create: (r: Ref, d: Data) => {
          if (staged.has(r.path)) throw Error("Duplicate document");
          wrote = true;
          staged.set(r.path, d);
        },
      };
      const result = await fn(tx);
      records.clear();
      for (const [p, d] of staged) records.set(p, d);
      return result;
    },
  } as unknown as Firestore;
  return { db, records };
}
function input(settlement: ManualSubscriptionInput["settlement"]): ManualSubscriptionInput {
  return {
    studentId: "student-1",
    membershipId: null,
    expectedUpdatedAt: null,
    requestId: randomUUID(),
    operation: "assign",
    planId: selectedPlan.planId,
    startsAt: time,
    endsAt: "2027-08-01T10:00:00.000Z",
    settlement,
  };
}
const paid = {
  kind: "paid",
  amountMinor: 6000,
  method: "cash",
  reference: "CASH-1",
  occurredAt: time,
} as const;
describe("office subscription settlements", () => {
  it("requires explicit verification of a separate bank transfer and never reuses its proof", async () => {
    const h = harness();
    const first = input({ ...paid, method: "bank_transfer" });
    const existing = await saveManualSubscription(h.db, actor, first);
    const renewal = {
      ...first,
      requestId: randomUUID(),
      operation: "renew" as const,
      membershipId: existing.membershipId,
      expectedUpdatedAt: existing.updatedAt,
      startsAt: existing.endsAt!,
      endsAt: "2027-09-01T10:00:00.000Z",
    };
    const approve = (confirmSeparateTransfer: boolean) =>
      h.db.runTransaction((tx) =>
        saveManualSubscriptionInTransaction(h.db, tx, actor, renewal, {
          proofId: "b".repeat(64),
          confirmSeparateTransfer,
        }),
      );
    await expect(saveManualSubscription(h.db, actor, renewal)).rejects.toMatchObject({
      code: "already-exists",
    });
    await expect(approve(false)).rejects.toMatchObject({ details: { reason: "reference_reused" } });
    const prior = base + "membershipApplications/old";
    h.records.set(prior, {
      status: "approved",
      proofId: "b".repeat(64),
      studentId: first.studentId,
    });
    await expect(
      h.db.runTransaction((tx) =>
        saveManualSubscriptionInTransaction(
          h.db,
          tx,
          actor,
          {
            ...renewal,
            settlement: { ...first.settlement, reference: "DIFFERENT" },
          },
          { proofId: "b".repeat(64), confirmSeparateTransfer: false },
        ),
      ),
    ).rejects.toMatchObject({ details: { reason: "proof_reused" } });
    await expect(approve(true)).rejects.toMatchObject({ details: { reason: "proof_reused" } });
    h.records.set(prior, {
      status: "rejected",
      proofId: "b".repeat(64),
      studentId: first.studentId,
    });
    const saved = await approve(true);
    expect(await approve(true)).toEqual(saved);
    expect([...h.records.keys()].filter((p) => p.includes("/payments/"))).toHaveLength(2);
    expect(h.records.get(base + "membershipChanges/" + renewal.requestId)).toMatchObject({
      separateTransfer: { confirmedBy: actor.userId },
    });
  });
  it("activates West PAYG without an invoice or complimentary access and replays once", async () => {
    const h = harness();
    const command = { ...input({ kind: "pay-as-you-go" }), endsAt: null };
    const saved = await saveManualSubscription(h.db, actor, command);
    expect(saved.status).toBe("active");
    expect(h.records.get(base + "membershipAdministration/" + saved.membershipId)).toMatchObject({
      invoiceId: null,
      complimentary: false,
      payAsYouGo: true,
    });
    expect(
      [...h.records.keys()].some(
        (path) => path.includes("/payments/") || path.includes("/invoices/"),
      ),
    ).toBe(false);
    const count = h.records.size;
    expect(await saveManualSubscription(h.db, actor, command)).toEqual(saved);
    expect(h.records.size).toBe(count);
  });
  it("does not accept the PAYG exception for a monthly plan", async () => {
    const h = harness();
    const before = h.records.size;
    await expect(
      saveManualSubscription(h.db, actor, {
        ...input({ kind: "pay-as-you-go" }),
        planId: "town-adult",
      }),
    ).rejects.toThrow();
    expect(h.records.size).toBe(before);
  });
  it.each(["owner", "administrator"] as const)(
    "%s assigns membership and records payment without a member login",
    async (role) => {
      const h = harness();
      h.records.get(base + "users/owner-1")!.adminRole = role;
      const family = h.records.get(base + "families/family-1")!;
      h.records.set(base + "families/family-1", {
        ...family,
        primaryContactUserId: null,
        billingContactUserId: null,
      });
      const command = input(paid);
      const saved = await saveManualSubscription(h.db, { ...actor, role }, command);
      expect(saved.status).toBe("active");
      expect(saved.planId).toBe(selectedPlan.planId);
      expect(h.records.get(base + "students/student-1")?.userId).toBeUndefined();
      expect(h.records.get(base + "invoices/manual-" + command.requestId)?.status).toBe("paid");
      expect([...h.records].filter(([path]) => path.includes("/payments/"))).toHaveLength(1);
      expect(await saveManualSubscription(h.db, { ...actor, role }, command)).toEqual(saved);
      expect([...h.records].filter(([path]) => path.includes("/payments/"))).toHaveLength(1);
    },
  );

  it("commits paid subscription, invoice and receipt together and replays once", async () => {
    const h = harness();
    const command = input(paid);
    const saved = await saveManualSubscription(h.db, actor, command);
    expect(saved.status).toBe("active");
    const count = h.records.size;
    expect(await saveManualSubscription(h.db, actor, command)).toEqual(saved);
    expect(h.records.size).toBe(count);
    expect([...h.records].filter(([p]) => p.includes("/payments/"))).toHaveLength(1);
    expect(h.records.get(base + "invoices/manual-" + command.requestId)?.status).toBe("paid");
  });
  it("grants free access without inventing a payment", async () => {
    const h = harness();
    const saved = await saveManualSubscription(
      h.db,
      actor,
      input({ kind: "complimentary", reason: "Office scholarship" }),
    );
    expect(saved.status).toBe("active");
    expect(
      [...h.records.keys()].some((p) => p.includes("/payments/") || p.includes("/invoices/")),
    ).toBe(false);
    expect(
      h.records.get(base + "membershipAdministration/" + saved.membershipId)?.complimentary,
    ).toBe(true);
  });
  it("protects an open invoice until the online checkout releases its lock", async () => {
    const h = harness();
    const command = input({ kind: "unpaid", amountMinor: 6000 });
    const pending = await saveManualSubscription(h.db, actor, command);
    const update = {
      ...command,
      operation: "update" as const,
      requestId: randomUUID(),
      membershipId: pending.membershipId,
      expectedUpdatedAt: pending.updatedAt,
    };
    const lockPath = base + "paymentInvoiceLocks/manual-" + command.requestId;
    h.records.set(lockPath, { checkoutId: "active-checkout" });
    const before = structuredClone(h.records);
    for (const settlement of [
      paid,
      command.settlement,
      { kind: "complimentary", reason: "Office scholarship" } as const,
    ]) {
      await expect(saveManualSubscription(h.db, actor, { ...update, settlement })).rejects.toThrow(
        "An online payment is in progress",
      );
      expect(h.records).toEqual(before);
    }
    h.records.delete(lockPath);
    await expect(
      saveManualSubscription(h.db, actor, { ...update, settlement: paid }),
    ).resolves.toMatchObject({ status: "active" });
  });
  it("settles an unpaid period and activates the same membership without a second invoice", async () => {
    const h = harness();
    const command = input({ kind: "unpaid", amountMinor: 6000 });
    const pending = await saveManualSubscription(h.db, actor, command);
    expect(pending.status).toBe("overdue");
    const saved = await saveManualSubscription(h.db, actor, {
      ...command,
      operation: "update",
      requestId: randomUUID(),
      membershipId: pending.membershipId,
      expectedUpdatedAt: pending.updatedAt,
      settlement: paid,
    });
    expect(saved.status).toBe("active");
    expect([...h.records.keys()].filter((p) => p.includes("/invoices/"))).toHaveLength(1);
  });
  it("rejects stale updates and a second assignment without partial writes", async () => {
    const h = harness();
    const command = input(paid);
    const saved = await saveManualSubscription(h.db, actor, command);
    const before = new Map(h.records);
    await expect(
      saveManualSubscription(h.db, actor, { ...command, requestId: randomUUID() }),
    ).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(
      saveManualSubscription(h.db, actor, {
        ...command,
        operation: "update",
        membershipId: saved.membershipId,
        expectedUpdatedAt: time,
        requestId: randomUUID(),
        settlement: { kind: "unchanged" },
      }),
    ).rejects.toMatchObject({ code: "aborted" });
    expect(h.records).toEqual(before);
  });
  it("denies non-office actors and cross-tenant member records", async () => {
    const h = harness();
    const command = input(paid);
    await expect(
      saveManualSubscription(h.db, { ...actor, role: "adultStudent" }, command),
    ).rejects.toMatchObject({ code: "permission-denied" });
    h.records.get(base + "students/student-1")!.academyId = "another-academy";
    await expect(saveManualSubscription(h.db, actor, command)).rejects.toMatchObject({
      code: "failed-precondition",
    });
    expect([...h.records.keys()].some((p) => p.includes("/payments/"))).toBe(false);
  });
  it("changes an active plan without charging again and preserves paid history", async () => {
    const h = harness();
    const command = input(paid);
    const saved = await saveManualSubscription(h.db, actor, command);
    const alternate = PLAN_CATALOG[1]!;
    h.records.set(base + "plans/" + alternate.planId, { ...alternate, ...envelope });
    delete h.records.get(base + "plans/" + alternate.planId)!.status;
    const edited = await saveManualSubscription(h.db, actor, {
      ...command,
      operation: "update",
      membershipId: saved.membershipId,
      expectedUpdatedAt: saved.updatedAt,
      requestId: randomUUID(),
      planId: alternate.planId,
      settlement: { kind: "unchanged" },
    });
    expect(edited.planId).toBe(alternate.planId);
    expect([...h.records.keys()].filter((p) => p.includes("/payments/"))).toHaveLength(1);
    const before = new Map(h.records);
    await expect(
      saveManualSubscription(h.db, actor, {
        ...command,
        operation: "update",
        membershipId: edited.membershipId,
        expectedUpdatedAt: edited.updatedAt,
        requestId: randomUUID(),
        settlement: { kind: "unpaid", amountMinor: 6000 },
      }),
    ).rejects.toMatchObject({ code: "failed-precondition" });
    expect(h.records).toEqual(before);
  });
});

it("renews without interrupting access before the existing period ends", async () => {
  const h = harness();
  const initial = input(paid);
  const current = await saveManualSubscription(h.db, actor, initial);
  const noticePath =
    base + "adminNotifications/" + expiryNotificationId(current.membershipId, current.endsAt!);
  h.records.set(noticePath, { readAt: null, resolvedAt: null });
  const renewed = await saveManualSubscription(h.db, actor, {
    ...initial,
    requestId: randomUUID(),
    membershipId: current.membershipId,
    expectedUpdatedAt: current.updatedAt,
    operation: "renew",
    startsAt: current.endsAt!,
    endsAt: "2027-09-01T10:00:00.000Z",
    settlement: { kind: "complimentary", reason: "One extra month" },
  });
  expect(h.records.get(noticePath)?.resolvedAt).toBe(renewed.updatedAt);
  const [billing] = await listSubscriptionBilling(h.db, actor.academyId, current.studentId);
  expect(billing).toMatchObject({ complimentary: true, currentInvoiceId: null });
  expect(billing?.invoices[0]?.payments).toEqual([
    expect.objectContaining({ amountMinor: 6000, reference: "CASH-1" }),
  ]);
  expect(renewed.startsAt).toBe(current.startsAt);
  expect(renewed.endsAt).toBe("2027-09-01T10:00:00.000Z");
  expect(renewed.status).toBe("active");
  expect([...h.records].filter(([path]) => path.includes("/payments/"))).toHaveLength(1);
});

it("settles an existing Billing invoice without an office link and exposes the actual receipt", async () => {
  const h = harness();
  const command = input({ kind: "unpaid", amountMinor: 6000 });
  const current = await saveManualSubscription(h.db, actor, command);
  h.records.delete(base + "membershipAdministration/" + current.membershipId);
  const [before] = await listSubscriptionBilling(h.db, actor.academyId, current.studentId);
  expect(before?.currentInvoiceId).toBe("manual-" + command.requestId);
  const saved = await saveManualSubscription(h.db, actor, {
    ...command,
    operation: "update",
    membershipId: current.membershipId,
    expectedUpdatedAt: current.updatedAt,
    requestId: randomUUID(),
    settlement: paid,
  });
  const [billing] = await listSubscriptionBilling(h.db, actor.academyId, saved.studentId);
  expect(saved.status).toBe("active");
  expect(billing?.invoices).toHaveLength(1);
  expect(billing?.invoices[0]).toMatchObject({
    status: "paid",
    payments: [expect.objectContaining({ reference: "CASH-1" })],
  });
});

it("exposes each payment's invoice, its edit trail and the invoice's open balance", async () => {
  const h = harness();
  const saved = await saveManualSubscription(h.db, actor, input(paid));
  const [paymentPath, payment] = [...h.records].find(([path]) => path.includes("/payments/"))!;
  const [invoicePath, invoice] = [...h.records].find(([path]) => path.includes("/invoices/"))!;
  h.records.set(invoicePath, {
    ...invoice,
    totalMinor: 8000,
    status: "partially_paid",
    paidAt: null,
  });
  const first = {
    editedAt: "2026-08-02T09:00:00.000Z",
    editedBy: "owner-1",
    editedByName: "Ana Office",
    reason: "Cash was miscounted at the desk",
    previousValues: { amountMinor: 7000 },
  };
  const second = {
    ...first,
    editedAt: "2026-08-03T09:00:00.000Z",
    reason: "Paid by transfer, not cash",
    previousValues: { method: "bank_transfer" },
  };
  h.records.set(paymentPath, { ...payment, auditHistory: [first, second] });
  const [billing] = await listSubscriptionBilling(h.db, actor.academyId, saved.studentId);
  expect(billing?.invoices[0]).toMatchObject({
    invoiceId: invoice.invoiceId,
    invoiceReference: invoice.invoiceReference,
    balanceMinor: 2000,
    payments: [
      {
        paymentId: payment.paymentId,
        invoiceId: invoice.invoiceId,
        lastEdit: {
          editedAt: second.editedAt,
          editedByName: "Ana Office",
          reason: "Paid by transfer, not cash",
        },
        auditHistory: [first, second],
      },
    ],
  });
});

it("shows an unedited payment with no edit and an empty trail", async () => {
  const h = harness();
  const saved = await saveManualSubscription(h.db, actor, input(paid));
  const [billing] = await listSubscriptionBilling(h.db, actor.academyId, saved.studentId);
  expect(billing?.invoices[0]).toMatchObject({
    balanceMinor: 0,
    payments: [{ lastEdit: null, auditHistory: [] }],
  });
});

it("distinguishes an absent student from an existing student without a billing family", async () => {
  const h = harness();
  delete h.records.get(base + "students/student-1")!.familyId;
  expect(await listSubscriptionBilling(h.db, actor.academyId, "student-1")).toEqual([]);
  await expect(listSubscriptionBilling(h.db, actor.academyId, "missing")).rejects.toMatchObject({
    code: "not-found",
  });
});

it("excludes imported memberships, invoices and receipts before parsing and current selection", async () => {
  const h = harness();
  const saved = await saveManualSubscription(h.db, actor, input(paid));
  h.records.delete(base + "membershipAdministration/" + saved.membershipId);
  h.records.set(base + "memberships/imported", { studentId: "student-1", source: "legacy-import" });
  h.records.set(base + "invoices/imported", {
    membershipId: saved.membershipId,
    source: "legacy-import",
  });
  const invoice = [...h.records].find(([path]) => path.includes("/invoices/manual-"))!;
  h.records.set(base + "payments/imported", {
    invoiceId: invoice[1].invoiceId,
    source: "legacy-import",
  });
  h.records.set(base + "invoices/sibling", { membershipId: "sibling-membership", status: "open" });
  h.records.set(base + "payments/sibling", { invoiceId: "sibling", amountMinor: 9999 });
  const before = new Map(h.records);
  const billing = await listSubscriptionBilling(h.db, actor.academyId, "student-1");
  expect(billing).toHaveLength(1);
  expect(billing[0]).toMatchObject({
    membershipId: saved.membershipId,
    currentInvoiceId: invoice[1].invoiceId,
  });
  expect(billing[0]!.invoices).toHaveLength(1);
  expect(billing[0]!.invoices[0]!.payments).toEqual([
    expect.objectContaining({ amountMinor: 6000, reference: "CASH-1" }),
  ]);
  expect(h.records).toEqual(before);
});

it.each([
  "unknown-source",
  "invalid-live",
  "historical-pointer",
  "membership-cap",
  "invoice-cap",
  "receipt-cap",
])("fails safely for %s without finance writes", async (scenario) => {
  const h = harness();
  const saved = await saveManualSubscription(h.db, actor, input(paid));
  const invoice = [...h.records].find(([path]) => path.includes("/invoices/"))!;
  if (scenario === "unknown-source") invoice[1].source = "unknown";
  if (scenario === "invalid-live") invoice[1].familyId = "wrong-family";
  if (scenario === "historical-pointer") invoice[1].source = "legacy-import";
  const collectionName =
    scenario === "membership-cap"
      ? "memberships"
      : scenario === "invoice-cap"
        ? "invoices"
        : "payments";
  if (scenario.endsWith("-cap")) {
    for (let i = 0; i < (scenario === "receipt-cap" ? 1001 : 101); i++)
      h.records.set(base + collectionName + "/extra-" + i, {
        studentId: "student-1",
        membershipId: saved.membershipId,
        invoiceId: invoice[1].invoiceId,
        source: "legacy-import",
      });
  }
  const before = new Map(h.records);
  await expect(listSubscriptionBilling(h.db, actor.academyId, "student-1")).rejects.toMatchObject({
    code: "failed-precondition",
  });
  expect(h.records).toEqual(before);
});

describe("previous membership payment linkage", () => {
  // The office can no longer link a previous payment (ADR-009 follow-up S), but coverage linked
  // before then keeps its office record, so Billing must still list it without an invoice.
  it("still lists coverage linked to a previous payment, without an invoice", async () => {
    const h = harness();
    const saved = await saveManualSubscription(
      h.db,
      actor,
      input({ kind: "complimentary", reason: "Synthetic linked coverage" }),
    );
    h.records.set(base + "membershipAdministration/" + saved.membershipId, {
      invoiceId: null,
      complimentary: false,
      previousPaymentRecordId: "123",
      confirmedStartsAt: saved.startsAt,
      confirmedEndsAt: saved.endsAt,
      reason: "Previous payment verified by the office; original payment history retained.",
      updatedAt: time,
      updatedBy: actor.userId,
    });
    expect(await listSubscriptionBilling(h.db, actor.academyId, "student-1")).toEqual([
      expect.objectContaining({
        complimentary: false,
        previousPaymentRecordId: "123",
        currentInvoiceId: null,
        invoices: [],
      }),
    ]);
  });
});

describe("Transit Free subscription", () => {
  it("requires complimentary indefinite coverage and creates no charge", async () => {
    const h = harness();
    const transit = PLAN_CATALOG.find((plan) => plan.planId === "transit-free")!;
    h.records.set(base + "plans/transit-free", { ...transit, ...envelope });
    delete h.records.get(base + "plans/transit-free")!.status;
    const command = {
      ...input({ kind: "complimentary", reason: "Transit Free indefinite access" }),
      planId: "transit-free" as const,
      endsAt: null,
    };
    const saved = await saveManualSubscription(h.db, actor, command);
    expect(saved).toMatchObject({ planId: "transit-free", status: "active", endsAt: null });
    expect(h.records.get(base + "membershipAdministration/" + saved.membershipId)).toMatchObject({
      invoiceId: null,
      complimentary: true,
      transitFree: true,
    });
    expect(
      [...h.records.keys()].some(
        (path) => path.includes("/invoices/") || path.includes("/payments/"),
      ),
    ).toBe(false);

    for (const invalid of [
      { ...command, requestId: randomUUID(), endsAt: "2027-01-01T00:00:00.000Z" },
      { ...command, requestId: randomUUID(), settlement: paid },
      { ...command, requestId: randomUUID(), operation: "renew" as const },
    ]) {
      await expect(saveManualSubscription(h.db, actor, invalid)).rejects.toThrow();
    }
  });
  it("lets an administrator assign Transit Free", async () => {
    const h = harness();
    const transit = PLAN_CATALOG.find((plan) => plan.planId === "transit-free")!;
    h.records.set(base + "plans/transit-free", { ...transit, ...envelope });
    delete h.records.get(base + "plans/transit-free")!.status;
    h.records.get(base + "users/owner-1")!.adminRole = "administrator";
    const command = {
      ...input({ kind: "complimentary", reason: "Transit Free indefinite access" }),
      planId: "transit-free" as const,
      endsAt: null,
    };
    await expect(
      saveManualSubscription(h.db, { ...actor, role: "administrator" }, command),
    ).resolves.toMatchObject({ planId: "transit-free", endsAt: null });
  });
});
