import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { applicationEvents, applications, jobAnalyses } from "@/db/schema";

/**
 * Everything the tracker list and its metrics need, in two queries. Users are
 * capped at MAX_APPLICATIONS_PER_USER, so filtering, searching and counting
 * happen in memory with the shared helpers in lib/tracker.ts. That keeps the
 * filter tabs, their counts and the metrics consistent by construction.
 */
export async function getTrackerData(userId: string) {
  const [apps, events] = await Promise.all([
    db
      .select({
        id: applications.id,
        company: applications.company,
        role: applications.role,
        jobUrl: applications.jobUrl,
        source: applications.source,
        status: applications.status,
        fitScore: applications.fitScore,
        favorite: applications.favorite,
        appliedAt: applications.appliedAt,
        createdAt: applications.createdAt,
      })
      .from(applications)
      .where(eq(applications.userId, userId))
      .orderBy(
        sql`coalesce(${applications.appliedAt}, ${applications.createdAt}::date) desc`,
        desc(applications.createdAt),
      ),
    db
      .select({
        applicationId: applicationEvents.applicationId,
        toStatus: applicationEvents.toStatus,
      })
      .from(applicationEvents)
      .innerJoin(applications, eq(applicationEvents.applicationId, applications.id))
      .where(
        and(
          eq(applications.userId, userId),
          eq(applicationEvents.type, "status_change"),
        ),
      ),
  ]);
  return { apps, events };
}

export type TrackerApplication = Awaited<ReturnType<typeof getTrackerData>>["apps"][number];

/** One application plus its timeline, or null if it isn't this user's. */
export async function getApplicationDetail(userId: string, id: string) {
  const application = await db.query.applications.findFirst({
    where: and(eq(applications.id, id), eq(applications.userId, userId)),
  });
  if (!application) return null;

  const events = await db
    .select()
    .from(applicationEvents)
    .where(eq(applicationEvents.applicationId, id))
    .orderBy(desc(applicationEvents.occurredAt), desc(applicationEvents.createdAt));

  return { application, events };
}

/** The saved fit analysis for an application, if it has been analysed. */
export async function getAnalysis(applicationId: string) {
  return db.query.jobAnalyses.findFirst({
    where: eq(jobAnalyses.applicationId, applicationId),
  });
}
