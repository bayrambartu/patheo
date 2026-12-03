/**
 * Job Tracker rules shared by the database schema, the server actions and the UI.
 * Pure functions only: no database, no React, no server-only imports. That keeps
 * the metric definitions in one place and easy to test.
 */

/* -------------------------------------------------------------------------- */
/*  Statuses and events                                                       */
/* -------------------------------------------------------------------------- */

export const APPLICATION_STATUSES = [
  "saved",
  "applied",
  "screening",
  "interview",
  "offer",
  "rejected",
  "withdrawn",
  "no_response",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  saved: "Saved",
  applied: "Applied",
  screening: "Screening",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  no_response: "No response",
};

export const EVENT_TYPES = ["status_change", "note", "feedback", "contact"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Event types a user can write by hand (status changes are recorded for them). */
export const NOTE_EVENT_TYPES = ["note", "feedback", "contact"] as const;
export type NoteEventType = (typeof NOTE_EVENT_TYPES)[number];

export const EVENT_LABELS: Record<EventType, string> = {
  status_change: "Status",
  note: "Note",
  feedback: "Company feedback",
  contact: "Contact",
};

export const MAX_APPLICATIONS_PER_USER = 1000;
export const MAX_EVENTS_PER_APPLICATION = 500;

export const SOURCE_SUGGESTIONS = [
  "LinkedIn",
  "Company website",
  "Job board",
  "Referral",
  "Recruiter",
  "Other",
] as const;

/* -------------------------------------------------------------------------- */
/*  Metric definitions                                                        */
/*                                                                            */
/*  applications   every application except ones still at Saved, and ones     */
/*                 withdrawn before they were ever sent                       */
/*  response rate  reached Screening or further / applications                */
/*  interview rate reached Interview or further / applications                */
/*  offer rate     reached Offer / reached Interview or further               */
/*                                                                            */
/*  "Reached" looks at the whole history, not just today's status, so an      */
/*  application rejected after an interview still counts as interviewed.      */
/* -------------------------------------------------------------------------- */

/** Only these statuses are steps of the funnel; the rest are ways it ends. */
const STAGE_RANK: Partial<Record<ApplicationStatus, number>> = {
  applied: 1,
  screening: 2,
  interview: 3,
  offer: 4,
};

export type MetricApplication = {
  id: string;
  status: ApplicationStatus;
  appliedAt: string | null;
};
export type MetricEvent = {
  applicationId: string;
  toStatus: ApplicationStatus | null;
};

export function isCountedApplication(a: Pick<MetricApplication, "status" | "appliedAt">) {
  if (a.status === "saved") return false;
  if (a.status === "withdrawn" && !a.appliedAt) return false;
  return true;
}

export type Rate = { num: number; den: number; pct: number | null };
const rate = (num: number, den: number): Rate => ({
  num,
  den,
  pct: den === 0 ? null : (num / den) * 100,
});

export type Metrics = {
  applications: number;
  inPlay: number;
  /** Current status of each counted application. Sums to `applications`. */
  pipeline: {
    applied: number;
    screening: number;
    interview: number;
    offer: number;
    rejected: number;
    closed: number;
  };
  responseRate: Rate;
  interviewRate: Rate;
  offerRate: Rate;
};

export function computeMetrics(
  apps: MetricApplication[],
  events: MetricEvent[],
): Metrics {
  const furthest = new Map<string, number>();
  for (const e of events) {
    const r = e.toStatus ? STAGE_RANK[e.toStatus] : undefined;
    if (r) furthest.set(e.applicationId, Math.max(furthest.get(e.applicationId) ?? 0, r));
  }

  const pipeline = { applied: 0, screening: 0, interview: 0, offer: 0, rejected: 0, closed: 0 };
  let n = 0, screened = 0, interviewed = 0, offered = 0;

  for (const a of apps) {
    if (!isCountedApplication(a)) continue;
    n++;

    if (a.status === "withdrawn" || a.status === "no_response") pipeline.closed++;
    else if (a.status === "rejected") pipeline.rejected++;
    else if (a.status !== "saved") pipeline[a.status]++;

    const reached = Math.max(furthest.get(a.id) ?? 0, STAGE_RANK[a.status] ?? 0);
    if (reached >= 2) screened++;
    if (reached >= 3) interviewed++;
    if (reached >= 4) offered++;
  }

  return {
    applications: n,
    inPlay: pipeline.applied + pipeline.screening + pipeline.interview + pipeline.offer,
    pipeline,
    responseRate: rate(screened, n),
    interviewRate: rate(interviewed, n),
    offerRate: rate(offered, interviewed),
  };
}

/* -------------------------------------------------------------------------- */
/*  Applications per week / per day (in the user's day)                      */
/* -------------------------------------------------------------------------- */

/** `start` is the first day of the bucket, "YYYY-MM-DD". */
export type CountBucket = { start: string; count: number };
export type WeekBucket = CountBucket;
export type DayBucket = CountBucket;
export type ChartPeriod = "day" | "week";
export const CHART_DAYS = 14;

const DAY_MS = 86_400_000;

/**
 * The UTC calendar day. Do NOT use it to decide "today" for a user (their day
 * can differ by up to a day): use getUserToday() / todayIn() from ./time-zone.
 */
export function todayUtc(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - sinceMonday * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The last `weeks` weeks, oldest first, the current week last. `today` is the
 * user's calendar day ("YYYY-MM-DD"); the current week is the Monday-based
 * week containing it.
 */
export function weeklyApplications(
  apps: Pick<MetricApplication, "status" | "appliedAt">[],
  today: string,
  weeks = 8,
): WeekBucket[] {
  const thisMonday = new Date(`${mondayOf(today)}T00:00:00Z`).getTime();
  const buckets: WeekBucket[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    buckets.push({
      start: new Date(thisMonday - i * 7 * DAY_MS).toISOString().slice(0, 10),
      count: 0,
    });
  }
  const byStart = new Map(buckets.map((b) => [b.start, b]));
  for (const a of apps) {
    if (!a.appliedAt || !isCountedApplication(a)) continue;
    const bucket = byStart.get(mondayOf(a.appliedAt));
    if (bucket) bucket.count++;
  }
  return buckets;
}

/**
 * The last `days` calendar days, oldest first, `today` last. Counts the same
 * applications as weeklyApplications, bucketed by their exact applied day;
 * anything outside the window (older or after today) is ignored.
 */
export function dailyApplications(
  apps: Pick<MetricApplication, "status" | "appliedAt">[],
  today: string,
  days = CHART_DAYS,
): DayBucket[] {
  const end = new Date(`${today}T00:00:00Z`).getTime();
  const buckets: DayBucket[] = [];
  for (let i = days - 1; i >= 0; i--) {
    buckets.push({ start: new Date(end - i * DAY_MS).toISOString().slice(0, 10), count: 0 });
  }
  const byStart = new Map(buckets.map((b) => [b.start, b]));
  for (const a of apps) {
    if (!a.appliedAt || !isCountedApplication(a)) continue;
    const bucket = byStart.get(a.appliedAt);
    if (bucket) bucket.count++;
  }
  return buckets;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Labels for the day chart's x-axis, one per bucket start ("YYYY-MM-DD"), null
 * = no label. Every other bucket counting back from the last is labelled. A
 * label is "Mon D" for the first labelled bucket and whenever the month changes
 * from the previous labelled one, otherwise just the day number. Never a year.
 */
export function dayAxisLabels(starts: string[]): (string | null)[] {
  const last = starts.length - 1;
  let prevMonth: string | null = null;
  return starts.map((start, i) => {
    if ((last - i) % 2 !== 0) return null;
    const month = start.slice(0, 7); // year + month, so a 13-month gap can't match
    const day = Number(start.slice(8, 10));
    const label = month === prevMonth ? String(day) : `${MONTHS[Number(start.slice(5, 7)) - 1]} ${day}`;
    prevMonth = month;
    return label;
  });
}

/** A clean top-of-axis value with an integer midpoint (4, 6, 8, 10, 20, 40, ...). */
export function niceAxisMax(max: number): number {
  for (const c of [4, 6, 8, 10, 20, 40, 60, 80, 100, 200, 400, 600, 800, 1000]) {
    if (max <= c) return c;
  }
  return Math.ceil(max / 1000) * 1000;
}

/* -------------------------------------------------------------------------- */
/*  List filters                                                              */
/* -------------------------------------------------------------------------- */

export const FILTER_KEYS = [
  "all",
  "active",
  "favorites",
  "saved",
  "applied",
  "screening",
  "interview",
  "offer",
  "rejected",
  "closed",
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

export const FILTER_LABELS: Record<FilterKey, string> = {
  all: "All",
  active: "Active",
  favorites: "Favorites",
  saved: "Saved",
  applied: "Applied",
  screening: "Screening",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  closed: "Closed",
};

export function parseFilter(value: string | undefined): FilterKey {
  return (FILTER_KEYS as readonly string[]).includes(value ?? "")
    ? (value as FilterKey)
    : "all";
}

export function matchesFilter(
  a: { status: ApplicationStatus; favorite: boolean },
  filter: FilterKey,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "active":
      return a.status === "applied" || a.status === "screening" ||
        a.status === "interview" || a.status === "offer";
    case "favorites":
      return a.favorite;
    case "closed":
      return a.status === "withdrawn" || a.status === "no_response";
    default:
      return a.status === filter;
  }
}

/* -------------------------------------------------------------------------- */
/*  Dates                                                                     */
/* -------------------------------------------------------------------------- */

/** "YYYY-MM-DD" that is also a real calendar day. */
export function isValidDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Events are stored at noon UTC so the day never shifts with the viewer's timezone. */
export function dayToTimestamp(day: string): Date {
  return new Date(`${day}T12:00:00Z`);
}

export function timestampToDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** "2026-11-19" -> "Nov 19" (adds the year when it isn't the current one). */
export function formatDay(day: string | null, now = new Date()): string {
  if (!day) return "—";
  const d = new Date(`${day}T00:00:00Z`);
  const sameYear = d.getUTCFullYear() === now.getUTCFullYear();
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

export function formatDayFull(day: string | null): string {
  if (!day) return "—";
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/* -------------------------------------------------------------------------- */
/*  Form parsing                                                              */
/* -------------------------------------------------------------------------- */

type Parsed<T> = { ok: true; data: T } | { ok: false; error: string };
const fail = <T>(error: string): Parsed<T> => ({ ok: false, error });

function field(fd: FormData, key: string) {
  return String(fd.get(key) ?? "").trim();
}

function httpUrl(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export type ApplicationDetails = {
  company: string;
  role: string;
  jobUrl: string | null;
  source: string;
  appliedAt: string | null;
  postingText: string | null;
};

export function parseApplicationDetails(fd: FormData): Parsed<ApplicationDetails> {
  const company = field(fd, "company");
  if (!company) return fail("Company is required.");
  if (company.length > 120) return fail("Company name is too long (max 120).");

  const role = field(fd, "role");
  if (!role) return fail("Role is required.");
  if (role.length > 120) return fail("Role is too long (max 120).");

  let jobUrl: string | null = null;
  const url = field(fd, "jobUrl");
  if (url) {
    if (url.length > 500) return fail("Link is too long.");
    jobUrl = httpUrl(url);
    if (!jobUrl) return fail("Link must start with http:// or https://");
  }

  const source = field(fd, "source") || "Other";
  if (source.length > 60) return fail("Source is too long (max 60).");

  const applied = field(fd, "appliedAt");
  if (applied && !isValidDay(applied)) return fail("Applied date is not valid.");

  const posting = field(fd, "postingText");
  if (posting.length > 20_000) return fail("The job posting is too long (max 20,000 characters).");

  return {
    ok: true,
    data: {
      company,
      role,
      jobUrl,
      source,
      appliedAt: applied || null,
      postingText: posting || null,
    },
  };
}

export function parseStatus(value: string): ApplicationStatus | null {
  return (APPLICATION_STATUSES as readonly string[]).includes(value)
    ? (value as ApplicationStatus)
    : null;
}

export type StatusChange = {
  status: ApplicationStatus;
  /** "YYYY-MM-DD", or null for today. */
  day: string | null;
  note: string | null;
};

export function parseStatusChange(fd: FormData): Parsed<StatusChange> {
  const status = parseStatus(field(fd, "status"));
  if (!status) return fail("Please choose a status.");
  const day = field(fd, "date");
  if (day && !isValidDay(day)) return fail("Date is not valid.");
  const note = field(fd, "note");
  if (note.length > 2000) return fail("Note is too long (max 2000 characters).");
  return { ok: true, data: { status, day: day || null, note: note || null } };
}

export type NoteInput = { type: NoteEventType; day: string | null; note: string };

export function parseNote(fd: FormData): Parsed<NoteInput> {
  const type = field(fd, "type");
  if (!(NOTE_EVENT_TYPES as readonly string[]).includes(type)) {
    return fail("Please choose what you are adding.");
  }
  const note = field(fd, "note");
  if (!note) return fail("Please write something.");
  if (note.length > 2000) return fail("Text is too long (max 2000 characters).");
  const day = field(fd, "date");
  if (day && !isValidDay(day)) return fail("Date is not valid.");
  return { ok: true, data: { type: type as NoteEventType, day: day || null, note } };
}
