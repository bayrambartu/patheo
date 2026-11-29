import "server-only";
import { z } from "zod";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { applications, cvVersions, jobAnalyses, profileItems, users } from "@/db/schema";
import { buildCvHeader, type CvDocument, type CvHeader, type CvRewriter, type CvSourceItem, type CvStatus } from "./cv";
import { hashCvInputs } from "./cv-hash";
import { unsupportedPdfChars } from "./cv-pdf";
import { fixtureRewriter } from "./fixture-rewriter";
import { getProfile } from "./profile";
import { LOCALES, type Locale } from "./profile-items";

/**
 * CV data access. Every function is scoped by the signed-in user's id: a CV is
 * reached through its application, and the application must be the user's.
 */

export { hashCvInputs };

/** The rewriter to use, or null without a key. ANALYZER_FIXTURE=1 swaps in the fixture. */
export function getCvRewriter(): CvRewriter | null {
  if (process.env.ANALYZER_FIXTURE === "1") return fixtureRewriter;
  return null;
}

export const rewordAvailable = () => getCvRewriter() !== null;

/** Profile entries with their cached translations, in the profile's own order. */
export async function listCvSourceItems(userId: string): Promise<CvSourceItem[]> {
  return db
    .select({
      id: profileItems.id,
      type: profileItems.type,
      title: profileItems.title,
      organization: profileItems.organization,
      startDate: profileItems.startDate,
      endDate: profileItems.endDate,
      isCurrent: profileItems.isCurrent,
      description: profileItems.description,
      locale: profileItems.locale,
      skills: profileItems.skills,
      level: profileItems.level,
      source: profileItems.source,
      evidenceUrl: profileItems.evidenceUrl,
      translations: profileItems.translations,
    })
    .from(profileItems)
    .where(eq(profileItems.userId, userId))
    .orderBy(
      desc(profileItems.isCurrent),
      sql`${profileItems.startDate} desc nulls last`,
      asc(profileItems.title),
    );
}

/** The contact block as it is right now: account name and email plus the profile's contact columns. */
export async function getCvHeader(userId: string): Promise<CvHeader> {
  const [user, profile] = await Promise.all([
    db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { name: true, email: true },
    }),
    getProfile(userId),
  ]);
  return buildCvHeader(user, profile);
}

export type CvPageData = {
  application: { id: string; company: string; role: string };
  /** The locale being shown (from ?locale=, else the profile's default CV locale). */
  locale: Locale;
  /** The CV for that locale, or null when none was created yet. */
  cv: CvDocument | null;
  /** Which locales already have a CV, for the EN/TR switch. */
  versions: { locale: Locale; status: CvStatus }[];
  /** The profile, posting or contact details changed since `cv` was made. */
  stale: boolean;
  /** The application has a fit analysis (drives the selection). */
  hasAnalysis: boolean;
  /** A rewriter is configured ("Reword for this job" is enabled). */
  rewordAvailable: boolean;
  /** The user has no profile entries at all (nothing to build from). */
  profileEmpty: boolean;
  /**
   * Distinct visible characters in the shown CV's text that the PDF font cannot
   * print (they come out as "?"), in first-seen order. Invisible characters the
   * PDF drops on purpose (zero-width, soft hyphen) are not listed. [] without a CV.
   * CONTRACT (orchestrator): computed with cv-pdf.ts by the backend (T6).
   */
  unsupportedChars: string[];
};

type CvRow = typeof cvVersions.$inferSelect;

export function toCvDocument(row: CvRow): CvDocument {
  return {
    id: row.id,
    applicationId: row.applicationId,
    locale: row.locale,
    status: row.status,
    header: row.header,
    items: row.items,
    approvedAt: row.approvedAt,
    updatedAt: row.updatedAt,
  };
}

/** Everything the CV page needs, or null if the application isn't this user's. */
export async function getCvPageData(
  userId: string,
  applicationId: string,
  requestedLocale: string | undefined,
): Promise<CvPageData | null> {
  if (!z.uuid().safeParse(applicationId).success) return null;
  const app = await db.query.applications.findFirst({
    where: and(eq(applications.id, applicationId), eq(applications.userId, userId)),
    columns: { id: true, company: true, role: true, postingText: true },
  });
  if (!app) return null;

  const [profile, items, header, analysis, rows] = await Promise.all([
    getProfile(userId),
    listCvSourceItems(userId),
    getCvHeader(userId),
    db.query.jobAnalyses.findFirst({
      where: eq(jobAnalyses.applicationId, app.id),
      columns: { id: true },
    }),
    db.select().from(cvVersions).where(eq(cvVersions.applicationId, app.id)),
  ]);

  const locale: Locale = (LOCALES as readonly string[]).includes(requestedLocale ?? "")
    ? (requestedLocale as Locale)
    : (profile?.defaultCvLocale ?? "en");

  const row = rows.find((r) => r.locale === locale);
  const stale =
    !!row && row.inputsHash !== hashCvInputs(app.postingText ?? "", items, header);

  const cv = row ? toCvDocument(row) : null;
  // A font problem must not take the whole page down: no warning is better than a 500.
  const unsupportedChars = cv
    ? await unsupportedPdfChars(cv).catch((error) => {
        console.error("could not check the CV for characters the PDF cannot print", error);
        return [] as string[];
      })
    : [];
  return {
    application: { id: app.id, company: app.company, role: app.role },
    locale,
    cv,
    versions: rows.map((r) => ({ locale: r.locale, status: r.status })),
    stale,
    hasAnalysis: !!analysis,
    rewordAvailable: rewordAvailable(),
    profileEmpty: items.length === 0,
    unsupportedChars,
  };
}

/** For the PDF route (T3): the user's APPROVED CV, or null (not theirs, not found, or still a draft). */
export async function getApprovedCv(userId: string, cvId: string): Promise<CvDocument | null> {
  if (!z.uuid().safeParse(cvId).success) return null;
  const [row] = await db
    .select({ cv: cvVersions })
    .from(cvVersions)
    .innerJoin(applications, eq(cvVersions.applicationId, applications.id))
    .where(
      and(
        eq(cvVersions.id, cvId),
        eq(applications.userId, userId),
        eq(cvVersions.status, "approved"),
      ),
    )
    .limit(1);
  return row ? toCvDocument(row.cv) : null;
}
