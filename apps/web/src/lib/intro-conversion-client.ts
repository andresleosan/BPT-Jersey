import { httpsCallable } from "./callable";
import { z } from "zod";
import { introConversionStateSchema, membershipApplicationSchema, type MembershipApplicationDecision } from "@bpt-jersey/domain";
import { planIds, siteValues } from "@bpt-jersey/domain/memberships";
import { getFirebaseFunctions } from "./firebase-client";

const contextSchema = z.strictObject({
  conversions: z.array(introConversionStateSchema).max(20), applications: z.array(membershipApplicationSchema).max(20),
  plans: z.array(z.strictObject({ planId: z.enum(planIds), displayName: z.string(), priceMinor: z.number().int().positive(), currency: z.literal("GBP"), billingPeriod: z.enum(["per-session", "monthly", "term"]), eligibleParticipantTypes: z.array(z.enum(["kids", "teens", "adult"])), classSites: z.array(z.enum(siteValues)) })).max(20),
  instructions: z.strictObject({ accountName: z.string(), sortCode: z.string(), accountNumber: z.string(), bankName: z.string().nullable(), referenceHint: z.string() }).nullable(),
});
export type IntroMembershipContext = z.infer<typeof contextSchema>;
const safeError = "Membership application is unavailable. Please try again.";
export async function getIntroMembershipContext(): Promise<IntroMembershipContext> {
  try { const response = await httpsCallable<null, unknown>(getFirebaseFunctions(), "getIntroMembershipContext")(null); return contextSchema.parse(response.data); }
  catch { throw new Error(safeError); }
}
export async function uploadIntroMembershipProof(requestId: string, file: File): Promise<string> {
  if (!["image/png", "image/jpeg"].includes(file.type) || file.size < 1 || file.size > 2 * 1024 * 1024) throw new Error("Choose a PNG or JPEG screenshot up to 2 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  try { const response = await httpsCallable<unknown, unknown>(getFirebaseFunctions(), "uploadIntroMembershipProof")({ requestId, contentType: file.type, base64: btoa(binary) }); return z.strictObject({ proofId: z.string().regex(/^[a-f0-9]{64}$/u) }).parse(response.data).proofId; }
  catch { throw new Error("The payment screenshot could not be uploaded."); }
}
export async function submitIntroMembershipApplication(input: { requestId: string; conversionId: string | null; studentId: string; site: "Town" | "West"; planId: (typeof planIds)[number]; proofId: string | null; bankReference: string | null; payOnline?: true }) {
  try { const response = await httpsCallable<typeof input, unknown>(getFirebaseFunctions(), "submitIntroMembershipApplication")(input); return membershipApplicationSchema.parse(response.data); }
  catch { throw new Error(safeError); }
}

export async function listIntroMembershipApplications() {
  try { const response = await httpsCallable<null, unknown>(getFirebaseFunctions(), "listIntroMembershipApplications")(null); return z.strictObject({ applications: z.array(membershipApplicationSchema).max(100), paidOnline: z.array(z.string()).optional() }).parse(response.data); }
  catch { throw new Error("Membership applications are unavailable."); }
}
export async function getIntroMembershipProofUrl(applicationId: string) {
  try { const response = await httpsCallable<{applicationId:string}, unknown>(getFirebaseFunctions(), "getIntroMembershipProofUrl")({ applicationId }); return z.strictObject({ url: z.url().refine((value) => value.startsWith("https://")), expiresAt: z.iso.datetime() }).parse(response.data); }
  catch { throw new Error("Payment evidence is unavailable."); }
}
function reviewError(error: unknown) {
  const { code, details, message } = (error ?? {}) as {
    code?: string; details?: { reason?: string }; message?: string;
  };
  if (code === "functions/already-exists") {
    if (details?.reason === "proof_reused")
      return new Error("This payment evidence has already been used. Request a new screenshot.");
    if (details?.reason === "reference_reused")
      return Object.assign(
        new Error("This reference was used before. Check the evidence and the bank statement before recording another payment."),
        { reason: "reference_reused" },
      );
    return new Error("A payment or request with this reference already exists. Check Billing before proceeding.");
  }
  if (code === "functions/aborted" || code === "functions/not-found")
    return new Error("This request has changed. Refresh the requests to see its current status.");
  if (code === "functions/permission-denied" || code === "functions/unauthenticated")
    return new Error("Sign in again with an office account to review this request.");
  if (code === "functions/failed-precondition") {
    if (details?.reason === "missing_proof")
      return new Error("Payment evidence is missing. Request a correction.");
    if (message === "Plan changed. Return the application for correction")
      return new Error("The plan has changed. Return this request for correction.");
    if (message === "This member has several subscriptions. Resolve them in Billing first")
      return new Error("Review this member’s subscriptions in Billing before approving.");
    if (message?.startsWith("Settle "))
      return new Error("Settle outstanding invoices in Billing before renewing.");
    return new Error("Check the member’s account, plan and subscription in Billing before trying again.");
  }
  return new Error("Could not confirm the decision. Refresh the requests before trying again.");
}

export async function reviewIntroMembershipApplication(input: MembershipApplicationDecision) {
  try { const response = await httpsCallable<typeof input, unknown>(getFirebaseFunctions(), "reviewIntroMembershipApplication")(input); return response.data; }
  catch (error) { throw reviewError(error); }
}
