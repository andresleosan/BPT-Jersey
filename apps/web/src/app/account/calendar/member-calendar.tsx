"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { weekRangeFor } from "@bpt-jersey/domain/schedule/classes-services";
import {
  ageSpanLabel,
  calendarMaxOffsetDays,
  calendarTimeZone,
  canViewMemberSession,
  deriveSessionStatus,
  jerseyWeekKey,
  nextOffset,
  prevOffset,
  visibleDays,
  type CalendarDay,
  type CalendarMode,
} from "@bpt-jersey/domain/schedule/member-calendar";
import {
  isTrialOnlySession,
  type AttendanceRecord,
  type BookingRecord,
  type PaygBookingPayment,
} from "@bpt-jersey/domain/schedule";
import type { OnlineCheckoutMethod } from "@bpt-jersey/domain/payments";
import { PLAN_CATALOG, type PlanId } from "@bpt-jersey/domain/memberships";
import type { TrialAccessView } from "@bpt-jersey/domain/memberships/trial-access";
import {
  isOpenMatProgram,
  isSelfCheckInWindowOpen,
  nextSelfCheckInSession,
  type SelfCheckInCandidate,
} from "@bpt-jersey/domain/schedule/self-check-in";

import type {
  CalendarMember,
  CalendarRepository,
  CalendarWeekData,
} from "../../../lib/calendar";
import {
  cachedMember,
  cachedWeek,
  saveCachedMember,
  saveCachedWeek,
  weekCacheKey,
} from "../../../lib/calendar/calendar-cache";
import {
  bookingFailureMessage,
  cancellationFailureMessage,
} from "../../../lib/calendar/booking-messages";
import { CalendarHeader, CalendarModeSwitch, DayStrip } from "./calendar-header";
import { CancelDialog } from "./cancel-dialog";
import { listFinancialAccount } from "../../../lib/billing-client";
import { startOnlinePayment } from "../../../lib/payment-client";
import { DayColumn } from "./day-column";
import { PaygPaymentDialog } from "./payg-payment-dialog";
import { ReadyForJiuJitsu } from "./ready-for-jiu-jitsu";
import { WalkInCheckIn } from "./walk-in-check-in";
import type { CalendarEntry } from "./session-card";

const desktopQuery = "(min-width: 48rem)";
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const bookedNote = "Booked.";
const noteLifetimeMs = 4000;
const pollIntervalMs = 60_000;

type MemberCalendarProps = Readonly<{
  repository: CalendarRepository;
  session: Readonly<{ role: CalendarMember["role"]; displayName: string }>;
  onSignOut: () => void;
  /**
   * Rendered after the check-in slider and before the purple header: the streak panel (T042V2).
   * A function receives the selected participant and renders nothing until one is selected.
   */
  topSlot?: ReactNode | ((studentId: string, refresh: () => void) => ReactNode);
  /** Non-null for the selected participant: rendered in place of the week (and check-in); the selector stays. */
  gate?: (studentId: string) => ReactNode | null;
  /** Called with every participant id whenever the loaded list changes (the gate checks exactly these). */
  onParticipants?: (studentIds: readonly string[]) => void;
  /** The signed-in uid: paints the last member and week at once while the live load runs. */
  cacheKey?: string;
  /** Opened from the door's NFC tag / QR code: members without a booking pick their class. */
  checkIn?: boolean;
}>;

type LoadState = "loading" | "ready" | "error";

type WeekScope = Readonly<{
  studentId: string;
  rangeFrom: string;
  rangeTo: string;
  revision: number;
}>;

function sameWeekScope(left: WeekScope | undefined, right: WeekScope | undefined): boolean {
  return (
    left !== undefined &&
    right !== undefined &&
    left.studentId === right.studentId &&
    left.rangeFrom === right.rangeFrom &&
    left.rangeTo === right.rangeTo &&
    left.revision === right.revision
  );
}

type Viewport = "phone" | "desktop";

function useViewport(): Viewport {
  const [viewport, setViewport] = useState<Viewport>("phone");
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(desktopQuery);
    const apply = () => setViewport(media.matches ? "desktop" : "phone");
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
  return viewport;
}

function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function dayOf(days: readonly CalendarDay[], startAt: string): CalendarDay | undefined {
  return days.find((d) => startAt >= d.startAt && startAt < d.endAt);
}

const trialEndedNotice =
  "Your free trial classes are used. You need an active membership to book more classes.";

/** How many free trial classes are still bookable: attended and booked ones are both spent. */
function trialClassesLeft(trial: TrialAccessView): number {
  return trial.allowance - trial.attendedCount - trial.futureBookings;
}

/** A pay-as-you-go plan charges per class, so each booking has to be paid for as it is made. */
function isPerSessionPlan(planId: PlanId | null): boolean {
  return PLAN_CATALOG.find((plan) => plan.planId === planId)?.billingPeriod === "per-session";
}

function planPriceMinor(planId: PlanId | null): number {
  return PLAN_CATALOG.find((plan) => plan.planId === planId)?.priceMinor ?? 0;
}

export function MemberCalendar({
  repository,
  session,
  onSignOut,
  topSlot,
  gate,
  onParticipants,
  cacheKey,
  checkIn = false,
}: MemberCalendarProps) {
  const viewport = useViewport();
  const now = useMinuteClock();
  const [offset, setOffset] = useState(0);
  const [chosenMode, setChosenMode] = useState<CalendarMode>("week");
  // A phone always shows one day; tablets and desktops choose (Week first).
  const mode: CalendarMode = viewport === "phone" ? "day" : chosenMode;
  const [member, setMember] = useState<CalendarMember>();
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [memberState, setMemberState] = useState<LoadState>("loading");
  const [week, setWeek] = useState<CalendarWeekData>();
  const [weekStudentId, setWeekStudentId] = useState("");
  const [weekRangeFrom, setWeekRangeFrom] = useState("");
  const [weekRangeTo, setWeekRangeTo] = useState("");
  const [weekState, setWeekState] = useState<LoadState>("loading");
  const [busyKey, setBusyKey] = useState("");
  const [notes, setNotes] = useState<Readonly<Record<string, string>>>({});
  const [cancelling, setCancelling] = useState<CalendarEntry>();
  const [paying, setPaying] = useState<CalendarEntry>();
  const [reloadToken, setReloadToken] = useState(0);
  const [pollToken, setPollToken] = useState(0);
  const silentReload = useRef(false);
  const weekRevision = useRef(0);
  const activeWeekScope = useRef<WeekScope | undefined>(undefined);
  const requestedRangeKey = useRef("");
  const loadedWeekScopeRef = useRef<WeekScope | undefined>(undefined);
  const [loadedWeekScope, setLoadedWeekScope] = useState<WeekScope>();
  const [siblingReady, setSiblingReady] = useState<
    Readonly<{
      studentId: string;
      names: readonly string[];
    }>
  >({ studentId: "", names: [] });

  const days = useMemo(() => visibleDays({ now, mode, offset, includeSunday: true }), [now, mode, offset]);
  // One day on screen: the strip lists that day's Monday–Sunday, as far as the booking window reaches.
  const strip = useMemo(() => {
    const shown = days[0];
    if (mode === "week" || !shown) return undefined;
    const first = offset - weekdays.indexOf(shown.weekday);
    const pills: { offset: number; day: CalendarDay }[] = [];
    for (let step = Math.max(0, first); step <= Math.min(calendarMaxOffsetDays, first + 6); step += 1) {
      const [day] = visibleDays({ now, mode: "day", offset: step, includeSunday: true });
      if (day) pills.push({ offset: step, day });
    }
    return pills;
  }, [days, mode, offset, now]);
  const firstDay = days[0];
  const lastDay = days[days.length - 1];
  const loadFrom = firstDay
    ? weekRangeFor(jerseyWeekKey(firstDay.startAt), calendarTimeZone)
    : undefined;
  const loadTo = lastDay
    ? weekRangeFor(jerseyWeekKey(lastDay.startAt), calendarTimeZone)
    : undefined;
  // Whole Monday–Sunday weeks, so the weekly class count is right even when a phone shows two days.
  const rangeFrom = loadFrom?.ok ? loadFrom.value.from : "";
  const rangeTo = loadTo?.ok ? loadTo.value.to : "";

  useEffect(() => {
    setOffset(0);
  }, [mode]);

  useEffect(() => {
    let active = true;
    const cached = cacheKey ? cachedMember(cacheKey) : undefined;
    setMemberState(cached ? "ready" : "loading");
    weekRevision.current += 1;
    activeWeekScope.current = undefined;
    loadedWeekScopeRef.current = undefined;
    setLoadedWeekScope(undefined);
    setWeek(undefined);
    setWeekStudentId("");
    setWeekRangeFrom("");
    setWeekRangeTo("");
    setSiblingReady({ studentId: "", names: [] });
    const applyMember = (loaded: CalendarMember) => {
      setMember(loaded);
      setSiblingReady({ studentId: "", names: [] });
      setSelectedStudentId((current) =>
        loaded.participants.some((p) => p.studentId === current)
          ? current
          : (loaded.participants[0]?.studentId ?? ""),
      );
      setMemberState("ready");
    };
    if (cached) applyMember(cached);
    repository
      .loadMember()
      .then((loaded) => {
        if (!active) return;
        applyMember(loaded);
        if (cacheKey) saveCachedMember(cacheKey, loaded);
      })
      .catch(() => {
        if (active) setMemberState("error");
      });
    return () => {
      active = false;
    };
  }, [repository, reloadToken, cacheKey]);

  useEffect(() => {
    if (!selectedStudentId || !rangeFrom || !rangeTo) return;
    let active = true;
    // A new week (or a return to an earlier one) is a new revision, so a booking or check-in still
    // running for the week left behind can never land on, or outdate, the week requested now.
    const rangeKey = `${selectedStudentId}|${rangeFrom}|${rangeTo}`;
    if (requestedRangeKey.current !== rangeKey) {
      requestedRangeKey.current = rangeKey;
      weekRevision.current += 1;
    }
    const requestedScope: WeekScope = {
      studentId: selectedStudentId,
      rangeFrom,
      rangeTo,
      revision: weekRevision.current,
    };
    activeWeekScope.current = requestedScope;
    const weekKey = weekCacheKey(requestedScope.studentId, rangeFrom, rangeTo);
    const applyWeek = (loadedWeek: CalendarWeekData) => {
      loadedWeekScopeRef.current = requestedScope;
      setLoadedWeekScope(requestedScope);
      setWeek(loadedWeek);
      setWeekStudentId(requestedScope.studentId);
      setWeekRangeFrom(requestedScope.rangeFrom);
      setWeekRangeTo(requestedScope.rangeTo);
      setWeekState("ready");
    };
    // A week this browser already showed paints now; the live answer below replaces it.
    const stale = cacheKey && !silentReload.current ? cachedWeek(cacheKey, weekKey) : undefined;
    if (stale) applyWeek(stale);
    else if (!silentReload.current) setWeekState("loading");
    silentReload.current = false;
    repository
      .loadWeek(requestedScope.studentId, requestedScope.rangeFrom, requestedScope.rangeTo)
      .then((loadedWeek) => {
        if (!active || !sameWeekScope(requestedScope, activeWeekScope.current)) return;
        applyWeek(loadedWeek);
        if (cacheKey) saveCachedWeek(cacheKey, weekKey, loadedWeek);
      })
      .catch(() => {
        if (active && sameWeekScope(requestedScope, activeWeekScope.current)) {
          setWeekState("error");
        }
      });
    return () => {
      active = false;
    };
  }, [repository, selectedStudentId, rangeFrom, rangeTo, reloadToken, pollToken, cacheKey]);

  const participantKey = (member?.participants ?? []).map((p) => p.studentId).join("\n");
  useEffect(() => {
    if (participantKey) onParticipants?.(participantKey.split("\n"));
  }, [participantKey, onParticipants]);

  const participant = member?.participants.find((p) => p.studentId === selectedStudentId);
  const selectedWeek =
    weekStudentId === selectedStudentId && weekRangeFrom === rangeFrom && weekRangeTo === rangeTo
      ? week
      : undefined;

  const { byDay: entriesByDay, walkIns } = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    // Classes the member could walk into right now without a booking (the /checkin door link).
    const walkIns: CalendarEntry[] = [];
    if (!selectedWeek || !participant) return { byDay: map, walkIns };
    const programs = new Map(selectedWeek.programs.map((p) => [p.programId, p]));
    const bookings = new Map(
      selectedWeek.bookings.filter((b) => b.status !== "cancelled").map((b) => [b.sessionId, b]),
    );
    const attendance = new Map(selectedWeek.attendance.map((a) => [a.sessionId, a]));
    const memberContext = {
      studentId: participant.studentId,
      membershipId: participant.membershipId,
      courseSessionIds: selectedWeek.courseSessionIds ?? [],
      ...(participant.membershipStartsAt
        ? {
            membershipStartsAt: participant.membershipStartsAt,
            membershipEndsAt: participant.membershipEndsAt,
          }
        : {}),
      participantType: participant.participantType,
      ...(participant.planParticipantTypes
        ? { planParticipantTypes: participant.planParticipantTypes }
        : {}),
      planClassSites: participant.planClassSites,
      planOpenMatSites: participant.planOpenMatSites,
      weeklyClassLimit: participant.weeklyClassLimit,
      ...(participant.introSite ? { introSite: participant.introSite } : {}),
      ...(participant.hasAttendedIntro !== undefined
        ? { hasAttendedIntro: participant.hasAttendedIntro }
        : {}),
      ...(participant.hasActiveMembership !== undefined
        ? { hasActiveMembership: participant.hasActiveMembership }
        : {}),
      ...(participant.trial ? { trial: participant.trial } : {}),
      ...(selectedWeek.access
        ? {
            hadMembership: selectedWeek.access.hadMembership,
            planPending: selectedWeek.access.planPending,
          }
        : {}),
      ...(participant.dateOfBirth ? { dateOfBirth: participant.dateOfBirth } : {}),
      ...(selectedWeek.groupAccess
        ? {
            additionalProgramIds: selectedWeek.groupAccess.programIds,
            officeProgramIds: selectedWeek.officeProgramIds ?? [],
            dateOfBirth: selectedWeek.groupAccess.dateOfBirth ?? participant.dateOfBirth,
          }
        : {}),
    };
    const classesBookedByWeek = new Map<string, number>();
    for (const row of selectedWeek.sessions) {
      const rowProgram = programs.get(row.programId);
      if (row.courseId || row.status === "cancelled" || !bookings.has(row.sessionId) || !rowProgram)
        continue;
      if (rowProgram.discipline === "open-mat" || row.accessMode === "private-lesson") continue;
      const key = jerseyWeekKey(row.startAt);
      classesBookedByWeek.set(key, (classesBookedByWeek.get(key) ?? 0) + 1);
    }
    const sorted = [...selectedWeek.sessions]
      .filter((s) => s.status !== "cancelled")
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
    for (const sessionRecord of sorted) {
      const program = programs.get(sessionRecord.programId);
      const day = dayOf(days, sessionRecord.startAt);
      // The server only sends a member's own private lessons; their plan does not decide those.
      // A session the member already booked or attended stays visible (as on the server), so a
      // booking still shows and can be cancelled after the office removes that access.
      if (
        !program ||
        !day ||
        (sessionRecord.accessMode !== "private-lesson" &&
          !bookings.has(sessionRecord.sessionId) &&
          !attendance.has(sessionRecord.sessionId) &&
          !canViewMemberSession(sessionRecord, program, memberContext))
      )
        continue;
      const booking = bookings.get(sessionRecord.sessionId);
      const derived = deriveSessionStatus({
        session: sessionRecord,
        program,
        member: memberContext,
        booking,
        attendance: attendance.get(sessionRecord.sessionId),
        bookedCount: selectedWeek.bookedCounts[sessionRecord.sessionId] ?? 0,
        weeklyClassesBooked: classesBookedByWeek.get(jerseyWeekKey(sessionRecord.startAt)) ?? 0,
        now,
      });
      if (
        !booking &&
        !attendance.has(sessionRecord.sessionId) &&
        !sessionRecord.courseId &&
        sessionRecord.accessMode !== "private-lesson" &&
        (derived.status === "open" || derived.status === "closed") &&
        isSelfCheckInWindowOpen(sessionRecord, isOpenMatProgram(program), now.getTime())
      ) {
        walkIns.push({ session: sessionRecord, program, derived, booking });
      }
      // Members see their own sessions, plus every upcoming session their age and centre admit:
      // bookable, or in grey with the reason (full, weekly limit, booking closed, needs a plan…).
      // Private lessons stay on the calendar, locked, so members know the office arranges them.
      const own =
        derived.status === "booked" || derived.status === "attended" || derived.status === "missed";
      if (
        !own &&
        (Date.parse(sessionRecord.startAt) <= now.getTime() ||
          (sessionRecord.courseId && derived.status === "closed"))
      )
        continue;
      const list = map.get(day.dateKey) ?? [];
      list.push({ session: sessionRecord, program, derived, booking });
      map.set(day.dateKey, list);
    }
    return { byDay: map, walkIns };
  }, [selectedWeek, participant, days, now]);

  const candidate: SelfCheckInCandidate | undefined = useMemo(
    () =>
      selectedWeek && participant
        ? nextSelfCheckInSession({ ...selectedWeek, nowMs: now.getTime() })
        : undefined,
    [selectedWeek, participant, now],
  );
  const candidateProgram = candidate
    ? selectedWeek?.programs.find((program) => program.programId === candidate.session.programId)
    : undefined;
  const candidateKind = candidate?.kind;
  const candidateSessionId = candidate?.session.sessionId;
  const minuteKey = Math.floor(now.getTime() / pollIntervalMs);

  useEffect(() => {
    const others = (member?.participants ?? []).filter((p) => p.studentId !== selectedStudentId);
    if (others.length === 0) {
      setSiblingReady({ studentId: selectedStudentId, names: [] });
      return;
    }
    let active = true;
    const from = new Date(now.getTime() - 3 * 3600000).toISOString();
    const to = new Date(now.getTime() + 3 * 3600000).toISOString();
    Promise.all(
      others.map(async (p) => {
        const data = await repository.loadWeek(p.studentId, from, to);
        return nextSelfCheckInSession({ ...data, nowMs: now.getTime() })?.kind === "ready"
          ? p.firstName
          : undefined;
      }),
    )
      .then((names) => {
        if (active) {
          setSiblingReady({
            studentId: selectedStudentId,
            names: names.filter((name): name is string => Boolean(name)),
          });
        }
      })
      .catch(() => {
        if (active) setSiblingReady({ studentId: selectedStudentId, names: [] });
      });
    return () => {
      active = false;
    };
  }, [member, selectedStudentId, repository, pollToken, minuteKey, now]);

  useEffect(() => {
    if (!candidateKind) return;
    const timer = setInterval(() => {
      silentReload.current = true;
      setPollToken((value) => value + 1);
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [candidateKind, candidateSessionId]);

  const applyBooking = useCallback((replacement: BookingRecord) => {
    setWeek((current) => {
      if (!current) return current;
      const others = current.bookings.filter((b) => b.sessionId !== replacement.sessionId);
      return { ...current, bookings: [replacement, ...others] };
    });
  }, []);

  /** Undo an optimistic change: put back what the session held before, or nothing. */
  const restoreBooking = useCallback((sessionId: string, previous: BookingRecord | undefined) => {
    setWeek((current) => {
      if (!current) return current;
      const others = current.bookings.filter((b) => b.sessionId !== sessionId);
      return { ...current, bookings: previous ? [previous, ...others] : others };
    });
  }, []);

  const handleCheckedIn = useCallback((scope: WeekScope, record: AttendanceRecord) => {
    if (
      !sameWeekScope(scope, activeWeekScope.current) ||
      !sameWeekScope(scope, loadedWeekScopeRef.current)
    ) {
      return;
    }
    const updatedScope = { ...scope, revision: scope.revision + 1 };
    weekRevision.current = updatedScope.revision;
    activeWeekScope.current = updatedScope;
    loadedWeekScopeRef.current = updatedScope;
    setLoadedWeekScope(updatedScope);
    setWeek((current) => {
      if (!current) return current;
      const others = current.attendance.filter(
        (attendance) => attendance.sessionId !== record.sessionId,
      );
      return { ...current, attendance: [record, ...others] };
    });
  }, []);

  const handleSelectStudent = useCallback(
    (studentId: string) => {
      if (studentId === selectedStudentId) return;
      silentReload.current = false;
      weekRevision.current += 1;
      activeWeekScope.current = undefined;
      loadedWeekScopeRef.current = undefined;
      setLoadedWeekScope(undefined);
      setWeek(undefined);
      setWeekStudentId("");
      setWeekRangeFrom("");
      setWeekRangeTo("");
      setSiblingReady({ studentId, names: [] });
      setSelectedStudentId(studentId);
    },
    [selectedStudentId],
  );

  const handleOffset = useCallback((nextOffset: number | null) => {
    if (nextOffset === null) return;
    // No re-scoping here: a day of the same Monday–Sunday week keeps the week loaded (or loading),
    // and a new range re-scopes in the week effect. Clearing the scope here dropped a same-week
    // response with nothing left to request it again.
    silentReload.current = false;
    setOffset(nextOffset);
  }, []);

  const flashNote = useCallback((sessionId: string, text: string) => {
    setNotes((current) => ({ ...current, [sessionId]: text }));
    setTimeout(() => {
      setNotes((current) => {
        const rest = { ...current };
        delete rest[sessionId];
        return rest;
      });
    }, noteLifetimeMs);
  }, []);

  const handleBook = useCallback(
    async (entry: CalendarEntry, payment?: PaygBookingPayment) => {
      if (!participant || entry.session.courseId) return;
      // A trial student has no membership, so every class they book is booked as an intro one.
      const onTrial = participant.trial !== undefined && !participant.membershipId;
      const isIntro = onTrial || isTrialOnlySession(entry.session, entry.program);
      if (!isIntro && !participant.membershipId) return;
      // Pay-as-you-go is paid for at booking: ask how before the place is taken.
      if (!isIntro && payment === undefined && isPerSessionPlan(participant.planId)) {
        setPaying(entry);
        return;
      }
      setBusyKey(entry.session.sessionId);
      // Show the place as taken at once; the server's answer confirms it or puts things back.
      if (!isIntro) {
        const at = new Date().toISOString();
        applyBooking({
          bookingId: "pending:" + entry.session.sessionId,
          academyId: entry.session.academyId,
          sessionId: entry.session.sessionId,
          studentId: participant.studentId,
          membershipId: participant.membershipId!,
          status: "confirmed",
          requestedAt: at,
          cancelledAt: null,
          cancellationReason: null,
          schemaVersion: "1",
          createdAt: at,
          createdBy: participant.studentId,
          updatedAt: at,
          updatedBy: participant.studentId,
        });
        flashNote(entry.session.sessionId, bookedNote);
      }
      try {
        const booking = await repository.book(
          isIntro
            ? {
                kind: "intro",
                sessionId: entry.session.sessionId,
                studentId: participant.studentId,
              }
            : {
                kind: "membership",
                sessionId: entry.session.sessionId,
                studentId: participant.studentId,
                membershipId: participant.membershipId!,
                ...(payment ? { paygPayment: payment } : {}),
              },
        );
        applyBooking(booking);
        if (isIntro) flashNote(entry.session.sessionId, "Free trial class booked.");
      } catch (error) {
        if (!isIntro) restoreBooking(entry.session.sessionId, entry.booking);
        flashNote(entry.session.sessionId, bookingFailureMessage(error));
      } finally {
        setBusyKey("");
      }
    },
    [participant, repository, applyBooking, restoreBooking, flashNote],
  );

  /** The class invoice exists from the booking; until it is paid the class reads as unpaid. */
  async function bookAndPayOnline(
    entry: CalendarEntry,
    method: OnlineCheckoutMethod,
  ): Promise<void> {
    if (!participant?.membershipId) throw new Error("This class could not be booked.");
    const { membershipId, studentId } = participant;
    const { sessionId } = entry.session;
    try {
      applyBooking(
        await repository.book({
          kind: "membership",
          sessionId,
          studentId,
          membershipId,
          paygPayment: { method: "at_venue" },
        }),
      );
    } catch (error) {
      throw new Error(bookingFailureMessage(error));
    }
    try {
      const { invoices } = await listFinancialAccount();
      const due = invoices.find(
        ({ invoice, balanceMinor }) =>
          balanceMinor > 0 &&
          invoice.status !== "void" &&
          invoice.membershipId === membershipId &&
          invoice.sourceRef?.endsWith(`/sessions/${sessionId}`),
      );
      if (!due) throw new Error("Class invoice unavailable");
      await startOnlinePayment(due.invoice.invoiceId, method);
    } catch {
      setPaying(undefined);
      flashNote(sessionId, "Booked, but not paid. Pay it from Invoices & payments.");
    }
  }

  const handleConfirmCancel = useCallback(
    async (entry: CalendarEntry) => {
      if (!participant) return;
      setBusyKey(entry.session.sessionId);
      try {
        if (entry.session.courseId && repository.setCourseAbsence) {
          const absent = entry.booking?.schemaVersion === "2" && entry.booking.absent;
          applyBooking(
            await repository.setCourseAbsence(
              entry.session.sessionId,
              participant.studentId,
              !absent,
            ),
          );
          return;
        }
        // Close the dialog and free the place on screen at once; a refusal puts the booking back.
        setCancelling(undefined);
        if (entry.booking) applyBooking({ ...entry.booking, status: "cancelled" });
        const booking = await repository.cancel({
          sessionId: entry.session.sessionId,
          studentId: participant.studentId,
          reason: "member_cancelled",
        });
        applyBooking(booking);
      } catch (error) {
        if (!entry.session.courseId) restoreBooking(entry.session.sessionId, entry.booking);
        flashNote(entry.session.sessionId, cancellationFailureMessage(error));
      } finally {
        setBusyKey("");
        setCancelling(undefined);
      }
    },
    [participant, repository, applyBooking, restoreBooking, flashNote],
  );

  const next = nextOffset(mode, offset, now, true);
  const prev = prevOffset(mode, offset, now, true);
  const weekColumns =
    mode === "day" ? "minmax(0, 1fr)" : days.map((day) => (day.isToday ? "1.6fr" : "1fr")).join(" ");
  const weekStyle = { "--week-columns": weekColumns } as React.CSSProperties;
  const failed = memberState === "error" || weekState === "error";
  // No active/trial membership on a known plan: the week effect never runs, so say so plainly.
  const noParticipants = memberState === "ready" && (member?.participants.length ?? 0) === 0;
  const loading = memberState === "loading" || weekState === "loading";
  const siblingHint =
    siblingReady.studentId === selectedStudentId && siblingReady.names.length > 0
      ? siblingReady.names[0] + " is ready too. Switch to " + siblingReady.names[0]
      : undefined;
  const candidateScope = candidate && participant ? loadedWeekScope : undefined;
  const top =
    typeof topSlot === "function" ? (selectedStudentId ? topSlot(selectedStudentId, () => setReloadToken((value) => value + 1)) : null) : topSlot;
  const blocked = selectedStudentId ? (gate?.(selectedStudentId) ?? null) : null;

  // A teen account neither sees nor manages the plan (B3): the bands keep their text, not the link.
  const planLink = session.role === "teenStudent" ? null : <a href="/account/membership">Choose a plan</a>;
  return (
    <main className="member-app">
      <CalendarHeader
        displayName={session.displayName}
        onSelectStudent={handleSelectStudent}
        onSignOut={onSignOut}
        participants={member?.participants ?? []}
        selectedStudentId={selectedStudentId}
        showPlanLink={planLink !== null}
      />
      {!blocked && !failed && weekState === "ready" && candidate && participant ? (
        <ReadyForJiuJitsu
          candidate={candidate}
          clockIn={(input) => repository.clockIn(input)}
          key={participant.studentId + ":" + candidate.session.sessionId}
          onCheckedIn={(record) => {
            if (candidateScope) handleCheckedIn(candidateScope, record);
          }}
          studentId={participant.studentId}
          autoCheckIn={checkIn}
          {...(candidateProgram ? { program: candidateProgram } : {})}
          {...(siblingHint ? { siblingHint } : {})}
        />
      ) : null}
      {checkIn && !blocked && !failed && weekState === "ready" && !candidate && participant ? (
        <WalkInCheckIn
          entries={walkIns}
          key={participant.studentId}
          onCheckedIn={() => setReloadToken((value) => value + 1)}
          studentId={participant.studentId}
          {...(participant.membershipId ? { membershipId: participant.membershipId } : {})}
          {...(repository.walkIn ? { walkIn: repository.walkIn.bind(repository) } : {})}
        />
      ) : null}
      {top ? <div className="member-top">{top}</div> : null}
      {!failed && participant?.trial ? (
        <p className="calendar-trial-band" role="status">
          {participant.trial.status === "active" && participant.trial.attendedCount > 0 ? (
            <>
              {trialClassesLeft(participant.trial) > 0
                ? `${trialClassesLeft(participant.trial)} free ${trialClassesLeft(participant.trial) === 1 ? "class" : "classes"} left in your trial.`
                : "Your last free class is booked."}{" "}
              Choose a plan to keep training after it ends.{" "}
              {planLink}
            </>
          ) : participant.trial.status === "active" &&
            (trialClassesLeft(participant.trial) > 0 || participant.trial.futureBookings > 0) ? (
            `Trial · ${trialClassesLeft(participant.trial)} of ${participant.trial.allowance} classes left · ends ${new Date(participant.trial.expiresAt).toLocaleDateString("en-GB")}`
          ) : (
            <>
              {trialEndedNotice}{" "}
              {planLink}
            </>
          )}
        </p>
      ) : null}
      {!failed && memberState === "ready" && participant && !participant.trial &&
      participant.hasActiveMembership === false ? (
        <p className="calendar-trial-band" role="status">
          {selectedWeek?.access?.planPending ? (
            `${participant.firstName}'s plan is waiting for the office to approve it.`
          ) : (
            <>
              {participant.firstName}{" "}
              {selectedWeek?.access?.hadMembership
                ? "needs a renewal to book classes."
                : "needs a subscription to book classes."}{" "}
              {planLink}
            </>
          )}
        </p>
      ) : null}
      {selectedWeek?.groupAccess?.ageRange ? (
        <p className="member-calendar-range">
          You can also book classes for ages {ageSpanLabel(selectedWeek.groupAccess.ageRange)}.
        </p>
      ) : null}
      <section aria-label="Calendar" className="member-body">
        {viewport === "desktop" ? (
          <CalendarModeSwitch mode={chosenMode} onChange={setChosenMode} />
        ) : null}
        <DayStrip
          canNext={!failed && next !== null}
          canPrev={!failed && prev !== null}
          days={strip ? strip.map((pill) => pill.day) : days}
          onNext={() => handleOffset(next)}
          onPrev={() => handleOffset(prev)}
          {...(strip
            ? {
                selectedDateKey: days[0]?.dateKey,
                onSelectDay: (dateKey: string) =>
                  handleOffset(strip.find((pill) => pill.day.dateKey === dateKey)?.offset ?? null),
              }
            : {})}
        />
        {blocked ? (
          blocked
        ) : failed ? (
          <div className="calendar-error" role="alert">
            <p>Couldn&apos;t load your calendar.</p>
            <button
              className="session-action"
              onClick={() => setReloadToken((value) => value + 1)}
              type="button"
            >
              Try again
            </button>
          </div>
        ) : noParticipants ? (
          <div className="calendar-error" role="status">
            <p>
              Your account is not linked to a member yet. Please contact the academy and they will
              set it up for you.
            </p>
          </div>
        ) : (
          <div className={`member-week${mode === "day" ? " member-week--day" : ""}`} style={weekStyle}>
            {days.map((day) => (
              <DayColumn
                busyKey={busyKey}
                day={day}
                entries={entriesByDay.get(day.dateKey) ?? []}
                hasTrial={participant?.trial !== undefined}
                key={day.dateKey}
                studentId={participant?.studentId}
                planHref={session.role === "teenStudent" ? undefined : "/account/membership"}
                membershipId={participant?.membershipId}
                loading={loading}
                notes={notes}
                now={now}
                onBook={(entry) => void handleBook(entry)}
                onCancelRequest={(entry) =>
                  entry.session.courseId ? void handleConfirmCancel(entry) : setCancelling(entry)
                }
              />
            ))}
          </div>
        )}
      </section>
      <CancelDialog
        busy={busyKey !== ""}
        day={cancelling ? dayOf(days, cancelling.session.startAt) : undefined}
        entry={cancelling}
        onConfirm={(entry) => void handleConfirmCancel(entry)}
        onKeep={() => setCancelling(undefined)}
      />
      {paying && participant ? (
        <PaygPaymentDialog
          key={paying.session.sessionId}
          onChoose={(payment) => {
            const entry = paying;
            setPaying(undefined);
            void handleBook(entry, payment);
          }}
          onClose={() => setPaying(undefined)}
          onPayOnline={(method) => bookAndPayOnline(paying, method)}
          priceMinor={planPriceMinor(participant.planId)}
          session={paying.session}
          studentId={participant.studentId}
        />
      ) : null}
    </main>
  );
}
