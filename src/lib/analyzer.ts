import "server-only";
import { and, count, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { aiUsage, applications, jobAnalyses } from "@/db/schema";
import {
  DEFAULT_MONTHLY_LIMIT,
  MIN_POSTING_CHARS,
  computeFitScore,
  normalizeExtracted,
  normalizeMatches,
  type JobAnalyzer,
  type MatchableItem,
} from "./analysis";
import { fixtureAnalyzer } from "./fixture-analyzer";
import { makeInputsHasher } from "./inputs-hash";
import { analysisIsCurrent, keywordAnalyzer, keywordGateError } from "./keyword-analyzer";
import { listProfileItems } from "./profile";

/**
 * The analyser to use, or null when none is available.
 *
 * Without an API key the free keyword analyser does the work, so analysis is
 * always available. ANALYZER_FIXTURE=1 swaps in a deterministic test double
 * (local development and tests only).
 */
export function getAnalyzer(): JobAnalyzer | null {
  if (process.env.ANALYZER_FIXTURE === "1") return fixtureAnalyzer;
  // The Claude analyser slots in here later, ahead of the keyword one, when an API key is set.
  return keywordAnalyzer;
}

export const analysisAvailable = () => getAnalyzer() !== null;

export function monthlyLimit(): number {
  const n = Number(process.env.AI_MONTHLY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MONTHLY_LIMIT;
}

function startOfMonthUtc(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function usageThisMonth(userId: string): Promise<number> {
  const [{ total }] = await db
    .select({ total: count() })
    .from(aiUsage)
    .where(and(eq(aiUsage.userId, userId), gte(aiUsage.createdAt, startOfMonthUtc())));
  return total;
}

/**
 * Reserves one `ai_usage` row BEFORE a paid model call. The limit check and the
 * insert run in one transaction under a per-user advisory lock
 * (`pg_advisory_xact_lock(hashtext(userId))`), so any two paid calls of the same
 * user (analysis or reword, in any mix) serialise and cannot both pass at
 * limit-1. Every path that spends the shared monthly allowance must use this.
 *
 * Returns the reservation id, or null when this month's limit is reached. The
 * caller must `releaseAiUsage(id)` if the call fails or yields nothing.
 */
export async function reserveAiUsage(
  userId: string,
  kind: "analysis" | "cv_rewrite",
  applicationId: string,
): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
    const [{ total }] = await tx
      .select({ total: count() })
      .from(aiUsage)
      .where(and(eq(aiUsage.userId, userId), gte(aiUsage.createdAt, startOfMonthUtc())));
    if (total >= monthlyLimit()) return null;
    const [usage] = await tx
      .insert(aiUsage)
      .values({ userId, kind, applicationId })
      .returning({ id: aiUsage.id });
    return usage.id;
  });
}

/** Gives a reservation back (a failed or empty call costs nothing). Best effort: never throws. */
export async function releaseAiUsage(id: string): Promise<void> {
  try {
    await db.delete(aiUsage).where(eq(aiUsage.id, id));
  } catch (error) {
    console.error("could not release ai usage", error);
  }
}

/**
 * A fingerprint of everything an analysis depends on: the posting and the
 * profile. Same fingerprint, same answer, so we reuse it instead of paying again.
 */
export function hashInputs(postingText: string, items: MatchableItem[]): string {
  return makeInputsHasher(items)(postingText);
}

export type AnalyzeResult =
  | { ok: true; cached: boolean }
  | { error: string };

export async function analyzeApplication(
  userId: string,
  applicationId: string,
  analyzer: JobAnalyzer | null = getAnalyzer(),
): Promise<AnalyzeResult> {
  // Scoped by user id: only your own applications can be analysed.
  const app = await db.query.applications.findFirst({
    where: and(eq(applications.id, applicationId), eq(applications.userId, userId)),
    columns: { id: true, postingText: true },
  });
  if (!app) return { error: "Application not found." };

  const posting = (app.postingText ?? "").trim();
  if (posting.length < MIN_POSTING_CHARS) {
    return { error: "Add the full job posting first (edit the application and paste the description)." };
  }
  const items = await listProfileItems(userId);
  if (items.length === 0) return { error: "Add some entries to your profile first, so there is something to compare." };

  const inputsHash = hashInputs(posting, items);
  const existing = await db.query.jobAnalyses.findFirst({
    where: eq(jobAnalyses.applicationId, app.id),
    columns: { inputsHash: true, model: true },
  });
  // Nothing changed since the last run, and by the same analyser: no new analysis, no usage.
  if (analysisIsCurrent(existing, inputsHash, analyzer?.model)) return { ok: true, cached: true };

  if (!analyzer) return { error: "Analysis isn't switched on yet." };

  // Reserve the usage row before the paid call (see reserveAiUsage), so a
  // concurrent analysis or reword cannot slip past the limit. A free analyser
  // (`paid: false`, the keyword matcher) reserves nothing and is never limited.
  const reservation = analyzer.paid === false ? null : await reserveAiUsage(userId, "analysis", app.id);
  if (analyzer.paid !== false && !reservation) {
    return { error: `You've used this month's ${monthlyLimit()} analyses. The limit resets on the 1st.` };
  }

  // The reservation is given back only when the paid work produced nothing
  // (analyzer error, no requirements, no score). Once a score exists the call
  // is paid for and counts, even if saving it fails (same as rewording).
  let keep = false;
  try {
    let extracted;
    let raw;
    try {
      extracted = normalizeExtracted(await analyzer.extractRequirements(posting));
      // The keyword analyser's own message covers "found 0" too.
      const tooFew = keywordGateError(analyzer.model, extracted.length);
      if (tooFew) return { error: tooFew };
      if (extracted.length === 0) {
        return { error: "Couldn't find any requirements in that posting. Check that the description was pasted in full." };
      }
      raw = await analyzer.matchRequirements(extracted, items);
    } catch (error) {
      console.error("analysis failed", error);
      return { error: "The analysis failed. Please try again in a moment." };
    }

    // Only entries that really belong to this user can count as evidence.
    const requirements = normalizeMatches(extracted, raw, new Set(items.map((i) => i.id)));
    const score = computeFitScore(requirements);
    if (score === null) return { error: "Couldn't score that posting." };
    keep = true;

    // The usage row already exists (reserved above).
    await db.transaction(async (tx) => {
      await tx
        .insert(jobAnalyses)
        .values({ applicationId: app.id, requirements, score, model: analyzer.model, inputsHash })
        .onConflictDoUpdate({
          target: jobAnalyses.applicationId,
          set: { requirements, score, model: analyzer.model, inputsHash, createdAt: new Date() },
        });
      await tx
        .update(applications)
        .set({ fitScore: score, updatedAt: new Date() })
        .where(and(eq(applications.id, app.id), eq(applications.userId, userId)));
    });
    return { ok: true, cached: false };
  } finally {
    if (!keep && reservation) await releaseAiUsage(reservation);
  }
}
