import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { githubEnabled } from "@/auth";
import { db } from "@/db";
import { accounts, githubSnapshots, profileItems, users } from "@/db/schema";
import { fixtureGithubClient } from "./fixture-github";
import { buildProposals, type GithubClient, type GithubProposal, type GithubRepoSnapshot } from "./github";
import { createGithubClient } from "./github-client";

/**
 * GitHub data access. Only the GitHub account linked to the signed-in user is
 * read: every query below is scoped by the user id passed in (which comes from
 * the session, never from the client).
 */

const fixtureOn = () => process.env.GITHUB_FIXTURE === "1";

/** The client for this user's linked account (fixture when GITHUB_FIXTURE=1), or null if none is linked. */
export async function getGithubClient(userId: string): Promise<GithubClient | null> {
  const [account] = await db
    .select({ accessToken: accounts.access_token })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.provider, "github")))
    // Normally one row; if there ever are two, always the same one.
    .orderBy(asc(accounts.providerAccountId))
    .limit(1);
  if (!account) return null;
  // The fixture still needs a linked account row, so it cannot be used by an unlinked user.
  if (fixtureOn()) return fixtureGithubClient();
  if (!account.accessToken) return null;
  return createGithubClient(account.accessToken);
}

export type GithubPageData = {
  /** GitHub sign-in is configured on this server (AUTH_GITHUB_ID/SECRET) or the fixture is on. */
  available: boolean;
  linked: boolean;
  login: string | null;
  fetchedAt: Date | null;
  repos: GithubRepoSnapshot[];
  proposals: GithubProposal[];
  /** Disconnecting would leave the account with no way to sign in (no password). */
  disconnectBlocked: boolean;
};

export async function getGithubPageData(userId: string): Promise<GithubPageData> {
  const [account, snapshot, user, items] = await Promise.all([
    db
      .select({ provider: accounts.provider })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.provider, "github")))
      .limit(1),
    db.select().from(githubSnapshots).where(eq(githubSnapshots.userId, userId)).limit(1),
    db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1),
    db
      .select({
        type: profileItems.type,
        title: profileItems.title,
        source: profileItems.source,
        evidenceUrl: profileItems.evidenceUrl,
      })
      .from(profileItems)
      .where(eq(profileItems.userId, userId)),
  ]);

  const linked = account.length > 0;
  const snap = snapshot[0];
  // A snapshot of an unlinked account (after Disconnect it is deleted) is never shown.
  const repos = linked && snap ? snap.repos : [];
  return {
    available: githubEnabled || fixtureOn(),
    linked,
    login: linked && snap ? snap.username : null,
    fetchedAt: linked && snap ? snap.fetchedAt : null,
    repos,
    proposals: buildProposals(repos, items),
    disconnectBlocked: !user[0]?.passwordHash,
  };
}

/** For the profile page's "Import from GitHub" link: one cheap query. */
export async function getGithubLinkState(userId: string): Promise<{ available: boolean; linked: boolean }> {
  const rows = await db
    .select({ provider: accounts.provider })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.provider, "github")))
    .limit(1);
  return { available: githubEnabled || fixtureOn(), linked: rows.length > 0 };
}
