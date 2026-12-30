import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import {
  introConversionStateSchema,
  memberNotificationSchema,
  membershipApplicationDecisionSchema,
  membershipApplicationSchema,
  type MembershipApplicationDecision,
} from "@bpt-jersey/domain/memberships/intro-conversion";
import { parsePlanRecord } from "@bpt-jersey/domain/memberships";
import { addSubscriptionMonth } from "@bpt-jersey/domain/memberships/admin";
import { parseMembershipRecord } from "@bpt-jersey/domain/memberships/lifecycle";
import type { UserActorContext } from "@bpt-jersey/domain";
import type { R2Client } from "../storage/r2-client.js";
import { introProofKey } from "./intro-payment-proof.js";
import { saveManualSubscriptionInTransaction } from "./manual-subscription-service.js";
import { onlinePaymentRef, readOnlinePayment } from "../payments/payables.js";
import { readTrialAccess } from "./trial-access-service.js";

function office(actor: UserActorContext) {
  if (!["owner", "administrator"].includes(actor.role))
    throw new HttpsError("permission-denied", "Office access is required");
}

// Keep the original on the application and the existing lookup key for older payments.
// For a reference outside the billing format, use a stable key across submissions.
function settlementReference(reference: string): string {
  const key = reference
    .trim()
    .replace(/[^A-Za-z0-9._:-]+/gu, "-")
    .slice(0, 120);
  if (/^[A-Za-z0-9]/u.test(key)) return key;
  return (
    "BPT-" +
    createHash("sha256").update(reference.trim().normalize("NFKC")).digest("hex").slice(0, 32)
  );
}

export async function listIntroApplications(db: Firestore, actor: UserActorContext) {
  office(actor);
  const page = await db
    .collection(`academies/${actor.academyId}/membershipApplications`)
    // Completed applications must not displace outstanding decisions from the queue.
    .where("status", "==", "pending_review")
    .limit(100)
    .get();
  const applications = page.docs
    .map((doc) => membershipApplicationSchema.safeParse(doc.data()))
    .filter((value) => value.success)
    .map((value) => value.data)
    .filter((value) => value.academyId === actor.academyId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const online = applications.filter(
    (item) => item.billingPeriod !== "per-session" && item.proofId === null,
  );
  const paid = online.length
    ? await db.getAll(
        ...online.map((item) => onlinePaymentRef(db, actor.academyId, item.applicationId)),
      )
    : [];
  const paidOnline = paid.filter((doc) => doc.exists).map((doc) => doc.id);
  return { applications, ...(paidOnline.length > 0 ? { paidOnline } : {}) };
}
export async function getIntroProofUrl(
  db: Firestore,
  actor: UserActorContext,
  applicationId: string,
  storage: R2Client,
) {
  office(actor);
  const parsed = membershipApplicationSchema.safeParse(
    (
      await db.doc(`academies/${actor.academyId}/membershipApplications/${applicationId}`).get()
    ).data(),
  );
  if (!parsed.success || parsed.data.academyId !== actor.academyId)
    throw new HttpsError("not-found", "Application is unavailable");
  if (parsed.data.proofId === null)
    throw new HttpsError("failed-precondition", "Payment evidence is unavailable");
  const objectKey = introProofKey(
    actor.academyId,
    parsed.data.applicantUid,
    parsed.data.requestId,
    parsed.data.proofId,
  );
  const bytes = Buffer.from(await storage.readObject(objectKey));
  const contentType = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ? ("image/png" as const)
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      ? ("image/jpeg" as const)
      : null;
  if (!contentType || !storage.createPrivateImageUrl)
    throw new HttpsError("failed-precondition", "Payment evidence is unavailable");
  return {
    url: await storage.createPrivateImageUrl({ objectKey, expiresInSeconds: 60, contentType }),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}
export async function reviewIntroApplication(
  db: Firestore,
  actor: UserActorContext,
  raw: MembershipApplicationDecision,
) {
  office(actor);
  const input = membershipApplicationDecisionSchema.parse(raw);
  const ref = db.doc(`academies/${actor.academyId}/membershipApplications/${input.applicationId}`);

  return db.runTransaction(async (tx) => {
    const current = membershipApplicationSchema.safeParse((await tx.get(ref)).data());
    if (
      current.success &&
      current.data.academyId === actor.academyId &&
      current.data.status === "approved" &&
      input.decision === "approve" &&
      current.data.approvedMembershipId
    ) {
      return { status: "approved" as const, membershipId: current.data.approvedMembershipId };
    }
    if (
      !current.success ||
      current.data.academyId !== actor.academyId ||
      current.data.status !== "pending_review" ||
      current.data.revision !== input.expectedRevision
    ) {
      throw new HttpsError("aborted", "Application changed. Refresh and try again");
    }

    // A direct plan request (conversionId null) came from /account without an Intro Class.
    const conversionRef =
      current.data.conversionId === null
        ? null
        : db.doc(`academies/${actor.academyId}/introConversions/${current.data.conversionId}`);
    if (conversionRef) {
      const conversion = introConversionStateSchema.safeParse((await tx.get(conversionRef)).data());
      if (
        !conversion.success ||
        conversion.data.academyId !== actor.academyId ||
        conversion.data.studentId !== current.data.studentId ||
        conversion.data.recipientUid !== current.data.applicantUid
      ) {
        throw new HttpsError("failed-precondition", "Intro conversion is unavailable");
      }
    }

    const now = new Date().toISOString();
    if (input.decision !== "approve") {
      const status = input.decision === "reject" ? "rejected" : "needs_correction";
      tx.update(ref, {
        status,
        decisionReason: input.reason,
        revision: current.data.revision + 1,
        updatedAt: now,
      });
      // Operator decision 2026-09-21: a rejection is not final; the member may apply again.
      if (conversionRef) tx.update(conversionRef, { status: "ready", updatedAt: now });
      const noticeId = `intro-${createHash("sha256")
        .update(`${current.data.applicationId}:${status}:${current.data.revision + 1}`)
        .digest("hex")}`;
      tx.create(
        db.doc(`academies/${actor.academyId}/memberNotifications/${noticeId}`),
        memberNotificationSchema.parse({
          notificationId: noticeId,
          academyId: actor.academyId,
          recipientUid: current.data.applicantUid,
          kind: "intro_membership_ready",
          title:
            status === "rejected"
              ? "Membership application update"
              : "Membership application needs changes",
          body: input.reason,
          href: conversionRef ? "/account/membership?from=intro" : "/account/membership",
          readAt: null,
          createdAt: now,
          schemaVersion: "1",
        }),
      );
      return { status };
    }

    const plan = parsePlanRecord(
      (await tx.get(db.doc(`academies/${actor.academyId}/plans/${current.data.planId}`))).data(),
    );
    if (
      !plan.ok ||
      !plan.value.active ||
      plan.value.updatedAt !== current.data.planUpdatedAt ||
      plan.value.priceMinor !== current.data.priceMinor ||
      plan.value.billingPeriod !== current.data.billingPeriod ||
      !plan.value.classSites.includes(current.data.site)
    ) {
      throw new HttpsError(
        "failed-precondition",
        "Plan changed. Return the application for correction",
      );
    }

    // Read before any write in this transaction (Firestore forbids reads after writes).
    const trialRef = db.doc(`academies/${actor.academyId}/trialAccess/${current.data.studentId}`);
    const trial = await readTrialAccess(
      { get: (path) => tx.get(db.doc(path)) },
      actor.academyId,
      current.data.studentId,
    );

    // A direct request renews or changes the member's one live subscription, or opens a new one.
    const live = conversionRef
      ? []
      : (
          await tx.get(
            db
              .collection(`academies/${actor.academyId}/memberships`)
              .where("studentId", "==", current.data.studentId)
              .limit(20),
          )
        ).docs
          .filter((doc) => doc.get("source") !== "legacy-import")
          .map((doc) => parseMembershipRecord(doc.data()))
          .filter((record) => !record.ok || record.value.status !== "cancelled");
    if (live.length > 1 || live.some((record) => !record.ok))
      throw new HttpsError(
        "failed-precondition",
        "This member has several subscriptions. Resolve them in Billing first",
      );
    const renewing = live[0]?.ok ? live[0].value : undefined;
    // Renewing the same plan early keeps the days already paid; a different plan starts today.
    const startsAt =
      renewing?.planId === current.data.planId &&
      renewing.endsAt !== null &&
      Date.parse(renewing.endsAt) > Date.parse(input.occurredAt)
        ? new Date(renewing.endsAt).toISOString()
        : input.occurredAt;
    const endsAt = current.data.billingPeriod === "monthly" ? addSubscriptionMonth(startsAt) : null;
    const { bankReference, proofId, billingPeriod } = current.data;
    const online =
      billingPeriod === "per-session" || proofId
        ? null
        : await readOnlinePayment(db, actor.academyId, current.data.applicationId, tx);
    if (billingPeriod !== "per-session" && !online && (!bankReference || !proofId)) {
      throw new HttpsError("failed-precondition", "Payment evidence is missing.", {
        reason: "missing_proof",
      });
    }
    if (online && online.amountMinor !== current.data.priceMinor)
      throw new HttpsError("failed-precondition", "The online payment does not match this plan");
    const settlement =
      billingPeriod === "per-session"
        ? { kind: "pay-as-you-go" as const }
        : {
            kind: "paid" as const,
            amountMinor: current.data.priceMinor,
            method: online ? ("other" as const) : ("bank_transfer" as const),
            reference: online ? online.reference : settlementReference(bankReference!),
            occurredAt: online ? online.paidAt : input.occurredAt,
          };
    const subscription = await saveManualSubscriptionInTransaction(
      db,
      tx,
      actor,
      {
        studentId: current.data.studentId,
        membershipId: renewing?.membershipId ?? null,
        expectedUpdatedAt: renewing ? new Date(renewing.updatedAt).toISOString() : null,
        requestId: current.data.requestId,
        operation: renewing ? "renew" : "assign",
        planId: current.data.planId,
        startsAt,
        endsAt,
        settlement,
      },
      proofId && settlement.kind === "paid"
        ? { proofId, confirmSeparateTransfer: input.confirmSeparateTransfer === true }
        : undefined,
      online ?? undefined,
    );

    tx.update(ref, {
      status: "approved",
      approvedMembershipId: subscription.membershipId,
      revision: current.data.revision + 1,
      decisionReason: null,
      updatedAt: now,
    });
    if (conversionRef) tx.update(conversionRef, { status: "converted", updatedAt: now });
    if (trial) tx.update(trialRef, { status: "converted", updatedAt: now });
    return { status: "approved" as const, membershipId: subscription.membershipId };
  });
}
