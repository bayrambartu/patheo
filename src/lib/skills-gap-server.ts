import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, jobAnalyses } from "@/db/schema";
import { getAnalyzer } from "./analyzer";
import { makeInputsHasher } from "./inputs-hash";
import { analysisIsCurrent } from "./keyword-analyzer";
import { listProfileItems } from "./profile";
import { computeSkillsGap, type GapInput, type SkillGap } from "./skills-gap";

/**
 * Skills Gap data, from the user's own saved analyses only (the join and the
 * filter are on applications.user_id).
 */

export type SkillsGapData = {
  gaps: SkillGap[];
  /** How many of the user's applications have an analysis (the empty state uses it). */
  analysedCount: number;
  /** Analyses whose posting or profile changed since, or whose analyser changed (their gaps may be out of date). */
  staleCount: number;
};

export async function getSkillsGapData(userId: string): Promise<SkillsGapData> {
  const [rows, items] = await Promise.all([
    db
      .select({
        id: applications.id,
        company: applications.company,
        role: applications.role,
        postingText: applications.postingText,
        requirements: jobAnalyses.requirements,
        inputsHash: jobAnalyses.inputsHash,
        model: jobAnalyses.model,
      })
      .from(applications)
      .innerJoin(jobAnalyses, eq(jobAnalyses.applicationId, applications.id))
      .where(eq(applications.userId, userId)),
    listProfileItems(userId),
  ]);

  const inputs: GapInput[] = rows.map((r) => ({
    applicationId: r.id,
    company: r.company,
    role: r.role,
    requirements: r.requirements,
  }));
  // The profile is sorted and serialised once, then hashed with each posting.
  const hashWith = makeInputsHasher(items);
  // Stale = the posting or profile changed, or a different analyser is active now.
  const model = getAnalyzer()?.model;
  const staleCount = rows.filter((r) => !analysisIsCurrent(r, hashWith(r.postingText ?? ""), model)).length;

  return { gaps: computeSkillsGap(inputs), analysedCount: rows.length, staleCount };
}
