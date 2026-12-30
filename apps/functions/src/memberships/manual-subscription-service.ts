import { canonicalMemberIdentityIds } from "../members/member-identity-resolution.js";
import { createMemberDirectoryReadTransaction } from "../members/member-directory-firestore.js";
import { createHash } from "node:crypto";
import type { DocumentSnapshot, Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import type { UserActorContext } from "@bpt-jersey/domain";
import type { AuditEventDraft } from "@bpt-jersey/domain/audit";
import { parseStudentProfile } from "@bpt-jersey/domain/profiles";
import { parseFamilyRecord } from "@bpt-jersey/domain/families";
import { parsePlanRecord } from "@bpt-jersey/domain/memberships";
import { parseMembershipRecord } from "@bpt-jersey/domain/memberships/lifecycle";
import {
  calculateInvoiceBalance,
  parseInvoiceRecord,
  parseManualPaymentRecord,
  type InvoiceRecord,
} from "@bpt-jersey/domain/finance";
import {
  editableSubscriptionSchema,
  manualSubscriptionSchema,
  subscriptionBillingSchema,
  type ManualSubscriptionInput,
} from "@bpt-jersey/domain/memberships/admin";
import {
  lastReminderOf,
  membershipReminderStateSchema,
} from "@bpt-jersey/domain/memberships/payment-reminders";
import { appendAuditEventInTransaction } from "../audit/audit-writer.js";
import type { OnlineSettlement } from "../payments/payables.js";
import { expiryNotificationId } from "../notifications/notification-identifiers.js";

function fail(message: string): never {
  throw new HttpsError("failed-precondition", message);
}

function operationalDocument(document: DocumentSnapshot): boolean {
  const source: unknown = document.get("source");
  if (source === "legacy-import") return false;
  if (source !== undefined) fail("Unsupported record source.");
  return true;
}

function memberInvoices(
  documents: readonly DocumentSnapshot[],
  academyId: string,
  membershipId: string,
  familyId: string,
  operationalOnly = false,
): InvoiceRecord[] {
  if (documents.length > 100) fail("Full billing history is available in Billing.");
  return documents
    .filter((document) => !operationalOnly || operationalDocument(document))
    .map((document) => {
      const parsed = parseInvoiceRecord(document.data());
      if (
        !parsed.ok ||
        parsed.value.invoiceId !== document.id ||
        parsed.value.academyId !== academyId ||
        parsed.value.membershipId !== membershipId ||
        parsed.value.familyId !== familyId
      )
        fail("Invalid invoice record.");
      return parsed.value;
    })
    .sort((a, b) => Date.parse(b.dueAt) - Date.parse(a.dueAt));
}

function currentInvoiceFor(invoices: readonly InvoiceRecord[], administration: DocumentSnapshot) {
  if (administration.exists) {
    const id: unknown = administration.get("invoiceId");
    if (
      id === null &&
      (administration.get("complimentary") === true ||
        administration.get("payAsYouGo") === true ||
        typeof administration.get("previousPaymentRecordId") === "string")
    )
      return null;
    const linked = invoices.find((invoice) => invoice.invoiceId === id);
    if (!linked) fail("Billing link is invalid.");
    return linked;
  }
  // Older subscriptions were created through Billing, before the office link existed.
  return (
    invoices.find((invoice) => invoice.status === "open" || invoice.status === "partially_paid") ??
    invoices.find((invoice) => invoice.status !== "void") ??
    null
  );
}

/** Membership and its office settlement commit together. No payment provider is called. */
export async function saveManualSubscription(
  db: Firestore,
  actor: UserActorContext,
  raw: ManualSubscriptionInput,
  online?: OnlineSettlement,
) {
  return db.runTransaction((transaction) =>
    saveManualSubscriptionInTransaction(db, transaction, actor, raw, undefined, online),
  );
}

/** Compose a manual subscription into a wider Firestore transaction. */
export async function saveManualSubscriptionInTransaction(
  db: Firestore,
  tx: Transaction,
  actor: UserActorContext,
  raw: ManualSubscriptionInput,
  application?: { proofId: string; confirmSeparateTransfer: boolean },
  /** Already confirmed by the payment provider; read by the server, never sent by a client. */
  online?: OnlineSettlement,
) {
  if (actor.role !== "owner" && actor.role !== "administrator")
    throw new HttpsError("permission-denied", "Office access is required.");
  const input = manualSubscriptionSchema.parse(raw);
  const base = db.doc(`academies/${actor.academyId}`);
  const ref = (collection: string, id: string) => base.collection(collection).doc(id);
  const membershipId = input.membershipId ?? `manual-${input.requestId}`;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ actorId: actor.userId, input }))
    .digest("hex");
  {
    const [staff, roleLock] = await Promise.all([
      tx.get(ref("users", actor.userId)),
      tx.get(ref("adminRoleLocks", actor.userId)),
    ]);
    if (
      !staff.exists ||
      roleLock.exists ||
      staff.get("userId") !== actor.userId ||
      staff.get("academyId") !== actor.academyId ||
      staff.get("active") !== true ||
      staff.get("status") !== "active" ||
      staff.get("adminRole") !== actor.role
    ) {
      throw new HttpsError("permission-denied", "Current office access is required.");
    }
    const identityIds = await canonicalMemberIdentityIds(
      createMemberDirectoryReadTransaction(db, tx),
      actor.academyId,
      input.studentId,
    );
    if (identityIds[0] !== input.studentId)
      fail("Open the canonical member before editing subscriptions.");
    const receiptRef = ref("membershipChanges", input.requestId);
    const receipt = await tx.get(receiptRef);
    if (receipt.exists) {
      if (receipt.get("fingerprint") !== fingerprint)
        throw new HttpsError("already-exists", "Request ID is already used.");
      return editableSubscriptionSchema.parse(receipt.get("result"));
    }
    const membershipRef = ref("memberships", membershipId);
    const administrationRef = ref("membershipAdministration", membershipId);
    const existingPages = await Promise.all(
      identityIds.map((id) =>
        tx.get(base.collection("memberships").where("studentId", "==", id).limit(101)),
      ),
    );
    const existing = {
      docs: existingPages.flatMap((page) => page.docs),
      size: existingPages.reduce((count, page) => count + page.size, 0),
    };
    const [studentDoc, planDoc, currentDoc, administrationDoc] = await Promise.all([
      tx.get(ref("students", input.studentId)),
      tx.get(ref("plans", input.planId)),
      tx.get(membershipRef),
      tx.get(administrationRef),
    ]);
    const student = parseStudentProfile(studentDoc.data());
    const plan = parsePlanRecord(planDoc.data());
    if (
      !student.ok ||
      student.value.academyId !== actor.academyId ||
      student.value.studentId !== input.studentId ||
      !student.value.active ||
      student.value.status !== "active"
    )
      fail("An active member is required.");
    if (!student.value.familyId) fail("Register the member's billing account first.");
    const family = parseFamilyRecord(
      (await tx.get(ref("families", student.value.familyId))).data(),
    );
    if (
      !family.ok ||
      family.value.academyId !== actor.academyId ||
      family.value.familyId !== student.value.familyId ||
      !family.value.active ||
      family.value.status !== "active"
    )
      fail("An active billing account is required.");
    if (
      !plan.ok ||
      plan.value.academyId !== actor.academyId ||
      plan.value.planId !== input.planId ||
      !plan.value.active
    )
      fail("Choose an active catalogue plan.");
    const transitFree = input.planId === "transit-free";
    if (
      transitFree &&
      (input.endsAt !== null ||
        input.operation === "renew" ||
        input.settlement.kind !== "complimentary")
    )
      fail("Transit Free must be indefinite and complimentary.");
    if (
      input.settlement.kind === "pay-as-you-go" &&
      (input.operation !== "assign" ||
        plan.value.billingPeriod !== "per-session" ||
        plan.value.classSites.length !== 1 ||
        plan.value.classSites[0] !== "West")
    )
      fail("Pay at class is only available for a new West pay-as-you-go subscription.");
    // Office may intentionally grant any active plan. Booking/consent checks remain independent.
    const parsedCurrent = currentDoc.exists ? parseMembershipRecord(currentDoc.data()) : null;
    const current = parsedCurrent?.ok ? parsedCurrent.value : null;
    if (input.operation === "assign") {
      if (
        existing.size > 100 ||
        currentDoc.exists ||
        existing.docs.filter(operationalDocument).some((doc) => doc.get("status") !== "cancelled")
      )
        fail("A subscription already exists. Refresh and edit it.");
    } else if (
      !current ||
      current.academyId !== actor.academyId ||
      current.studentId !== input.studentId ||
      current.familyId !== student.value.familyId ||
      current.status === "cancelled"
    ) {
      fail("Subscription is unavailable.");
    } else if (new Date(current.updatedAt).toISOString() !== input.expectedUpdatedAt) {
      throw new HttpsError("aborted", "Subscription changed. Refresh before saving.");
    }
    if (
      current?.planId === "transit-free" &&
      input.planId !== "transit-free" &&
      input.settlement.kind === "unchanged"
    )
      fail("Choose the payment status when replacing Transit Free.");
    const now = new Date(
      Math.max(Date.now(), current ? Date.parse(current.updatedAt) + 1 : 0),
    ).toISOString();
    if (input.settlement.kind === "paid" && Date.parse(input.settlement.occurredAt) > Date.now())
      fail("Payment date cannot be in the future.");
    const invoiceDocuments = await tx.get(
      base.collection("invoices").where("membershipId", "==", membershipId).limit(101),
    );
    const invoices = memberInvoices(
      invoiceDocuments.docs,
      actor.academyId,
      membershipId,
      student.value.familyId,
    );
    const oldInvoice = currentInvoiceFor(invoices, administrationDoc);
    const settlement = input.settlement;
    if (
      input.operation === "update" &&
      settlement.kind !== "unchanged" &&
      !transitFree &&
      (oldInvoice?.status === "paid" || oldInvoice?.status === "partially_paid")
    )
      fail("Recorded payments are preserved. Renew for a new billing period.");
    if (
      input.operation === "renew" &&
      invoices.some((invoice) => ["open", "partially_paid"].includes(invoice.status))
    )
      fail("Settle the current amount due before renewing.");
    if (
      settlement.kind !== "unchanged" &&
      !transitFree &&
      invoices.some(
        (invoice) =>
          invoice.invoiceId !== oldInvoice?.invoiceId &&
          ["open", "partially_paid"].includes(invoice.status),
      )
    )
      fail("Settle other outstanding invoices in Billing first.");
    const reuseInvoice = input.operation === "update" && oldInvoice?.status === "open";
    const invoiceId = reuseInvoice ? oldInvoice.invoiceId : `manual-${input.requestId}`;
    if (reuseInvoice && settlement.kind !== "unchanged") {
      const lock = await tx.get(ref("paymentInvoiceLocks", invoiceId));
      if (lock.exists) fail("An online payment is in progress for this invoice.");
    }
    let paymentId =
      settlement.kind === "paid"
        ? `payment-${createHash("sha256").update(`${actor.academyId}:${settlement.reference}`).digest("hex").slice(0, 40)}`
        : null;
    let separateTransfer: { priorPaymentId: string; confirmedBy: string } | undefined;
    if (paymentId && settlement.kind === "paid") {
      const prior = await tx.get(ref("payments", paymentId));
      if (application) {
        // Changing the typed reference cannot make an already approved receipt new.
        const used = await tx.get(
          db
            .collection(`academies/${actor.academyId}/membershipApplications`)
            .where("proofId", "==", application.proofId)
            .where("status", "==", "approved")
            .limit(1),
        );
        if (used.size > 0) {
          throw new HttpsError("already-exists", "Evidence already recorded.", {
            reason: "proof_reused",
          });
        }
      }
      if (prior.exists) {
        const payment = parseManualPaymentRecord(prior.data());
        // Only the application review flow may verify a distinct transfer for
        // the same subscription. Never override a payment made by another member.
        if (
          !application ||
          settlement.method !== "bank_transfer" ||
          !payment.ok ||
          payment.value.paymentId !== paymentId ||
          payment.value.academyId !== actor.academyId ||
          payment.value.method !== "bank_transfer" ||
          payment.value.manualReference !== settlement.reference ||
          payment.value.familyId !== student.value.familyId ||
          !invoices.some((invoice) => invoice.invoiceId === payment.value.invoiceId)
        ) {
          throw new HttpsError("already-exists", "Payment reference already recorded.");
        }
        if (!application.confirmSeparateTransfer) {
          throw new HttpsError("already-exists", "Payment reference already recorded.", {
            reason: "reference_reused",
          });
        }
        separateTransfer = { priorPaymentId: paymentId, confirmedBy: actor.userId };
        // Distinct receipts, even on concurrent retries. Keep the submitted bank reference.
        paymentId =
          "payment-" +
          createHash("sha256")
            .update(JSON.stringify([actor.academyId, "separate-transfer", application.proofId]))
            .digest("hex")
            .slice(0, 40);
        if ((await tx.get(ref("payments", paymentId))).exists) {
          throw new HttpsError("already-exists", "Evidence already recorded.", {
            reason: "proof_reused",
          });
        }
      }
    }
    const oldNoticeRef = current?.endsAt
      ? ref("adminNotifications", expiryNotificationId(membershipId, current.endsAt))
      : null;
    const oldNotice = oldNoticeRef ? await tx.get(oldNoticeRef) : null;
    const record = {
      ...(current ?? {
        membershipId,
        academyId: actor.academyId,
        studentId: input.studentId,
        familyId: student.value.familyId,
        schemaVersion: "1",
        createdAt: now,
        createdBy: actor.userId,
      }),
      planId: input.planId,
      // Renewal must preserve access through the remainder of the current paid period.
      startsAt:
        input.operation === "renew" &&
        current &&
        Date.parse(current.startsAt) < Date.parse(input.startsAt)
          ? new Date(current.startsAt).toISOString()
          : input.startsAt,
      endsAt: input.endsAt,
      nextBillingAt: input.endsAt,
      status:
        settlement.kind === "unchanged"
          ? current!.status
          : settlement.kind === "unpaid"
            ? "overdue"
            : "active",
      updatedAt: now,
      updatedBy: actor.userId,
    };
    if (!parseMembershipRecord(record).ok) fail("Subscription dates are invalid.");
    const audit = (action: AuditEventDraft["action"], targetRef: string, purpose: string) =>
      appendAuditEventInTransaction(tx, base.collection("auditEvents").doc(), {
        academyId: actor.academyId,
        actorId: actor.userId,
        action,
        targetRef,
        purpose,
        correlationId: input.requestId,
        ...(action.startsWith("invoice.") || action === "payment.recorded"
          ? {
              amountMinor:
                settlement.kind === "paid" || settlement.kind === "unpaid"
                  ? settlement.amountMinor
                  : oldInvoice!.totalMinor,
              currency: "GBP",
            }
          : {}),
        ...(action === "payment.recorded" && settlement.kind === "paid"
          ? { method: online?.method ?? settlement.method }
          : {}),
      } as AuditEventDraft);
    if (settlement.kind === "paid" || settlement.kind === "unpaid") {
      if (reuseInvoice && oldInvoice.totalMinor !== settlement.amountMinor)
        fail("The amount must match the existing unpaid invoice.");
      const invoice = {
        ...(reuseInvoice ? oldInvoice : {}),
        invoiceId,
        academyId: actor.academyId,
        familyId: student.value.familyId,
        membershipId,
        status: settlement.kind === "paid" ? "paid" : "open",
        totalMinor: settlement.amountMinor,
        currency: "GBP",
        dueAt: input.startsAt,
        paidAt: settlement.kind === "paid" ? settlement.occurredAt : null,
        schemaVersion: 1,
        createdAt: reuseInvoice ? oldInvoice.createdAt : now,
        createdBy: reuseInvoice ? oldInvoice.createdBy : actor.userId,
        updatedAt: now,
        updatedBy: actor.userId,
        chargeKind: "membership",
        sourceRef: null,
        invoiceReference: reuseInvoice ? oldInvoice.invoiceReference : `MANUAL-${input.requestId}`,
        description:
          `${plan.value.displayName}: ${input.startsAt.slice(0, 10)} to ${input.endsAt?.slice(0, 10) ?? "no end date"}`.slice(
            0,
            200,
          ),
      };
      if (!parseInvoiceRecord(invoice).ok) fail("Invoice is invalid.");
      tx.set(ref("invoices", invoiceId), invoice);
      audit(
        reuseInvoice ? "invoice.status.changed" : "invoice.created",
        ref("invoices", invoiceId).path,
        "office subscription settlement",
      );
      if (settlement.kind === "paid" && paymentId) {
        const payment = {
          paymentId,
          academyId: actor.academyId,
          familyId: student.value.familyId,
          invoiceId,
          status: "recorded",
          amountMinor: settlement.amountMinor,
          currency: "GBP",
          method: online?.method ?? settlement.method,
          manualReference: settlement.reference,
          providerReference: online?.providerReference ?? null,
          occurredAt: settlement.occurredAt,
          schemaVersion: 1,
          createdAt: now,
          createdBy: actor.userId,
          updatedAt: now,
          updatedBy: actor.userId,
        };
        if (!parseManualPaymentRecord(payment).ok) fail("Payment is invalid.");
        tx.create(ref("payments", paymentId), payment);
        audit(
          "payment.recorded",
          ref("payments", paymentId).path,
          "office received subscription payment",
        );
      }
      tx.set(administrationRef, {
        invoiceId,
        complimentary: false,
        transitFree: false,
        updatedAt: now,
        updatedBy: actor.userId,
      });
    } else if (settlement.kind === "complimentary") {
      if (reuseInvoice) {
        tx.set(ref("invoices", oldInvoice.invoiceId), {
          ...oldInvoice,
          status: "void",
          updatedAt: now,
          updatedBy: actor.userId,
        });
        audit(
          "invoice.voided",
          ref("invoices", oldInvoice.invoiceId).path,
          "office waived unpaid subscription charge",
        );
      }
      tx.set(administrationRef, {
        invoiceId: null,
        complimentary: true,
        transitFree,
        reason: settlement.reason,
        updatedAt: now,
        updatedBy: actor.userId,
      });
    }
    if (settlement.kind === "pay-as-you-go")
      tx.set(administrationRef, {
        invoiceId: null,
        complimentary: false,
        payAsYouGo: true,
        updatedAt: now,
        updatedBy: actor.userId,
      });
    tx.set(membershipRef, record);
    if (oldNoticeRef && oldNotice?.exists && input.endsAt !== current?.endsAt)
      tx.set(oldNoticeRef, { ...oldNotice.data(), resolvedAt: now, readAt: now });
    const result = editableSubscriptionSchema.parse({
      membershipId,
      studentId: input.studentId,
      planId: record.planId,
      status: record.status,
      startsAt: record.startsAt,
      endsAt: record.endsAt,
      updatedAt: now,
    });
    tx.create(receiptRef, {
      fingerprint,
      result,
      ...(separateTransfer ? { separateTransfer } : {}),
      createdAt: now,
    });
    audit(
      current ? "membership.subscription.updated" : "membership.created",
      membershipRef.path,
      settlement.kind === "complimentary"
        ? transitFree
          ? "transit free: " + settlement.reason
          : "complimentary: " + settlement.reason
        : `manual subscription ${input.operation}`,
    );
    return result;
  }
}

export async function listSubscriptionBilling(db: Firestore, academyId: string, studentId: string) {
  const base = db.doc(`academies/${academyId}`);
  const student = parseStudentProfile(
    (await base.collection("students").doc(studentId).get()).data(),
  );
  if (!student.ok || student.value.academyId !== academyId || student.value.studentId !== studentId)
    throw new HttpsError("not-found", "Member record unavailable.");
  if (!student.value.familyId) return [];
  const memberships = await base
    .collection("memberships")
    .where("studentId", "==", studentId)
    .limit(101)
    .get();
  if (memberships.size > 100) fail("Too many subscriptions. Contact the office.");
  return Promise.all(
    memberships.docs.filter(operationalDocument).map(async (document) => {
      const parsed = parseMembershipRecord(document.data());
      if (
        !parsed.ok ||
        parsed.value.academyId !== academyId ||
        parsed.value.studentId !== studentId ||
        parsed.value.membershipId !== document.id ||
        parsed.value.familyId !== student.value.familyId
      )
        fail("Invalid membership record.");
      const [invoices, administration, reminders] = await Promise.all([
        base.collection("invoices").where("membershipId", "==", document.id).limit(101).get(),
        base.collection("membershipAdministration").doc(document.id).get(),
        base.collection("membershipReminders").doc(document.id).get(),
      ]);
      // A missing or invalid reminder record only means no reminder to show.
      const reminderState = membershipReminderStateSchema.safeParse(reminders.data());
      const validatedInvoices = memberInvoices(
        invoices.docs,
        academyId,
        document.id,
        parsed.value.familyId,
        true,
      );
      const currentInvoice = currentInvoiceFor(validatedInvoices, administration);
      // Firestore supports up to 30 operands in an `in` query. Read receipts in bounded batches.
      const invoiceIds = validatedInvoices.map((invoice) => invoice.invoiceId);
      const chunks = Array.from({ length: Math.ceil(invoiceIds.length / 30) }, (_, index) =>
        invoiceIds.slice(index * 30, index * 30 + 30),
      );
      const receiptPages = await Promise.all(
        chunks.map((ids) =>
          base.collection("payments").where("invoiceId", "in", ids).limit(1001).get(),
        ),
      );
      const receipts = receiptPages.flatMap((page) => {
        if (page.size > 1000) fail("Full payment history is available in Billing.");
        return page.docs.filter(operationalDocument).map((doc) => {
          const payment = parseManualPaymentRecord(doc.data());
          if (
            !payment.ok ||
            payment.value.paymentId !== doc.id ||
            payment.value.academyId !== academyId ||
            payment.value.familyId !== parsed.value.familyId ||
            !invoiceIds.includes(payment.value.invoiceId)
          )
            fail("Invalid payment record.");
          return payment.value;
        });
      });
      return subscriptionBillingSchema.parse({
        membershipId: document.id,
        complimentary: administration.get("complimentary") === true,
        ...(typeof administration.get("previousPaymentRecordId") === "string"
          ? { previousPaymentRecordId: administration.get("previousPaymentRecordId") }
          : {}),
        currentInvoiceId: currentInvoice?.invoiceId ?? null,
        reason: administration.get("reason") ?? null,
        lastReminder: lastReminderOf(reminderState.success ? reminderState.data : null),
        invoices: validatedInvoices
          .map((invoice) => {
            const { invoiceId, status, totalMinor, paidAt, dueAt, description } = invoice;
            const invoiceReceipts = receipts.filter((payment) => payment.invoiceId === invoiceId);
            const payments = invoiceReceipts
              .map(
                ({ paymentId, amountMinor, method, manualReference, occurredAt, auditHistory }) => {
                  const history = (auditHistory ?? []).map((entry) => ({
                    ...entry,
                    editedAt: new Date(entry.editedAt).toISOString(),
                  }));
                  const last = history.at(-1);
                  return {
                    paymentId,
                    invoiceId,
                    amountMinor,
                    method,
                    reference: manualReference,
                    occurredAt: new Date(occurredAt).toISOString(),
                    lastEdit: last
                      ? {
                          editedAt: last.editedAt,
                          editedByName: last.editedByName,
                          reason: last.reason,
                        }
                      : null,
                    auditHistory: history,
                  };
                },
              )
              .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
            return {
              invoiceId,
              status,
              totalMinor,
              paidAt: paidAt ? new Date(paidAt).toISOString() : null,
              dueAt: new Date(dueAt).toISOString(),
              description,
              invoiceReference: invoice.invoiceReference,
              balanceMinor: calculateInvoiceBalance(invoice, invoiceReceipts),
              payments,
            };
          })
          .sort((a, b) => b.dueAt.localeCompare(a.dueAt)),
      });
    }),
  );
}
