import { isCourseFree, type Course, type CourseSlot } from "./course-contracts";
import type { CourseEnrolment } from "./enrolment-contracts";
export function occupiesCourseSeat(e: CourseEnrolment, nowMs: number): boolean {
  if (["review", "approved", "withdrawal_requested"].includes(e.status)) return true;
  return ["held", "offered", "correction"].includes(e.status) && e.expiresAt !== null && Date.parse(e.expiresAt) > nowMs;
}
/**
 * Paid requests need payment evidence; a completely free one waits for the office with none. A paid
 * place in review without a screenshot was paid online: only the provider can put it there.
 */
export function awaitsCourseApproval(e: Pick<CourseEnrolment, "status" | "proofId" | "priceMinor" | "openToAll">): boolean {
  if (e.proofId) return ["review", "expired", "rejected", "cancelled"].includes(e.status);
  return (isCourseFree(e) || e.priceMinor > 0) && e.status === "review";
}
export function courseAge(dateOfBirth: string, onDate: string): number {
  const age = Number(onDate.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return age - (onDate.slice(5, 10) < dateOfBirth.slice(5, 10) ? 1 : 0);
}
export function isCourseAgeEligible(course: Pick<Course, "minAge" | "maxAge">, birth: string, date: string): boolean {
  const age = courseAge(birth, date);
  return Number.isInteger(age) && age >= course.minAge && (course.maxAge === null || age <= course.maxAge);
}
export function canAccessCourseSession(e: CourseEnrolment, s: Pick<CourseSlot, "startAt"> & {courseId?: string; status: string}): boolean {
  return ["approved", "withdrawal_requested"].includes(e.status) && e.studentId !== null
    && s.courseId === e.courseId && e.accessFrom !== null && Date.parse(s.startAt) >= Date.parse(e.accessFrom)
    && s.status !== "cancelled";
}
