import "server-only";
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { applications, reminders } from "@/db/schema";
import { sortReminders, type ReminderView } from "./reminders";
import { timestampToDay } from "./tracker";

/**
 * Reminder data access, scoped by user id (a reminder belongs to the user AND
 * to one of the user's applications): every query filters on both tables.
 */

const columns = {
  id: reminders.id,
  applicationId: reminders.applicationId,
  company: applications.company,
  role: applications.role,
  dueAt: reminders.dueAt,
  note: reminders.note,
  doneAt: reminders.doneAt,
};

type Row = {
  id: string;
  applicationId: string | null;
  company: string;
  role: string;
  dueAt: Date;
  note: string | null;
  doneAt: Date | null;
};

function toView(r: Row): ReminderView {
  return {
    id: r.id,
    // The inner join on applications means it is never null here.
    applicationId: r.applicationId as string,
    company: r.company,
    role: r.role,
    dueDay: timestampToDay(r.dueAt),
    note: r.note,
    doneAt: r.doneAt,
  };
}

/** Every reminder of one of the user's applications, sorted with sortReminders (`today` = the user's day). [] if not the user's. */
export async function listApplicationReminders(userId: string, applicationId: string, today: string): Promise<ReminderView[]> {
  if (!z.uuid().safeParse(applicationId).success) return [];
  const rows = await db
    .select(columns)
    .from(reminders)
    .innerJoin(applications, eq(reminders.applicationId, applications.id))
    .where(
      and(
        eq(reminders.userId, userId),
        eq(applications.userId, userId),
        eq(reminders.applicationId, applicationId),
      ),
    );
  return sortReminders(rows.map(toView), today);
}

/** At most this many are returned (oldest first); the cap keeps the tracker page bounded. */
export const MAX_DUE_REMINDERS = 200;

/** Open (not done) reminders due `today` (the user's day) or earlier, across all the user's applications, oldest first, at most MAX_DUE_REMINDERS. */
export async function listDueReminders(userId: string, today: string): Promise<ReminderView[]> {
  // due_at is the due DAY stored at 12:00 UTC, so "today or earlier" in the
  // user's day is "before 00:00 UTC of the day after `today`" (as a day label).
  const startOfTomorrow = new Date(new Date(`${today}T00:00:00Z`).getTime() + 86_400_000);
  const rows = await db
    .select(columns)
    .from(reminders)
    .innerJoin(applications, eq(reminders.applicationId, applications.id))
    .where(
      and(
        eq(reminders.userId, userId),
        eq(applications.userId, userId),
        isNull(reminders.doneAt),
        lt(reminders.dueAt, startOfTomorrow),
      ),
    )
    .orderBy(asc(reminders.dueAt), asc(reminders.createdAt))
    .limit(MAX_DUE_REMINDERS);
  return rows.map(toView);
}
