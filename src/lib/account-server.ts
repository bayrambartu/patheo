import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  accounts,
  aiUsage,
  applicationEvents,
  applications,
  cvVersions,
  githubSnapshots,
  jobAnalyses,
  profileItems,
  profiles,
  reminders,
  users,
} from "@/db/schema";
import { EXPORT_FORMAT_VERSION, type AccountExport } from "./account";

/**
 * Account data access. CONTRACT (orchestrator, plan-v1 C1); bodies by the
 * backend (A1). Everything is scoped by the signed-in user's id.
 */

export type AccountSummary = {
  name: string | null;
  email: string | null;
  /** False for GitHub-only accounts: the settings page then offers "Set a password". */
  hasPassword: boolean;
  githubLinked: boolean;
  createdAt: Date;
};

async function hasGithubAccount(userId: string): Promise<boolean> {
  const rows = await db
    .select({ provider: accounts.provider })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.provider, "github")))
    .limit(1);
  return rows.length > 0;
}

/** For the settings page, or null if the user row is gone. */
export async function getAccountSummary(userId: string): Promise<AccountSummary | null> {
  const [user] = await db
    .select({
      name: users.name,
      email: users.email,
      passwordHash: users.passwordHash,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return null;
  return {
    name: user.name,
    email: user.email,
    hasPassword: user.passwordHash !== null,
    githubLinked: await hasGithubAccount(userId),
    createdAt: user.createdAt,
  };
}

const iso = (d: Date) => d.toISOString();
const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * Everything the user owns, as the export JSON (see AccountExport for what is
 * excluded). Every select names its columns: nothing is ever `select *`, so a
 * column added to a table later is not exported by accident, and password_hash,
 * session_version and the OAuth tokens of `account` are never read here.
 */
export async function buildAccountExport(userId: string): Promise<AccountExport> {
  const [user] = await db
    .select({ name: users.name, email: users.email, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new Error("Account not found");

  const [profile] = await db
    .select({
      targetRole: profiles.targetRole,
      seniority: profiles.seniority,
      yearsOfExperience: profiles.yearsOfExperience,
      defaultCvLocale: profiles.defaultCvLocale,
      preferences: profiles.preferences,
      onboardingCompletedAt: profiles.onboardingCompletedAt,
      phone: profiles.phone,
      location: profiles.location,
      linkedinUrl: profiles.linkedinUrl,
      websiteUrl: profiles.websiteUrl,
      githubUrl: profiles.githubUrl,
      createdAt: profiles.createdAt,
      updatedAt: profiles.updatedAt,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  const items = await db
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
      createdAt: profileItems.createdAt,
      updatedAt: profileItems.updatedAt,
    })
    .from(profileItems)
    .where(eq(profileItems.userId, userId))
    .orderBy(asc(profileItems.createdAt), asc(profileItems.id));

  const apps = await db
    .select({
      id: applications.id,
      company: applications.company,
      role: applications.role,
      jobUrl: applications.jobUrl,
      postingText: applications.postingText,
      status: applications.status,
      fitScore: applications.fitScore,
      favorite: applications.favorite,
      appliedAt: applications.appliedAt,
      source: applications.source,
      createdAt: applications.createdAt,
      updatedAt: applications.updatedAt,
    })
    .from(applications)
    .where(eq(applications.userId, userId))
    .orderBy(asc(applications.createdAt), asc(applications.id));

  // Child rows are fetched by the ids of the user's own applications only.
  const appIds = apps.map((a) => a.id);
  const [events, analyses, cvs] = appIds.length
    ? await Promise.all([
        db
          .select({
            applicationId: applicationEvents.applicationId,
            type: applicationEvents.type,
            fromStatus: applicationEvents.fromStatus,
            toStatus: applicationEvents.toStatus,
            note: applicationEvents.note,
            occurredAt: applicationEvents.occurredAt,
            createdAt: applicationEvents.createdAt,
          })
          .from(applicationEvents)
          .where(inArray(applicationEvents.applicationId, appIds))
          .orderBy(asc(applicationEvents.occurredAt), asc(applicationEvents.id)),
        db
          .select({
            applicationId: jobAnalyses.applicationId,
            requirements: jobAnalyses.requirements,
            score: jobAnalyses.score,
            model: jobAnalyses.model,
            createdAt: jobAnalyses.createdAt,
          })
          .from(jobAnalyses)
          .where(inArray(jobAnalyses.applicationId, appIds)),
        db
          .select({
            applicationId: cvVersions.applicationId,
            locale: cvVersions.locale,
            items: cvVersions.items,
            header: cvVersions.header,
            status: cvVersions.status,
            approvedAt: cvVersions.approvedAt,
            createdAt: cvVersions.createdAt,
            updatedAt: cvVersions.updatedAt,
          })
          .from(cvVersions)
          .where(inArray(cvVersions.applicationId, appIds))
          .orderBy(asc(cvVersions.createdAt), asc(cvVersions.id)),
      ])
    : [[], [], []];

  const reminderRows = await db
    .select({
      applicationId: reminders.applicationId,
      dueAt: reminders.dueAt,
      note: reminders.note,
      doneAt: reminders.doneAt,
      createdAt: reminders.createdAt,
    })
    .from(reminders)
    .where(eq(reminders.userId, userId))
    .orderBy(asc(reminders.dueAt), asc(reminders.id));

  const [snapshot] = await db
    .select({
      username: githubSnapshots.username,
      languages: githubSnapshots.languages,
      technologies: githubSnapshots.technologies,
      repoCount: githubSnapshots.repoCount,
      repos: githubSnapshots.repos,
      fetchedAt: githubSnapshots.fetchedAt,
    })
    .from(githubSnapshots)
    .where(eq(githubSnapshots.userId, userId))
    .limit(1);

  const usage = await db
    .select({ kind: aiUsage.kind, createdAt: aiUsage.createdAt })
    .from(aiUsage)
    .where(eq(aiUsage.userId, userId))
    .orderBy(asc(aiUsage.createdAt), asc(aiUsage.id));

  // Group children under their application; the applicationId is then implied.
  const group = <T extends { applicationId: string | null }>(rows: T[], id: string) =>
    rows.filter((r) => r.applicationId === id).map((r) => {
      const rest: Record<string, unknown> = { ...r };
      delete rest.applicationId;
      return rest as Omit<T, "applicationId">;
    });

  return {
    format: "patheo-export",
    version: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    account: {
      name: user.name,
      email: user.email,
      createdAt: iso(user.createdAt),
      githubLinked: await hasGithubAccount(userId),
    },
    profile: profile
      ? {
          ...profile,
          onboardingCompletedAt: isoOrNull(profile.onboardingCompletedAt),
          createdAt: iso(profile.createdAt),
          updatedAt: iso(profile.updatedAt),
        }
      : null,
    profileItems: items.map((i) => ({
      ...i,
      createdAt: iso(i.createdAt),
      updatedAt: iso(i.updatedAt),
    })),
    applications: apps.map((a) => ({
      ...a,
      createdAt: iso(a.createdAt),
      updatedAt: iso(a.updatedAt),
      events: group(events, a.id).map((e) => ({
        ...e,
        occurredAt: iso(e.occurredAt),
        createdAt: iso(e.createdAt),
      })),
      analysis:
        group(analyses, a.id).map((x) => ({ ...x, createdAt: iso(x.createdAt) }))[0] ?? null,
      cvs: group(cvs, a.id).map((c) => ({
        ...c,
        approvedAt: isoOrNull(c.approvedAt),
        createdAt: iso(c.createdAt),
        updatedAt: iso(c.updatedAt),
      })),
      reminders: group(reminderRows, a.id).map((r) => ({
        ...r,
        dueAt: iso(r.dueAt),
        doneAt: isoOrNull(r.doneAt),
        createdAt: iso(r.createdAt),
      })),
    })),
    githubSnapshot: snapshot ? { ...snapshot, fetchedAt: iso(snapshot.fetchedAt) } : null,
    aiUsage: usage.map((u) => ({ kind: u.kind, createdAt: iso(u.createdAt) })),
  };
}
