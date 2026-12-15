import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CourseReview } from "./course-review";
import AdminCoursesPage from "./page";

const api = vi.hoisted(() => ({
  getCourseEnrolmentDetail: vi.fn(),
  listCoursePaymentIncidents: vi.fn(),
  listCourseRefunds: vi.fn(),
  approveCourseEnrolment: vi.fn(),
  listCourseEnrolments: vi.fn(),
  listCourseJobs: vi.fn(),
  listCourses: vi.fn(),
}));
vi.mock("../../../lib/firebase-client", () => ({ getFirebaseFunctions: () => ({}) }));
vi.mock("firebase/functions", () => ({
  httpsCallable: (_functions: unknown, name: keyof typeof api) => async (input: unknown) => ({
    data: await api[name](input),
  }),
}));

const empty = { items: [], cursor: null };
const enrolment = {
  enrolmentId: "course-request",
  status: "review",
  revision: 4,
  priceMinor: 5000,
  receivedMinor: 0,
  refundedMinor: 0,
  pendingRefundMinor: 0,
  proofId: "a".repeat(64),
  reference: "TEST-TRANSFER",
  acceptedAt: "2026-10-10T10:00:00.000Z",
};
const detail = {
  enrolment,
  participant: { fullName: "Test participant" },
  courseTitle: "Test seminar",
};
const approve = { name: "Approve payment & enrolment" };

function openReview() {
  const onChanged = vi.fn();
  render(
    <CourseReview enrolmentId={enrolment.enrolmentId} onChanged={onChanged} onClose={vi.fn()} />,
  );
  return onChanged;
}

describe("Office course approvals", () => {
  beforeEach(() => {
    api.getCourseEnrolmentDetail.mockResolvedValue(detail);
    api.listCoursePaymentIncidents.mockResolvedValue(empty);
    api.listCourseRefunds.mockResolvedValue(empty);
    api.listCourseJobs.mockResolvedValue(empty);
    api.listCourses.mockResolvedValue(empty);
    api.listCourseEnrolments.mockResolvedValue({ items: [enrolment], cursor: null });
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState({}, "", "/");
    vi.resetAllMocks();
  });

  it("opens the linked requests queue even when submission dates are missing", async () => {
    window.history.replaceState({}, "", "/admin/courses?view=requests");
    render(<AdminCoursesPage />);
    expect(await screen.findByRole("button", { name: "Review request" })).toBeVisible();
    expect(api.listCourseEnrolments).toHaveBeenCalledWith({ status: "review" });
    expect(screen.getByText("Submission date unavailable")).toBeVisible();
  });

  it("approves once when both history reads fail and the acceptance date is missing", async () => {
    const approved = { ...enrolment, status: "approved", revision: 5, receivedMinor: 5000 };
    api.listCoursePaymentIncidents.mockRejectedValue(new Error("Unavailable"));
    api.listCourseRefunds.mockRejectedValue(new Error("Unavailable"));
    api.getCourseEnrolmentDetail
      .mockResolvedValueOnce({ ...detail, enrolment: { ...enrolment, acceptedAt: undefined } })
      .mockResolvedValue({ ...detail, enrolment: approved });
    api.approveCourseEnrolment.mockResolvedValue(approved);
    const onChanged = openReview();
    expect(await screen.findByText(/payment incidents and refunds/i)).toBeVisible();
    expect(screen.getByText("Acceptance date unavailable")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", approve));
    expect(await screen.findByText("Approved")).toBeVisible();
    expect(api.approveCourseEnrolment).toHaveBeenCalledExactlyOnceWith({
      enrolmentId: enrolment.enrolmentId,
      expectedRevision: 4,
      acknowledgeDuplicate: false,
      requestId: expect.any(String),
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", approve)).toBeNull();
    expect(screen.queryByText("Manual refunds")).toBeNull();
  });

  it("keeps approval errors visible and lets the office retry an unavailable history", async () => {
    api.listCourseRefunds.mockRejectedValueOnce(new Error("Unavailable"));
    api.approveCourseEnrolment.mockRejectedValue({
      code: "functions/failed-precondition",
      message: "Check the transfer reference.",
    });
    const onChanged = openReview();
    expect(await screen.findByText(/could not load refunds/i)).toBeVisible();
    fireEvent.click(screen.getByRole("button", approve));
    expect(await screen.findByRole("alert")).toHaveTextContent("Check the transfer reference.");
    fireEvent.click(screen.getByRole("button", { name: "Refresh request" }));
    await waitFor(() => expect(api.listCourseRefunds).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/could not load refunds/i)).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("never offers approval without the enrolment detail", async () => {
    api.getCourseEnrolmentDetail.mockRejectedValue({ code: "functions/unauthenticated" });
    openReview();
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in again");
    expect(screen.queryByRole("button", approve)).toBeNull();
  });

  it("distinguishes a saved approval from a failed subsequent refresh", async () => {
    api.getCourseEnrolmentDetail
      .mockResolvedValueOnce(detail)
      .mockRejectedValueOnce({ code: "functions/unavailable" });
    api.approveCourseEnrolment.mockResolvedValue({ ...enrolment, status: "approved", revision: 5 });
    const onChanged = openReview();
    fireEvent.click(await screen.findByRole("button", approve));
    expect(await screen.findByRole("alert")).toHaveTextContent("temporarily unavailable");
    expect(screen.getByText("Decision saved.")).toBeVisible();
    expect(screen.queryByRole("button", approve)).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
