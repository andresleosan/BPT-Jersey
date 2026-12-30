import { parsePaymentInstructionsInput } from "@bpt-jersey/domain/finance";
import { httpsCallable } from "./callable";

import type {
  EnrolmentApprovalSetup,
  EnrolmentRequestClientView,
  EnrolmentRequestDetail,
  EnrolmentRequestRow,
  EnrolmentRequestStatus,
  EnrolmentRequestSubmission,
} from "@bpt-jersey/domain/members/enrolment-requests";
import { enrolmentRequestStatuses } from "@bpt-jersey/domain/members/enrolment-requests";

import { getFirebaseFunctions } from "./firebase-client";

const submitError = "Unable to send your request. Please try again.";
const loadError = "Unable to load your request. Please try again.";
const withdrawError = "Unable to withdraw your request. Please try again.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function view(value: unknown, message: string): EnrolmentRequestClientView {
  if (!isRecord(value)) throw new Error(message);
  const { enrolmentRequestId, status, submittedAt, reviewNote, paymentDueMinor } = value;
  if (
    typeof enrolmentRequestId !== "string" ||
    typeof status !== "string" ||
    !(enrolmentRequestStatuses as readonly string[]).includes(status) ||
    typeof submittedAt !== "string" ||
    (reviewNote !== undefined && typeof reviewNote !== "string")
  ) {
    throw new Error(message);
  }
  return Object.freeze({
    enrolmentRequestId,
    status: status as EnrolmentRequestStatus,
    submittedAt,
    ...(reviewNote === undefined ? {} : { reviewNote }),
    ...(typeof paymentDueMinor === "number" && paymentDueMinor > 0 ? { paymentDueMinor } : {}),
  });
}

/**
 * The academy answers a rejected submission with a sentence the applicant needs to read - "you
 * already have a request waiting" - so a failed precondition keeps its message. Every other failure
 * collapses to a safe one.
 */
function submissionError(error: unknown): Error {
  const code =
    isRecord(error) && typeof error.code === "string" ? error.code : "";
  const message =
    isRecord(error) && typeof error.message === "string" ? error.message : "";
  if (code.endsWith("failed-precondition") && message) return new Error(message);
  return new Error(submitError);
}

export function createEnrolmentRequestId(): string {
  return globalThis.crypto.randomUUID();
}

export async function submitEnrolmentRequest(
  submission: EnrolmentRequestSubmission,
): Promise<EnrolmentRequestClientView> {
  try {
    const callable = httpsCallable<EnrolmentRequestSubmission, unknown>(
      getFirebaseFunctions(),
      "submitEnrolmentRequest",
    );
    return view((await callable(submission)).data, submitError);
  } catch (error) {
    throw submissionError(error);
  }
}

export async function listMyEnrolmentRequests(): Promise<readonly EnrolmentRequestClientView[]> {
  try {
    const callable = httpsCallable<null, unknown>(
      getFirebaseFunctions(),
      "listMyEnrolmentRequests",
    );
    const data = (await callable(null)).data;
    if (!Array.isArray(data)) throw new Error(loadError);
    return Object.freeze(data.map((item) => view(item, loadError)));
  } catch {
    throw new Error(loadError);
  }
}

export async function withdrawEnrolmentRequest(
  enrolmentRequestId: string,
): Promise<EnrolmentRequestClientView> {
  try {
    const callable = httpsCallable<{ enrolmentRequestId: string }, unknown>(
      getFirebaseFunctions(),
      "withdrawEnrolmentRequest",
    );
    return view((await callable({ enrolmentRequestId })).data, withdrawError);
  } catch (error) {
    // "Already paid" and "payment still open" are sentences the applicant needs to read.
    const { code, message } = (error ?? {}) as { code?: string; message?: string };
    throw new Error(
      code?.endsWith("failed-precondition") && message ? message : withdrawError,
    );
  }
}

const queueError = "Unable to load enrolment requests.";
const reviewError = "Unable to update the request.";

/**
 * The office queue. It carries a name, a centre and a status by design: the applicant's date of
 * birth, address and emergency contact are Confidential and are never listed here.
 */
function row(value: unknown, message: string): EnrolmentRequestRow {
  if (!isRecord(value)) throw new Error(message);
  const {
    enrolmentRequestId,
    applicantName,
    applicantIsStudent,
    minorCount,
    trainingCenter,
    status,
    submittedAt,
    reviewedAt,
    existingMember,
  } = value;
  if (
    typeof enrolmentRequestId !== "string" ||
    typeof applicantName !== "string" ||
    typeof applicantIsStudent !== "boolean" ||
    typeof minorCount !== "number" ||
    typeof trainingCenter !== "string" ||
    typeof status !== "string" ||
    !(enrolmentRequestStatuses as readonly string[]).includes(status) ||
    typeof submittedAt !== "string" ||
    (reviewedAt !== undefined && typeof reviewedAt !== "string") ||
    (existingMember !== undefined && existingMember !== true)
  ) {
    throw new Error(message);
  }
  return Object.freeze({
    enrolmentRequestId,
    applicantName,
    applicantIsStudent,
    minorCount,
    ...(existingMember === true ? { existingMember: true as const } : {}),
    trainingCenter: trainingCenter as EnrolmentRequestRow["trainingCenter"],
    status: status as EnrolmentRequestStatus,
    submittedAt,
    ...(reviewedAt === undefined ? {} : { reviewedAt }),
  });
}

export type EnrolmentRequestQueue = Readonly<{
  requests: readonly EnrolmentRequestRow[];
  /** True when the page filled up, so office is not looking at every request. */
  truncated: boolean;
}>;

export async function listEnrolmentRequests(): Promise<EnrolmentRequestQueue> {
  try {
    const callable = httpsCallable<null, unknown>(getFirebaseFunctions(), "listEnrolmentRequests");
    const data = (await callable(null)).data;
    if (!isRecord(data) || !Array.isArray(data.requests) || typeof data.truncated !== "boolean") {
      throw new Error(queueError);
    }
    return Object.freeze({
      requests: Object.freeze(data.requests.map((item) => row(item, queueError))),
      truncated: data.truncated,
    });
  } catch {
    throw new Error(queueError);
  }
}

export async function returnEnrolmentRequest(
  enrolmentRequestId: string,
  note: string,
): Promise<EnrolmentRequestRow> {
  try {
    const callable = httpsCallable<{ enrolmentRequestId: string; note: string }, unknown>(
      getFirebaseFunctions(),
      "returnEnrolmentRequest",
    );
    return row((await callable({ enrolmentRequestId, note })).data, reviewError);
  } catch {
    throw new Error(reviewError);
  }
}

/** Deletes the request and everything the applicant sent with it. Owner or administrator only. */
export async function denyEnrolmentRequest(enrolmentRequestId: string): Promise<void> {
  try {
    const callable = httpsCallable<{ enrolmentRequestId: string }, unknown>(
      getFirebaseFunctions(),
      "denyEnrolmentRequest",
    );
    await callable({ enrolmentRequestId });
  } catch (error) {
    const code = isRecord(error) && typeof error.code === "string" ? error.code : "";
    throw new Error(
      code.endsWith("failed-precondition") && error instanceof Error
        ? error.message
        : "Unable to deny this request.",
    );
  }
}

export type EnrolmentRequestOfficeDetail = EnrolmentRequestDetail & Readonly<{
  applicantAccount?: Readonly<{ email: string; emailVerified: boolean; disabled: boolean }>;
}>;

const detailError = "Unable to open this request.";
const approvalError = "Unable to approve this request.";
const verificationError = "Unable to verify the account email. Reload this request and try again.";

/**
 * Why the office door refused, when the reason is one a reviewer can act on.
 *
 * These two callables demand more than the queue does: an administrative claim is not enough, the
 * academy must also hold a provisioned staff document for the reviewer. An account that has the
 * claim and not the document loads the queue and then fails on every row - which is exactly how
 * this surface failed in production on 2026-09-08, silently, because both failures collapsed to a
 * single sentence that named no cause. A reviewer who is told "permission denied" can ask an owner
 * to re-grant their role; a reviewer told "unable to open this request" can only file a bug.
 */
function officeFailure(error: unknown, fallback: string): Error {
  const code = isRecord(error) && typeof error.code === "string" ? error.code : "";
  if (code.endsWith("permission-denied")) {
    return new Error(
      "Your administrator account is not fully provisioned for the member directory, so this " +
        "request cannot be opened. Ask an owner to grant your administrative role again.",
    );
  }
  if (code.endsWith("resource-exhausted")) {
    return new Error(
      "You have opened too many confidential records in a short time. Wait a few minutes and try again.",
    );
  }
  return new Error(fallback);
}

/**
 * The Confidential detail of one request. Read on demand and never for a whole page: it is
 * purpose-bound, audited, and spends from the same per-actor budget as reading a member record, so
 * fetching one per row would burn a reviewer's allowance just by opening the queue.
 */
export async function getEnrolmentRequestDetail(
  enrolmentRequestId: string,
): Promise<EnrolmentRequestOfficeDetail> {
  try {
    const callable = httpsCallable<
      { enrolmentRequestId: string; purpose: "enrolment-request-review" },
      unknown
    >(getFirebaseFunctions(), "getEnrolmentRequestDetail");
    const data = (
      await callable({ enrolmentRequestId, purpose: "enrolment-request-review" })
    ).data;
    if (
      !isRecord(data) ||
      typeof data.enrolmentRequestId !== "string" ||
      typeof data.status !== "string" ||
      !(enrolmentRequestStatuses as readonly string[]).includes(data.status) ||
      !isRecord(data.applicant) ||
      !Array.isArray(data.minors) ||
      (data.applicantAccount !== undefined &&
        (!isRecord(data.applicantAccount) ||
          typeof data.applicantAccount.email !== "string" ||
          typeof data.applicantAccount.emailVerified !== "boolean" ||
          typeof data.applicantAccount.disabled !== "boolean"))
    ) {
      throw new Error(detailError);
    }
    return data as unknown as EnrolmentRequestOfficeDetail;
  } catch (error) {
    throw officeFailure(error, detailError);
  }
}

export async function verifyEnrolmentApplicantEmail(
  enrolmentRequestId: string,
  expectedEmail: string,
): Promise<void> {
  try {
    const callable = httpsCallable<
      { enrolmentRequestId: string; expectedEmail: string; confirmed: true; purpose: "enrolment-account-email-verification" },
      unknown
    >(getFirebaseFunctions(), "verifyEnrolmentApplicantEmail");
    const result = (await callable({
      enrolmentRequestId, expectedEmail, confirmed: true, purpose: "enrolment-account-email-verification",
    })).data;
    if (!isRecord(result) || result.emailVerified !== true) throw new Error(verificationError);
  } catch (error) {
    const code = isRecord(error) && typeof error.code === "string" ? error.code : "";
    if (code.endsWith("failed-precondition") && isRecord(error) && typeof error.message === "string")
      throw new Error(error.message);
    throw officeFailure(error, verificationError);
  }
}

export type EnrolmentApprovalOutcome = Readonly<{
  enrolmentRequestId: string;
  role: "adultStudent" | "guardian";
  studentIds: readonly string[];
  alreadyApproved: boolean;
}>;

/**
 * Approves one request. The idempotency key belongs to the reviewer's action, so it is minted here
 * and not by the applicant; a retry of a failed approval mints a new one and the request itself
 * still resolves it to the key the first attempt pinned.
 */
export async function approveEnrolmentRequest(
  enrolmentRequestId: string,
  setup: EnrolmentApprovalSetup,
): Promise<EnrolmentApprovalOutcome> {
  try {
    const callable = httpsCallable<
      {
        enrolmentRequestId: string;
        requestId: string;
        purpose: "enrolment-request-review";
        setup: EnrolmentApprovalSetup;
      },
      unknown
    >(getFirebaseFunctions(), "approveEnrolmentRequest");
    const data = (
      await callable({
        enrolmentRequestId,
        requestId: createEnrolmentRequestId(),
        setup,
        purpose: "enrolment-request-review",
      })
    ).data;
    if (
      !isRecord(data) ||
      typeof data.enrolmentRequestId !== "string" ||
      (data.role !== "adultStudent" && data.role !== "guardian") ||
      !Array.isArray(data.studentIds) ||
      typeof data.alreadyApproved !== "boolean"
    ) {
      throw new Error(approvalError);
    }
    return Object.freeze({
      enrolmentRequestId: data.enrolmentRequestId,
      role: data.role,
      studentIds: Object.freeze(data.studentIds.map(String)),
      alreadyApproved: data.alreadyApproved,
    });
  } catch (error) {
    // An approval that stops carries a reason office needs to read, and the failure slug travels
    // in the message. Collapsing it would leave a reviewer staring at "something went wrong".
    if (isRecord(error) && typeof error.code === "string" && error.code.endsWith("failed-precondition")) {
      const message = typeof error.message === "string" ? error.message : "";
      if (message) throw new Error(message);
    }
    throw officeFailure(error, approvalError);
  }
}

export async function uploadEnrolmentPaymentProof(requestId: string, file: File): Promise<string> {
  if (!["image/png", "image/jpeg"].includes(file.type) || file.size <= 0 || file.size > 2 * 1024 * 1024)
    throw new Error("Choose a PNG or JPEG screenshot up to 2 MB.");
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Unable to read the screenshot. Choose the file again."));
    reader.readAsDataURL(file);
  });
  try {
    const result = (await httpsCallable<unknown, unknown>(getFirebaseFunctions(), "uploadEnrolmentPaymentProof")({ requestId, contentType: file.type, base64: data })).data;
    if (!isRecord(result) || typeof result.proofId !== "string" || !/^[a-f0-9]{64}$/u.test(result.proofId)) throw new Error();
    return result.proofId;
  } catch (error) {
    if (isRecord(error) && typeof error.code === "string") {
      if (error.code.endsWith("resource-exhausted")) {
        const requestLimit = isRecord(error.details) && error.details.reason === "request-limit";
        throw new Error(requestLimit
          ? "This request has reached its screenshot limit. Your details are still here; contact the office for help."
          : "You have reached today's screenshot limit. Your details are still here; try again tomorrow.");
      }
      if (error.code.endsWith("aborted"))
        throw new Error("Your screenshot is already uploading. Please wait a moment before retrying.");
      if (error.code.endsWith("unauthenticated"))
        throw new Error("Sign in again before uploading your screenshot.");
    }
    throw new Error("Unable to upload the screenshot. Your details are still here; please retry.");
  }
}

export async function getEnrolmentPaymentInstructions() {
  try {
    const data = (await httpsCallable<unknown, unknown>(getFirebaseFunctions(), "getEnrolmentPaymentInstructions")({})).data;
    if (!isRecord(data)) throw new Error();
    if (data.instructions === null) return null;
    const parsed = parsePaymentInstructionsInput(data.instructions);
    if (!parsed.ok) throw new Error();
    return parsed.value;
  } catch { throw new Error("Unable to load bank details. Retry or contact the academy before transferring."); }
}
