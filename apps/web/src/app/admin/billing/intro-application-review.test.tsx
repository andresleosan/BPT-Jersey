import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IntroApplicationsPanel } from "./intro-applications-panel";

const calls = vi.hoisted(() => ({ list: vi.fn(), review: vi.fn(), evidence: vi.fn() }));
vi.mock("../../../lib/firebase-client", () => ({ getFirebaseFunctions: () => ({}) }));
vi.mock("firebase/functions", () => ({
  httpsCallable: (_: unknown, name: string) => {
    if (name === "listIntroMembershipApplications") return calls.list;
    if (name === "getIntroMembershipProofUrl") return calls.evidence;
    if (name === "reviewIntroMembershipApplication") return calls.review;
    throw new Error("Unexpected callable");
  },
}));
const now = "2026-12-01T00:00:00.000Z";
const row = {
  applicationId: "application-1",
  requestId: "00112233-4455-4677-8899-aabbccddeeff",
  academyId: "academy-1",
  applicantUid: "user-1",
  studentId: "student-1",
  conversionId: null,
  site: "Town",
  planId: "town-adult",
  planName: "Town Adult",
  priceMinor: 8500,
  currency: "GBP",
  billingPeriod: "monthly",
  planUpdatedAt: now,
  proofId: "a".repeat(64),
  bankReference: "TEST-1",
  status: "pending_review",
  revision: 0,
  decisionReason: null,
  approvedMembershipId: null,
  createdAt: now,
  updatedAt: now,
  schemaVersion: "1",
};
beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  calls.list.mockResolvedValue({ data: { applications: [row] } });
  calls.review.mockResolvedValue({ data: { status: "approved" } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("only offers a separate transfer after the server confirms a reference collision", async () => {
  calls.review.mockRejectedValueOnce({
    code: "functions/already-exists",
    details: { reason: "reference_reused" },
  });
  render(<IntroApplicationsPanel />);
  const approve = await screen.findByRole("button", { name: "Approve" });
  fireEvent.click(approve);
  expect((await screen.findByRole("alert")).textContent).toMatch(/reference/i);
  expect(calls.review.mock.calls[0]?.[0]).not.toHaveProperty("confirmSeparateTransfer");
  expect(approve).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /separate transfer/i }));
  calls.list.mockResolvedValueOnce({ data: { applications: [] } });
  fireEvent.click(approve);
  await waitFor(() =>
    expect(calls.review).toHaveBeenLastCalledWith(
      expect.objectContaining({
        applicationId: row.applicationId,
        decision: "approve",
        confirmSeparateTransfer: true,
      }),
    ),
  );
  expect(await screen.findByText(/No membership requests/)).toBeVisible();
});

it("does not override proof replays or expose raw errors", async () => {
  calls.review.mockRejectedValueOnce({
    code: "functions/already-exists",
    details: { reason: "proof_reused" },
    message: "private",
  });
  render(<IntroApplicationsPanel />);
  fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/evidence/i);
  expect(screen.queryByText(/private/)).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

it("refreshes from the parent and tells office if evidence is unavailable", async () => {
  calls.evidence.mockRejectedValueOnce(new Error("private"));
  const { rerender } = render(<IntroApplicationsPanel reloadToken={0} />);
  fireEvent.click(await screen.findByRole("button", { name: "View evidence" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/evidence/i);
  calls.list.mockResolvedValue({ data: { applications: [] } });
  rerender(<IntroApplicationsPanel reloadToken={1} />);
  expect(await screen.findByText(/No membership requests/)).toBeVisible();
});
