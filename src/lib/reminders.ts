/**
 * Reminder rules (follow-up dates on an application). Pure module, shared by
 * the tracker actions and the UI.
 *
 * CONTRACT (orchestrator, plan-v1 C1); bodies by the backend (B1).
 * A reminder is due on a DAY ("YYYY-MM-DD"); `reminder.due_at` stores that day
 * at 12:00 UTC, like every other day stored by the app (dayToTimestamp /
 * timestampToDay from ./tracker); compare by day, never by exact time.
 */

import { z } from "zod";
import { isValidDay } from "./tracker";

export const MAX_REMINDER_NOTE_CHARS = 300;
export const MAX_OPEN_REMINDERS_PER_APPLICATION = 20;
/** Open and done together. */
export const MAX_REMINDERS_PER_APPLICATION = 100;
/** Earliest day a reminder may have (also keeps the value inside what Postgres stores). */
export const MIN_REMINDER_DAY = "2000-01-01";

export type ReminderView = {
  id: string;
  applicationId: string;
  /** Of the application, for lists outside the application page. */
  company: string;
  role: string;
  dueDay: string;
  note: string | null;
  doneAt: Date | null;
};

export type ReminderStatus = "overdue" | "today" | "upcoming" | "done";

/** "done" when doneAt is set, else compares dueDay with `today` (the user's day). */
export function reminderStatus(r: Pick<ReminderView, "dueDay" | "doneAt">, today: string): ReminderStatus {
  if (r.doneAt) return "done";
  if (r.dueDay < today) return "overdue";
  if (r.dueDay === today) return "today";
  return "upcoming";
}

/** The last day a reminder may be set for: two years after `today`. */
function lastAllowedDay(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 2);
  return d.toISOString().slice(0, 10);
}

/**
 * Add-reminder form, exact field names: applicationId (uuid), day (YYYY-MM-DD,
 * a valid date, not more than 2 years ahead; past days allowed back to MIN_REMINDER_DAY), note (optional,
 * trimmed, <= MAX_REMINDER_NOTE_CHARS).
 *
 * `today` is the user's day (getUserToday()); the application's ownership is
 * checked by the action, not here.
 */
export function parseReminderForm(
  fd: FormData,
  today: string,
): { ok: true; data: { applicationId: string; day: string; note: string | null } } | { ok: false; error: string } {
  const applicationId = String(fd.get("applicationId") ?? "").trim();
  if (!z.uuid().safeParse(applicationId).success) return { ok: false, error: "Application not found." };

  const day = String(fd.get("day") ?? "").trim();
  if (!isValidDay(day)) return { ok: false, error: "Please choose a valid date." };
  if (day < MIN_REMINDER_DAY) return { ok: false, error: "Choose a date from the year 2000 onwards." };
  if (day > lastAllowedDay(today)) return { ok: false, error: "Choose a date within the next two years." };

  const note = String(fd.get("note") ?? "").trim();
  if (note.length > MAX_REMINDER_NOTE_CHARS) {
    return { ok: false, error: `The note can be at most ${MAX_REMINDER_NOTE_CHARS} characters.` };
  }

  return { ok: true, data: { applicationId, day, note: note === "" ? null : note } };
}

/** Open reminders first (overdue, today, upcoming by day), then done ones (newest first). */
export function sortReminders<T extends Pick<ReminderView, "dueDay" | "doneAt">>(list: T[], today: string): T[] {
  const open = list.filter((r) => reminderStatus(r, today) !== "done");
  const done = list.filter((r) => reminderStatus(r, today) === "done");
  // Overdue < today < upcoming is the same as ascending by day; sort is stable.
  open.sort((a, b) => (a.dueDay < b.dueDay ? -1 : a.dueDay > b.dueDay ? 1 : 0));
  done.sort((a, b) => (b.doneAt as Date).getTime() - (a.doneAt as Date).getTime());
  return [...open, ...done];
}
