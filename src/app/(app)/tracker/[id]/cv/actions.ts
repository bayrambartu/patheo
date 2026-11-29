"use server";

/**
 * Server actions of the CV page. Arguments come from the client, so every one
 * is validated here (UUIDs, locale, text length) and ownership-checked: a CV is
 * reached through its application, which must be the signed-in user's.
 * A forged or anonymous call changes nothing.
 *
 * CONTRACT (orchestrator, step C0). Bodies are implemented by the backend (T1).
 * Every action calls revalidatePath for the CV page and the application page.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { aiUsage, applications, cvVersions, jobAnalyses } from "@/db/schema";
import { monthlyLimit, usageThisMonth } from "@/lib/analyzer";
import {
  MAX_CV_TEXT_CHARS,
  applyRewrite,
  buildDraftItems,
  editItemText,
  moveItem,
  setIncluded,
  type CvItem,
} from "@/lib/cv";
import { getCvHeader, getCvRewriter, hashCvInputs, listCvSourceItems } from "@/lib/cv-server";
import { LOCALES, type Locale } from "@/lib/profile-items";
import { requireUserId } from "@/lib/session";

export type CvActionResult = { ok: true } | { error: string };

const NOT_FOUND = "CV not found.";
const APPROVED = "This CV is approved. Delete it to make a new one.";
const uuid = z.uuid();
const localeSchema = z.enum(LOCALES);

function refresh(): CvActionResult {
  revalidatePath("/tracker/[id]/cv", "page");
  revalidatePath("/tracker/[id]", "page");
  return { ok: true };
}

/** This user's CVs only: the CV must belong to one of the user's applications. */
const owned = (userId: string, cvId: string) =>
  and(
    eq(cvVersions.id, cvId),
    inArray(
      cvVersions.applicationId,
      db.select({ id: applications.id }).from(applications).where(eq(applications.userId, userId)),
    ),
  );

/**
 * Creates the draft for (application, locale). Fails if one already exists for
 * that locale ("A CV in this language already exists."), or the profile is empty.
 */
export async function createCvDraftAction(
  applicationId: string,
  locale: Locale,
): Promise<CvActionResult> {
  const userId = await requireUserId();
  const appId = uuid.safeParse(applicationId);
  const loc = localeSchema.safeParse(locale);
  if (!appId.success) return { error: "Application not found." };
  if (!loc.success) return { error: "Unknown language." };

  // Scoped by user id: only your own applications.
  const app = await db.query.applications.findFirst({
    where: and(eq(applications.id, appId.data), eq(applications.userId, userId)),
    columns: { id: true, postingText: true },
  });
  if (!app) return { error: "Application not found." };

  const existing = await db.query.cvVersions.findFirst({
    where: and(eq(cvVersions.applicationId, app.id), eq(cvVersions.locale, loc.data)),
    columns: { id: true },
  });
  if (existing) return { error: "A CV in this language already exists." };

  const sources = await listCvSourceItems(userId);
  if (sources.length === 0) {
    return { error: "Add some entries to your profile first, so there is something to build the CV from." };
  }
  const header = await getCvHeader(userId);
  const analysis = await db.query.jobAnalyses.findFirst({
    where: eq(jobAnalyses.applicationId, app.id),
    columns: { requirements: true },
  });

  const posting = app.postingText ?? "";
  const items = buildDraftItems(sources, analysis?.requirements ?? null, posting, loc.data);

  // The unique (application, locale) index decides a race: the loser inserts nothing.
  const inserted = await db
    .insert(cvVersions)
    .values({
      applicationId: app.id,
      locale: loc.data,
      items,
      header,
      inputsHash: hashCvInputs(posting, sources, header),
    })
    .onConflictDoNothing({ target: [cvVersions.applicationId, cvVersions.locale] })
    .returning({ id: cvVersions.id });
  if (inserted.length === 0) return { error: "A CV in this language already exists." };

  return refresh();
}

/**
 * Runs `change` on a draft's items under a row lock and saves the result.
 * Not found (or not the user's) and approved CVs are refused here, once, for
 * every editing action.
 */
async function editDraft(
  userId: string,
  cvId: unknown,
  change: (items: CvItem[]) => CvItem[] | { error: string },
): Promise<CvActionResult> {
  const id = uuid.safeParse(cvId);
  if (!id.success) return { error: NOT_FOUND };

  const result = await db.transaction(async (tx): Promise<CvActionResult> => {
    const [row] = await tx.select().from(cvVersions).where(owned(userId, id.data)).for("update");
    if (!row) return { error: NOT_FOUND };
    if (row.status === "approved") return { error: APPROVED };

    const next = change(row.items);
    if (!Array.isArray(next)) return next;

    await tx
      .update(cvVersions)
      .set({ items: next, updatedAt: new Date() })
      .where(and(owned(userId, id.data), eq(cvVersions.status, "draft")));
    return { ok: true };
  });
  return "ok" in result ? refresh() : result;
}

const hasItem = (items: CvItem[], profileItemId: string) =>
  items.some((i) => i.profileItemId === profileItemId);
const NO_ENTRY = { error: "That entry isn't in this CV." };

/* Every action below refuses an approved CV: "This CV is approved. Delete it to make a new one." */

export async function toggleCvItemAction(
  cvId: string,
  profileItemId: string,
  included: boolean,
): Promise<CvActionResult> {
  const userId = await requireUserId();
  const itemId = uuid.safeParse(profileItemId);
  if (!itemId.success || typeof included !== "boolean") {
    return { error: "Invalid request." };
  }
  return editDraft(userId, cvId, (items) =>
    hasItem(items, itemId.data) ? setIncluded(items, itemId.data, included) : NO_ENTRY,
  );
}

export async function moveCvItemAction(
  cvId: string,
  profileItemId: string,
  direction: "up" | "down",
): Promise<CvActionResult> {
  const userId = await requireUserId();
  const itemId = uuid.safeParse(profileItemId);
  if (!itemId.success || (direction !== "up" && direction !== "down")) {
    return { error: "Invalid request." };
  }
  return editDraft(userId, cvId, (items) =>
    hasItem(items, itemId.data) ? moveItem(items, itemId.data, direction) : NO_ENTRY,
  );
}

/** `text: null` resets the entry to the profile's wording. */
export async function editCvItemAction(
  cvId: string,
  profileItemId: string,
  text: string | null,
): Promise<CvActionResult> {
  const userId = await requireUserId();
  const itemId = uuid.safeParse(profileItemId);
  if (!itemId.success || (text !== null && typeof text !== "string")) {
    return { error: "Invalid request." };
  }
  if (text !== null && text.length > MAX_CV_TEXT_CHARS) {
    return { error: `That text is too long (max ${MAX_CV_TEXT_CHARS} characters).` };
  }
  return editDraft(userId, cvId, (items) =>
    hasItem(items, itemId.data) ? editItemText(items, itemId.data, text) : NO_ENTRY,
  );
}

/**
 * "Reword for this job": one model call for the included entries, checked by
 * applyRewrite. Needs a rewriter (else "Rewording isn't switched on yet.") and
 * counts one `ai_usage` row of kind "cv_rewrite" against the monthly limit.
 */
export async function rewordCvAction(cvId: string): Promise<CvActionResult> {
  const userId = await requireUserId();
  const id = uuid.safeParse(cvId);
  if (!id.success) return { error: NOT_FOUND };

  const [row] = await db
    .select({
      cv: cvVersions,
      postingText: applications.postingText,
    })
    .from(cvVersions)
    .innerJoin(applications, eq(cvVersions.applicationId, applications.id))
    .where(and(eq(cvVersions.id, id.data), eq(applications.userId, userId)))
    .limit(1);
  if (!row) return { error: NOT_FOUND };
  const cv = row.cv;
  if (cv.status === "approved") return { error: APPROVED };

  const rewriter = getCvRewriter();
  if (!rewriter) return { error: "Rewording isn't switched on yet." };

  // Entries to reword: included, not hand-edited, with something to say. The
  // model gets the profile's own wording (sourceText), so repeated rewording
  // never builds on an earlier rewrite.
  const toReword = cv.items.filter((i) => i.included && i.origin !== "user" && i.sourceText.trim());
  if (toReword.length === 0) return { error: "There is nothing to reword." };

  const analysis = await db.query.jobAnalyses.findFirst({
    where: eq(jobAnalyses.applicationId, cv.applicationId),
    columns: { requirements: true },
  });
  const requirements = [...(analysis?.requirements ?? [])]
    .sort((a, b) => Number(b.importance === "must") - Number(a.importance === "must"))
    .map((r) => r.text);

  // Reserve the usage row BEFORE the paid call, under a per-user advisory lock,
  // so two concurrent rewords cannot both pass the limit, and a call that
  // succeeds is counted even if the CV is deleted or approved meanwhile.
  const reserved = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    if ((await usageThisMonth(userId)) >= monthlyLimit()) return null;
    const [usage] = await tx
      .insert(aiUsage)
      .values({ userId, kind: "cv_rewrite", applicationId: cv.applicationId })
      .returning({ id: aiUsage.id });
    return usage.id;
  });
  if (!reserved) {
    return { error: `You've used this month's ${monthlyLimit()} AI requests. The limit resets on the 1st.` };
  }

  let result;
  try {
    result = await rewriter.rewrite({
      postingText: row.postingText ?? "",
      locale: cv.locale,
      requirements,
      items: toReword.map((i) => ({
        profileItemId: i.profileItemId,
        type: i.type,
        title: i.title,
        text: i.sourceText,
        skills: i.skills,
      })),
    });
  } catch (error) {
    console.error("cv rewrite failed", error);
    // A failed call costs nothing: release the reservation.
    await db.delete(aiUsage).where(eq(aiUsage.id, reserved)).catch(() => {});
    return { error: "Rewording failed. Please try again in a moment." };
  }

  const sources = await listCvSourceItems(userId);

  const outcome = await db.transaction(async (tx): Promise<CvActionResult> => {
    // Re-read under a lock: the user may have edited or approved meanwhile.
    // applyRewrite never touches a hand-edited entry, so those edits survive.
    const [fresh] = await tx.select().from(cvVersions).where(owned(userId, id.data)).for("update");
    if (!fresh) return { error: NOT_FOUND };
    if (fresh.status === "approved") return { error: APPROVED };

    const items = applyRewrite(fresh.items, result, sources, fresh.locale);
    await tx
      .update(cvVersions)
      .set({ items, updatedAt: new Date() })
      .where(and(owned(userId, id.data), eq(cvVersions.status, "draft")));
    return { ok: true };
  });
  return "ok" in outcome ? refresh() : outcome;
}

/** Freezes the draft: status "approved", approvedAt now. At least one included entry. */
export async function approveCvAction(cvId: string): Promise<CvActionResult> {
  const userId = await requireUserId();
  const id = uuid.safeParse(cvId);
  if (!id.success) return { error: NOT_FOUND };

  const outcome = await db.transaction(async (tx): Promise<CvActionResult> => {
    const [row] = await tx.select().from(cvVersions).where(owned(userId, id.data)).for("update");
    if (!row) return { error: NOT_FOUND };
    if (row.status === "approved") return { error: APPROVED };
    if (!row.items.some((i) => i.included)) {
      return { error: "Include at least one entry before approving." };
    }
    const now = new Date();
    await tx
      .update(cvVersions)
      .set({ status: "approved", approvedAt: now, updatedAt: now })
      .where(and(owned(userId, id.data), eq(cvVersions.status, "draft")));
    return { ok: true };
  });
  return "ok" in outcome ? refresh() : outcome;
}

/** Deletes a draft or an approved CV. */
export async function deleteCvAction(cvId: string): Promise<CvActionResult> {
  const userId = await requireUserId();
  const id = uuid.safeParse(cvId);
  if (!id.success) return { error: NOT_FOUND };

  const deleted = await db
    .delete(cvVersions)
    .where(owned(userId, id.data))
    .returning({ id: cvVersions.id });
  if (deleted.length === 0) return { error: NOT_FOUND };
  return refresh();
}
