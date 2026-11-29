"use server";

/**
 * Settings server actions. Both are useActionState actions:
 * (prev, formData) => state. Field names are documented in src/lib/account.ts.
 * Each starts with requireUserId() and only ever touches that user's row.
 */

import bcrypt from "bcryptjs";
import { and, desc, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { BCRYPT_ROUNDS, signOut } from "@/auth";
import { db } from "@/db";
import { accounts, githubSnapshots, profileItems, rateLimits, users } from "@/db/schema";
import { isDeleteConfirmed, parsePasswordChange, type AccountActionState } from "@/lib/account";
import {
  GithubError,
  aggregateSnapshot,
  buildProposals,
  collectGithubRepos,
  refreshDecision,
} from "@/lib/github";
import { getGithubClient } from "@/lib/github-server";
import { MAX_ITEMS_PER_USER } from "@/lib/profile-items";
import { recordReauthAttempt } from "@/lib/rate-limit-server";
import { requireUserId } from "@/lib/session";

const tooManyAttempts = (minutes: number) =>
  `Too many password attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;

async function loadUser(userId: string) {
  const [user] = await db
    .select({
      email: users.email,
      name: users.name,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return user;
}

/**
 * Changes (or, for a GitHub-only account, sets) the password, bumps
 * user.session_version so every session ends, then signs this session out and
 * redirects to /login?reason=password-changed. Errors come back as state.
 */
export async function changePasswordAction(
  _prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const userId = await requireUserId();
  const user = await loadUser(userId);
  if (!user) return { error: "Account not found." };

  const hasPassword = user.passwordHash !== null;
  const parsed = parsePasswordChange(formData, hasPassword);
  if (!parsed.ok) return { error: parsed.error };

  if (user.passwordHash) {
    const attempt = await recordReauthAttempt(userId);
    if (attempt.limited) return { error: tooManyAttempts(attempt.retryAfterMin) };
    const ok = await bcrypt.compare(parsed.data.currentPassword, user.passwordHash);
    if (!ok) return { error: "Current password is incorrect." };
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, BCRYPT_ROUNDS);
  // One statement: the new hash and the version bump land together.
  await db
    .update(users)
    .set({ passwordHash, sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId));

  // signOut throws the redirect; it must propagate.
  await signOut({ redirectTo: "/login?reason=password-changed" });
}

/**
 * Deletes the user row (everything cascades), signs out and redirects to
 * /login?reason=account-deleted. Requires confirmEmail === the account email
 * and, when the account has a password, the correct password.
 *
 * An account without an email (GitHub shared none) confirms by typing its
 * name or the word DELETE instead (see isDeleteConfirmed).
 */
export async function deleteAccountAction(
  _prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  const userId = await requireUserId();
  const user = await loadUser(userId);
  if (!user) return { error: "Account not found." };

  const typed = formData.get("confirmEmail");
  const confirmed = isDeleteConfirmed(typeof typed === "string" ? typed : "", user);

  // Compare the password even when the confirmation is wrong, so the response
  // time does not depend on which of the two checks failed.
  let passwordOk = true;
  if (user.passwordHash) {
    const attempt = await recordReauthAttempt(userId);
    if (attempt.limited) return { error: tooManyAttempts(attempt.retryAfterMin) };
    const given = formData.get("password");
    passwordOk = await bcrypt.compare(typeof given === "string" ? given : "", user.passwordHash);
  }

  if (!confirmed) {
    return {
      error: user.email
        ? "Type your account email exactly to confirm."
        : "Type your account name or the word DELETE to confirm.",
    };
  }
  if (!passwordOk) return { error: "Password is incorrect." };

  // Cascades: account, profile, profile_item, github_snapshot, application
  // (-> application_event, job_analysis, cv_version, reminder), ai_usage.
  await db.delete(users).where(eq(users.id, userId));

  await signOut({ redirectTo: "/login?reason=account-deleted" });
}

/* -------------------------------------------------------------------------- */
/*  GitHub (plan-v1 G1). Only the GitHub account linked to the signed-in user  */
/*  is read; every query is scoped by the session's user id.                   */
/* -------------------------------------------------------------------------- */

const MAX_SELECTED_KEYS = 200;

/**
 * Re-reads the linked account's public repos into github_snapshot (useActionState).
 *
 * Three steps, and no database connection is held while GitHub is read:
 *  1. A short transaction under pg_advisory_xact_lock(hashtext('github-refresh:'+userId))
 *     (blocking, milliseconds) decides whether a refresh may start (see
 *     refreshDecision: a live lease -> "already running", a fetch younger than the
 *     cooldown -> wait) and, if so, writes the lease: one row in rate_limit with key
 *     "github-refresh:<userId>" and window_start = now. That key shares no prefix with
 *     the sign-in counters, and their daily cleanup (rows older than 24 h) can never
 *     reach a live lease (TTL 2 minutes). A crashed process just lets the lease expire.
 *  2. The crawl runs outside any transaction with an overall 90 s deadline
 *     (collectGithubRepos); a failure, a timeout or too many unreadable files leaves the
 *     old snapshot untouched.
 *  3. A short transaction locks the user's github account row (Disconnect deletes that
 *     row in its own transaction, so the two serialise), writes nothing if it is gone,
 *     else upserts the snapshot and deletes the lease. The lease is also deleted in a
 *     finally on every failure path.
 */
export async function refreshGithubAction(
  _prev: AccountActionState,
  _formData: FormData,
): Promise<AccountActionState> {
  void _prev;
  void _formData;
  const userId = await requireUserId();
  const client = await getGithubClient(userId);
  if (!client) return { error: "Connect GitHub first." };

  const leaseKey = `github-refresh:${userId}`;

  const claim = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${leaseKey}))`);
    const [snapshot] = await tx
      .select({ fetchedAt: githubSnapshots.fetchedAt })
      .from(githubSnapshots)
      .where(eq(githubSnapshots.userId, userId))
      .limit(1);
    const [lease] = await tx
      .select({ startedAt: rateLimits.windowStart })
      .from(rateLimits)
      .where(eq(rateLimits.key, leaseKey))
      .orderBy(desc(rateLimits.windowStart))
      .limit(1);
    const now = new Date();
    const decision = refreshDecision({
      leaseStartedAt: lease?.startedAt ?? null,
      fetchedAt: snapshot?.fetchedAt ?? null,
      now,
    });
    if (!decision.allowed) {
      return {
        error:
          decision.reason === "running"
            ? "A refresh is already running."
            : `You fetched your repositories a moment ago. Try again in ${decision.minutes} minute${decision.minutes === 1 ? "" : "s"}.`,
      };
    }
    await tx.delete(rateLimits).where(eq(rateLimits.key, leaseKey));
    await tx.insert(rateLimits).values({ key: leaseKey, windowStart: now, count: 1 });
    return { leaseStart: now };
  });
  if ("error" in claim) return { error: claim.error };

  const releaseLease = (executor: Pick<typeof db, "delete">) =>
    executor
      .delete(rateLimits)
      .where(and(eq(rateLimits.key, leaseKey), eq(rateLimits.windowStart, claim.leaseStart)));

  let result: NonNullable<AccountActionState>;
  try {
    const collected = await collectGithubRepos(client);
    const { login, repos, skippedFiles } = collected;
    const { languages, technologies } = aggregateSnapshot(repos);
    const fetchedAt = new Date();

    result = await db.transaction(async (tx): Promise<NonNullable<AccountActionState>> => {
      // Still linked? Locking the row makes a concurrent Disconnect wait for this write.
      const linked = await tx
        .select({ provider: accounts.provider })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.provider, "github")))
        .for("update");
      if (linked.length === 0) {
        return { error: "GitHub was disconnected while fetching. Nothing was saved." };
      }
      await tx
        .insert(githubSnapshots)
        .values({ userId, username: login, repos, repoCount: repos.length, languages, technologies, fetchedAt })
        .onConflictDoUpdate({
          target: githubSnapshots.userId,
          set: { username: login, repos, repoCount: repos.length, languages, technologies, fetchedAt },
        });
      await releaseLease(tx);
      return {
        ok: true,
        message:
          skippedFiles > 0
            ? `Repositories fetched. ${skippedFiles} file${skippedFiles === 1 ? "" : "s"} could not be read.`
            : "Repositories fetched.",
      };
    });
  } catch (e) {
    result = {
      error:
        e instanceof GithubError
          ? e.message
          : "Something went wrong while reading GitHub. Try again in a moment.",
    };
  } finally {
    // Idempotent; on success the write transaction already did it. A failure here
    // only means the lease expires on its own.
    await releaseLease(db).catch(() => {});
  }

  if (result.ok) {
    revalidatePath("/settings");
    revalidatePath("/profile/github");
  }
  return result;
}

/**
 * Adds the selected proposals to the profile (source "github"). Field: `key`,
 * repeated, values from GithubProposal.key. Unknown or already-imported keys
 * are skipped; proposals are rebuilt from the stored snapshot on the server,
 * never taken from the client.
 *
 * Skills are imported with level null: GitHub says nothing about proficiency
 * and the product never invents a fact. Every reader tolerates a null level
 * (profile list, CV, analysis), and the edit dialog asks for one if the user
 * wants to set it.
 *
 * Entries are created with locale "en" (the repo name and GitHub's description
 * are used verbatim; Patheo does not guess their language).
 *
 * Field `snapshotAt` (ISO) is the fetchedAt the user reviewed; the import is
 * refused unless it equals the stored one, so a refresh in another tab cannot
 * change what the user ticked.
 */
export async function importGithubAction(
  _prev: AccountActionState,
  formData: FormData,
): Promise<AccountActionState> {
  void _prev;
  const userId = await requireUserId();

  const keys = new Set<string>();
  for (const v of formData.getAll("key")) {
    if (typeof v === "string" && v.length > 0 && v.length <= 200) keys.add(v);
  }
  if (keys.size === 0) return { error: "Select at least one item to add." };
  if (keys.size > MAX_SELECTED_KEYS) return { error: `Select at most ${MAX_SELECTED_KEYS} items at once.` };

  const reviewedRaw = formData.get("snapshotAt");
  const reviewedAt = typeof reviewedRaw === "string" ? Date.parse(reviewedRaw) : NaN;

  const result = await db.transaction(async (tx) => {
    // An unlinked account has nothing to import (a leftover snapshot is not trusted).
    const linked = await tx
      .select({ provider: accounts.provider })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.provider, "github")))
      .limit(1);
    if (linked.length === 0) return { error: "Connect GitHub first." };

    // Locks this user's snapshot row, so two imports at once cannot both add the same entry.
    const [snapshot] = await tx
      .select({ repos: githubSnapshots.repos, fetchedAt: githubSnapshots.fetchedAt })
      .from(githubSnapshots)
      .where(eq(githubSnapshots.userId, userId))
      .for("update")
      .limit(1);
    if (!snapshot) return { error: "Fetch your GitHub repositories first." };
    if (reviewedAt !== snapshot.fetchedAt.getTime()) {
      return { error: "Your repositories were refreshed since you opened this page; review them again." };
    }

    const existing = await tx
      .select({
        type: profileItems.type,
        title: profileItems.title,
        source: profileItems.source,
        evidenceUrl: profileItems.evidenceUrl,
      })
      .from(profileItems)
      .where(eq(profileItems.userId, userId));

    const chosen = buildProposals(snapshot.repos, existing).filter(
      (p) => keys.has(p.key) && !p.alreadyInProfile,
    );
    if (chosen.length === 0) return { ok: true as const };
    if (existing.length + chosen.length > MAX_ITEMS_PER_USER) {
      return {
        error: `You can store up to ${MAX_ITEMS_PER_USER} profile entries (you have ${existing.length}). Select fewer items.`,
      };
    }

    await tx.insert(profileItems).values(
      chosen.map((p) =>
        p.kind === "project"
          ? {
              userId,
              type: "project" as const,
              title: p.title.slice(0, 120),
              organization: null,
              description: p.description,
              skills: p.skills,
              evidenceUrl: p.evidenceUrl,
              startDate: p.startDate,
              endDate: p.endDate,
              isCurrent: p.isCurrent,
              level: null,
              source: "github" as const,
              locale: "en" as const,
            }
          : {
              userId,
              type: "skill" as const,
              title: p.title.slice(0, 120),
              organization: null,
              description: null,
              skills: [],
              evidenceUrl: null,
              startDate: null,
              endDate: null,
              isCurrent: false,
              level: null,
              source: "github" as const,
              locale: "en" as const,
            },
      ),
    );
    return { ok: true as const };
  });

  if ("error" in result) return { error: result.error };
  revalidatePath("/profile");
  revalidatePath("/profile/github");
  return { ok: true };
}

/**
 * Unlinks GitHub (deletes the account row and the snapshot; imported profile
 * entries stay, they are the user's). Refused when the account has no
 * password, since the user could not sign in again.
 */
export async function disconnectGithubAction(
  _prev: AccountActionState,
  _formData: FormData,
): Promise<AccountActionState> {
  void _prev;
  void _formData;
  const userId = await requireUserId();
  const user = await loadUser(userId);
  if (!user) return { error: "Account not found." };
  if (!user.passwordHash) {
    return { error: "Set a password first: without GitHub you could not sign in again." };
  }

  await db.transaction(async (tx) => {
    await tx.delete(accounts).where(and(eq(accounts.userId, userId), eq(accounts.provider, "github")));
    await tx.delete(githubSnapshots).where(eq(githubSnapshots.userId, userId));
  });

  revalidatePath("/settings");
  revalidatePath("/profile");
  revalidatePath("/profile/github");
  return { ok: true };
}
