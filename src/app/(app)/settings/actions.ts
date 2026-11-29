"use server";

/**
 * Settings server actions. Both are useActionState actions:
 * (prev, formData) => state. Field names are documented in src/lib/account.ts.
 * Each starts with requireUserId() and only ever touches that user's row.
 */

import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { BCRYPT_ROUNDS, signOut } from "@/auth";
import { db } from "@/db";
import { users } from "@/db/schema";
import { isDeleteConfirmed, parsePasswordChange, type AccountActionState } from "@/lib/account";
import { requireUserId } from "@/lib/session";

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
