"use server";

import { and, count, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { applicationEvents, applications, reminders } from "@/db/schema";
import { analyzeApplication } from "@/lib/analyzer";
import {
  MAX_OPEN_REMINDERS_PER_APPLICATION,
  MAX_REMINDERS_PER_APPLICATION,
  parseReminderForm,
} from "@/lib/reminders";
import { requireUserId } from "@/lib/session";
import { getUserToday } from "@/lib/time-zone-server";
import {
  MAX_APPLICATIONS_PER_USER,
  MAX_EVENTS_PER_APPLICATION,
  NOTE_EVENT_TYPES,
  dayToTimestamp,
  parseApplicationDetails,
  parseNote,
  parseStatus,
  parseStatusChange,
} from "@/lib/tracker";

export type ActionState = { ok?: boolean; error?: string; cached?: boolean } | undefined;

const NOT_FOUND = { error: "Application not found." } as const;

function refresh() {
  revalidatePath("/tracker");
  revalidatePath("/tracker/[id]", "page");
}

/** The user's own application, or undefined. Every write goes through this. */
async function ownApplication(userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return undefined;
  return db.query.applications.findFirst({
    where: and(eq(applications.id, id), eq(applications.userId, userId)),
  });
}

async function eventCount(applicationId: string) {
  const [{ total }] = await db
    .select({ total: count() })
    .from(applicationEvents)
    .where(eq(applicationEvents.applicationId, applicationId));
  return total;
}

export async function createApplicationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const userId = await requireUserId();

  const parsed = parseApplicationDetails(formData);
  if (!parsed.ok) return { error: parsed.error };
  const status = parseStatus(String(formData.get("status") ?? ""));
  if (!status) return { error: "Please choose a status." };

  const [{ total }] = await db
    .select({ total: count() })
    .from(applications)
    .where(eq(applications.userId, userId));
  if (total >= MAX_APPLICATIONS_PER_USER) {
    return { error: `You can track up to ${MAX_APPLICATIONS_PER_USER} applications.` };
  }

  // Anything past "saved" has been sent, so it has an applied date.
  const appliedAt = status === "saved" ? null : (parsed.data.appliedAt ?? (await getUserToday()));

  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(applications)
      .values({ ...parsed.data, userId, status, appliedAt })
      .returning({ id: applications.id });
    // The first event makes the history complete: "reached" metrics read it.
    await tx.insert(applicationEvents).values({
      applicationId: row.id,
      type: "status_change",
      fromStatus: null,
      toStatus: status,
      occurredAt: appliedAt ? dayToTimestamp(appliedAt) : new Date(),
    });
  });

  refresh();
  return { ok: true };
}

export async function updateApplicationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const userId = await requireUserId();
  const existing = await ownApplication(userId, String(formData.get("id") ?? ""));
  if (!existing) return NOT_FOUND;

  const parsed = parseApplicationDetails(formData);
  if (!parsed.ok) return { error: parsed.error };

  await db
    .update(applications)
    .set({
      ...parsed.data,
      // The applied date can be corrected but not removed once the job was sent.
      appliedAt: existing.status === "saved" ? existing.appliedAt : (parsed.data.appliedAt ?? existing.appliedAt),
      updatedAt: new Date(),
    })
    .where(and(eq(applications.id, existing.id), eq(applications.userId, userId)));

  refresh();
  return { ok: true };
}

export async function changeStatusAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const userId = await requireUserId();
  const existing = await ownApplication(userId, String(formData.get("id") ?? ""));
  if (!existing) return NOT_FOUND;

  const parsed = parseStatusChange(formData);
  if (!parsed.ok) return { error: parsed.error };
  const { status, note } = parsed.data;
  if (status === existing.status) return { error: "It already has that status." };
  if ((await eventCount(existing.id)) >= MAX_EVENTS_PER_APPLICATION) {
    return { error: "This application has too many events." };
  }

  const day = parsed.data.day ?? (await getUserToday());

  // First time it leaves "saved" it gets an applied date. Withdrawing something
  // that was never sent doesn't count as applying.
  const wasSent = !(existing.status === "saved" && status === "withdrawn");
  const appliedAt =
    existing.appliedAt ?? (status !== "saved" && wasSent ? day : null);

  await db.transaction(async (tx) => {
    await tx
      .update(applications)
      .set({ status, appliedAt, updatedAt: new Date() })
      .where(and(eq(applications.id, existing.id), eq(applications.userId, userId)));
    await tx.insert(applicationEvents).values({
      applicationId: existing.id,
      type: "status_change",
      fromStatus: existing.status,
      toStatus: status,
      note,
      occurredAt: dayToTimestamp(day),
    });
  });

  refresh();
  return { ok: true };
}

export async function addNoteAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const userId = await requireUserId();
  const existing = await ownApplication(userId, String(formData.get("id") ?? ""));
  if (!existing) return NOT_FOUND;

  const parsed = parseNote(formData);
  if (!parsed.ok) return { error: parsed.error };
  if ((await eventCount(existing.id)) >= MAX_EVENTS_PER_APPLICATION) {
    return { error: "This application has too many events." };
  }

  await db.insert(applicationEvents).values({
    applicationId: existing.id,
    type: parsed.data.type,
    note: parsed.data.note,
    occurredAt: dayToTimestamp(parsed.data.day ?? (await getUserToday())),
  });
  await db
    .update(applications)
    .set({ updatedAt: new Date() })
    .where(eq(applications.id, existing.id));

  refresh();
  return { ok: true };
}

/** Notes, feedback and contacts can be removed. Status changes can't: metrics read them. */
export async function deleteNoteAction(formData: FormData): Promise<void> {
  const userId = await requireUserId();
  const id = String(formData.get("id") ?? "");
  if (!z.uuid().safeParse(id).success) return;

  await db.delete(applicationEvents).where(
    and(
      eq(applicationEvents.id, id),
      inArray(applicationEvents.type, [...NOTE_EVENT_TYPES]),
      inArray(
        applicationEvents.applicationId,
        db.select({ id: applications.id }).from(applications).where(eq(applications.userId, userId)),
      ),
    ),
  );
  refresh();
}

export async function toggleFavoriteAction(formData: FormData): Promise<void> {
  const userId = await requireUserId();
  const id = String(formData.get("id") ?? "");
  if (!z.uuid().safeParse(id).success) return;

  await db
    .update(applications)
    .set({ favorite: sql`not ${applications.favorite}` })
    .where(and(eq(applications.id, id), eq(applications.userId, userId)));
  refresh();
}

export async function deleteApplicationAction(formData: FormData): Promise<void> {
  const userId = await requireUserId();
  const id = String(formData.get("id") ?? "");
  if (z.uuid().safeParse(id).success) {
    await db
      .delete(applications)
      .where(and(eq(applications.id, id), eq(applications.userId, userId)));
  }
  refresh();
  redirect("/tracker");
}

export async function analyzeApplicationAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const userId = await requireUserId();
  const id = String(formData.get("id") ?? "");
  if (!z.uuid().safeParse(id).success) return NOT_FOUND;

  const result = await analyzeApplication(userId, id);
  if ("error" in result) return { error: result.error };

  refresh();
  return { ok: true, cached: result.cached };
}

/* -------------------------------------------------------------------------- */
/*  Reminders. CONTRACT (orchestrator, plan-v1 C1); bodies by the backend (B1). */
/*  Form fields: see parseReminderForm in src/lib/reminders.ts.               */
/* -------------------------------------------------------------------------- */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Serialises changes to one application's reminders until the transaction ends. */
async function lockReminders(tx: Tx, applicationId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"reminders:" + applicationId}))`);
}

async function reminderCounts(tx: Tx, userId: string, applicationId: string) {
  const [row] = await tx
    .select({
      all: count(),
      open: sql<number>`count(*) filter (where ${reminders.doneAt} is null)`.mapWith(Number),
    })
    .from(reminders)
    .where(and(eq(reminders.applicationId, applicationId), eq(reminders.userId, userId)));
  return row;
}

/** Adds a reminder to one of the user's applications (useActionState). */
export async function addReminderAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const userId = await requireUserId();

  const parsed = parseReminderForm(formData, await getUserToday());
  if (!parsed.ok) return { error: parsed.error };
  const { applicationId, day, note } = parsed.data;

  const existing = await ownApplication(userId, applicationId);
  if (!existing) return NOT_FOUND;

  // Count and insert under one per-application lock, so concurrent requests
  // cannot slip past the limits.
  const error = await db.transaction(async (tx) => {
    await lockReminders(tx, existing.id);
    const { open, all } = await reminderCounts(tx, userId, existing.id);
    if (all >= MAX_REMINDERS_PER_APPLICATION) {
      return `An application can have up to ${MAX_REMINDERS_PER_APPLICATION} reminders. Delete some first.`;
    }
    if (open >= MAX_OPEN_REMINDERS_PER_APPLICATION) {
      return `An application can have up to ${MAX_OPEN_REMINDERS_PER_APPLICATION} open reminders. Mark some done first.`;
    }
    await tx.insert(reminders).values({
      userId,
      applicationId: existing.id,
      dueAt: dayToTimestamp(day),
      note,
    });
    return null;
  });
  if (error) return { error };

  refresh();
  return { ok: true };
}

const REMINDER_NOT_FOUND = { error: "Reminder not found." } as const;

/**
 * Marks a reminder done or open again. Fields: id (uuid), done ("1" | "0").
 * Returns { ok: true } on success (also when it already was in that state),
 * { error: "Reminder not found." } for invalid input or an id that is not the
 * user's, and an error when re-opening would exceed the open-reminder limit.
 */
export async function setReminderDoneAction(formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const id = String(formData.get("id") ?? "");
  if (!z.uuid().safeParse(id).success) return REMINDER_NOT_FOUND;
  const done = String(formData.get("done") ?? "");
  if (done !== "1" && done !== "0") return REMINDER_NOT_FOUND;

  const ownApps = db.select({ id: applications.id }).from(applications).where(eq(applications.userId, userId));
  const result = await db.transaction(async (tx): Promise<ActionState> => {
    const target = await tx.query.reminders.findFirst({
      where: and(eq(reminders.id, id), eq(reminders.userId, userId), inArray(reminders.applicationId, ownApps)),
      columns: { id: true, applicationId: true, doneAt: true },
    });
    if (!target?.applicationId) return REMINDER_NOT_FOUND;

    if (done === "0" && target.doneAt) {
      // Re-opening counts against the open limit like a new reminder.
      await lockReminders(tx, target.applicationId);
      const { open } = await reminderCounts(tx, userId, target.applicationId);
      if (open >= MAX_OPEN_REMINDERS_PER_APPLICATION) {
        return {
          error: `An application can have up to ${MAX_OPEN_REMINDERS_PER_APPLICATION} open reminders. Mark some done first.`,
        };
      }
    }

    await tx
      .update(reminders)
      .set({ doneAt: done === "1" ? (target.doneAt ?? new Date()) : null })
      .where(and(eq(reminders.id, target.id), eq(reminders.userId, userId), inArray(reminders.applicationId, ownApps)));
    return { ok: true };
  });
  if (result?.ok) refresh();
  return result;
}

/** Deletes one of the user's reminders. Field: id (uuid). { ok: true } when deleted, "Reminder not found." otherwise. */
export async function deleteReminderAction(formData: FormData): Promise<ActionState> {
  const userId = await requireUserId();
  const id = String(formData.get("id") ?? "");
  if (!z.uuid().safeParse(id).success) return REMINDER_NOT_FOUND;

  const deleted = await db
    .delete(reminders)
    .where(
      and(
        eq(reminders.id, id),
        eq(reminders.userId, userId),
        inArray(
          reminders.applicationId,
          db.select({ id: applications.id }).from(applications).where(eq(applications.userId, userId)),
        ),
      ),
    )
    .returning({ id: reminders.id });
  if (deleted.length === 0) return REMINDER_NOT_FOUND;

  refresh();
  return { ok: true };
}
