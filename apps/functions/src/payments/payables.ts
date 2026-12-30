import type { Firestore, Transaction } from "firebase-admin/firestore";
import { z } from "zod";
import type { Course, CourseEnrolment } from "@bpt-jersey/domain/courses";
import {
  enrolmentPaymentTotal,
  parseEnrolmentRequestRecord,
} from "@bpt-jersey/domain/members/enrolment-requests";
import { membershipApplicationSchema } from "@bpt-jersey/domain/memberships/intro-conversion";
import { onlinePaymentMethods, type OnlinePaymentMethod } from "@bpt-jersey/domain/payments";
import { parseShopOrderRecord } from "@bpt-jersey/domain/shop";

/**
 * What a person can pay online before an invoice exists: a registration, a plan request, a course
 * place or a shop order. The checkout stores the payable id where it would store an invoice id.
 * Confirmed money lands in `onlinePayments/{payableId}`; the office approval that follows writes
 * the ledger, exactly as it does for a checked bank transfer.
 */
const kinds = [
  ["enrolment", /^enrolment-[0-9a-f-]{36}$/iu],
  ["application", /^(?:plan|intro)-application-[0-9a-f-]{36}$/iu],
  ["course", /^course-place-[0-9a-f-]{36}$/iu],
  ["order", /^order-[A-Za-z0-9._:-]{1,122}$/u],
] as const;
export type PayableKind = (typeof kinds)[number][0];

export function payableKind(id: string): PayableKind | null {
  return kinds.find(([, pattern]) => pattern.test(id))?.[0] ?? null;
}

const returnPaths: Readonly<Record<PayableKind, string>> = {
  enrolment: "/enrol",
  application: "/account/membership",
  course: "/account/courses",
  order: "/shop",
};
export const payableReturnUrl = (kind: PayableKind) =>
  `https://www.bptjersey.com${returnPaths[kind]}`;

export type Payable = Readonly<{
  ownerId: string;
  amountMinor: number;
  /** A new payment may start. */
  payable: boolean;
  /** A payment confirmed now still belongs to a live record. */
  live: boolean;
  name: string;
  email: string;
  /** Keeps the record alive while the payer is on the provider's page. */
  hold?: (tx: Transaction, now: string) => void;
  /** Moves the record on once the money is confirmed. */
  settle?: (tx: Transaction, now: string, reference: string) => void;
}>;

const idSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u);
export const holdMilliseconds = 40 * 60_000; // The hosted link expires after 30 minutes.

export async function readPayable(
  db: Firestore,
  tx: Transaction,
  academyId: string,
  payableId: string,
): Promise<Payable | null> {
  const base = `academies/${idSchema.parse(academyId)}`;
  const kind = payableKind(payableId);
  if (kind === "enrolment") {
    const ref = db.doc(`${base}/enrolmentRequests/${payableId}`);
    const parsed = parseEnrolmentRequestRecord((await tx.get(ref)).data());
    if (!parsed.ok || parsed.value.academyId !== academyId) return null;
    const request = parsed.value;
    const amountMinor = request.planSelections ? enrolmentPaymentTotal(request.planSelections) : 0;
    return {
      ownerId: request.submittedBy,
      amountMinor,
      payable:
        amountMinor > 0 && !request.payment && ["submitted", "returned"].includes(request.status),
      live: !["withdrawn", "approved"].includes(request.status),
      name: request.applicant.fullName,
      email: request.applicant.email ?? "",
    };
  }
  if (kind === "application") {
    const ref = db.doc(`${base}/membershipApplications/${payableId}`);
    const parsed = membershipApplicationSchema.safeParse((await tx.get(ref)).data());
    if (!parsed.success || parsed.data.academyId !== academyId) return null;
    const application = parsed.data;
    const open = application.status === "pending_review";
    return {
      ownerId: application.applicantUid,
      amountMinor: application.priceMinor,
      payable: open && application.billingPeriod !== "per-session" && application.proofId === null,
      live: open,
      name: "",
      email: "",
    };
  }
  if (kind === "course") {
    const ref = db.doc(`${base}/courseEnrolments/${payableId.slice("course-place-".length)}`);
    const enrolment = (await tx.get(ref)).data() as CourseEnrolment | undefined;
    if (!enrolment || enrolment.academyId !== academyId) return null;
    const course = (
      await tx.get(db.doc(`${base}/courses/${idSchema.parse(enrolment.courseId)}`))
    ).data() as Course | undefined;
    const held =
      course?.status === "published" &&
      enrolment.seatCommitted &&
      ["held", "offered", "correction"].includes(enrolment.status) &&
      enrolment.priceMinor > 0 &&
      enrolment.receivedMinor === 0;
    return {
      ownerId: enrolment.applicantUid,
      amountMinor: enrolment.priceMinor,
      payable:
        held && enrolment.expiresAt !== null && enrolment.expiresAt > new Date().toISOString(),
      live: held,
      name: "",
      email: "",
      hold: (transaction, now) => {
        const until = new Date(Date.parse(now) + holdMilliseconds).toISOString();
        if (enrolment.expiresAt && enrolment.expiresAt < until)
          transaction.update(ref, { expiresAt: until, updatedAt: now });
      },
      settle: (transaction, now, reference) =>
        transaction.update(ref, {
          status: "review",
          expiresAt: null,
          proofId: null,
          reference,
          submittedAt: now,
          updatedAt: now,
          revision: enrolment.revision + 1,
        }),
    };
  }
  if (kind === "order") {
    const ref = db.doc(`${base}/shopOrders/${payableId}`);
    const parsed = parseShopOrderRecord((await tx.get(ref)).data());
    if (!parsed.ok || parsed.value.academyId !== academyId) return null;
    const order = parsed.value;
    const open = order.status !== "cancelled" && order.paymentStatus === "unpaid";
    return {
      ownerId: order.customerUserId,
      amountMinor: order.totalMinor,
      payable: open && order.paymentMethod === "at_collection" && order.totalMinor > 0,
      live: open,
      name: order.contactName,
      email: order.contactEmail ?? "",
      settle: (transaction, now) =>
        transaction.update(ref, {
          paymentStatus: "paid",
          paidAt: now,
          updatedAt: now,
          updatedBy: order.customerUserId,
        }),
    };
  }
  return null;
}

const onlinePaymentSchema = z.strictObject({
  payableId: idSchema,
  academyId: idSchema,
  checkoutId: idSchema,
  payerUserId: idSchema,
  amountMinor: z.number().int().positive(),
  currency: z.literal("GBP"),
  method: z.enum(onlinePaymentMethods),
  reference: idSchema,
  providerReference: z.string().min(1).max(512),
  paidAt: z.iso.datetime(),
  schemaVersion: z.literal(1),
});
export type OnlinePayment = Readonly<z.infer<typeof onlinePaymentSchema>>;
export type OnlineSettlement = Readonly<{ method: OnlinePaymentMethod; providerReference: string }>;

export function onlinePaymentRef(db: Firestore, academyId: string, payableId: string) {
  return db.doc(
    `academies/${idSchema.parse(academyId)}/onlinePayments/${idSchema.parse(payableId)}`,
  );
}

/** The confirmed online payment of a payable, or null when nobody has paid it. */
export async function readOnlinePayment(
  db: Firestore,
  academyId: string,
  payableId: string,
  tx?: Transaction,
): Promise<OnlinePayment | null> {
  const ref = onlinePaymentRef(db, academyId, payableId);
  const snapshot = tx ? await tx.get(ref) : await ref.get();
  if (!snapshot.exists) return null;
  const payment = onlinePaymentSchema.parse(snapshot.data());
  if (payment.academyId !== academyId || payment.payableId !== payableId)
    throw new Error("Online payment does not match its record");
  return payment;
}
