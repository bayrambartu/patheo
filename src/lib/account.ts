/**
 * Account management rules: password change, account deletion, data export.
 * Pure module (no server-only imports); the settings form and the server
 * actions share these.
 *
 * CONTRACT (orchestrator, plan-v1 C1). Bodies marked TODO are implemented by
 * the backend (task A1). The register form's password rule moves here so sign-up
 * and password change can never disagree.
 */

import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_BYTES = 72; // bcrypt's limit

/** Form state returned by the settings actions (useActionState). */
export type AccountActionState = {
  ok?: boolean;
  error?: string;
  /** Extra detail on success (e.g. the GitHub refresh: "Repositories fetched. 2 files could not be read."). */
  message?: string;
} | undefined;

/**
 * Settings form fields (exact names):
 *   change password: currentPassword (omitted/ignored when the account has none),
 *                    newPassword, confirmPassword
 *   delete account:  confirmEmail (must equal the account email, case-insensitive,
 *                    trimmed), password (required when the account has one)
 */
export type PasswordChange = { currentPassword: string; newPassword: string };

/** Password rule shared by sign-up and password change (same messages). */
export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
  // bcrypt only uses the first 72 bytes, so reject anything longer instead of
  // silently ignoring the tail. Bytes, not characters: "ş" is 2 bytes.
  .refine(
    (v) => new TextEncoder().encode(v).length <= MAX_PASSWORD_BYTES,
    `Password is too long (max ${MAX_PASSWORD_BYTES} bytes).`,
  );

function field(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

/** Validates the change-password form. hasPassword=false means "set a password" (GitHub-only account). */
export function parsePasswordChange(
  fd: FormData,
  hasPassword: boolean,
): { ok: true; data: PasswordChange } | { ok: false; error: string } {
  const currentPassword = hasPassword ? field(fd, "currentPassword") : "";
  const newPassword = field(fd, "newPassword");
  const confirmPassword = field(fd, "confirmPassword");

  if (hasPassword && !currentPassword) {
    return { ok: false, error: "Enter your current password." };
  }
  const rule = passwordSchema.safeParse(newPassword);
  if (!rule.success) {
    return { ok: false, error: rule.error.issues[0]?.message ?? "Invalid password." };
  }
  if (newPassword !== confirmPassword) {
    return { ok: false, error: "The new passwords do not match." };
  }
  if (hasPassword && newPassword === currentPassword) {
    return { ok: false, error: "The new password must be different from the current one." };
  }
  return { ok: true, data: { currentPassword, newPassword } };
}

/** Typed by a GitHub-only account that has no email, in place of the email. */
export const DELETE_CONFIRM_WORD = "DELETE";

/**
 * Does the typed confirmation match the account? With an email: that email
 * (trimmed, case-insensitive). Without one (a GitHub account that shares no
 * email): the account name (same comparison) or the word DELETE (exact).
 */
export function isDeleteConfirmed(
  typed: string,
  account: { email: string | null; name: string | null },
): boolean {
  const value = typed.trim();
  if (!value) return false;
  if (account.email) return value.toLowerCase() === account.email.trim().toLowerCase();
  if (value === DELETE_CONFIRM_WORD) return true;
  return Boolean(account.name?.trim()) && value.toLowerCase() === account.name!.trim().toLowerCase();
}

/** Where the user lands after a password change or account deletion. */
export const SIGNED_OUT_REASONS = {
  "password-changed": "Your password was changed. Sign in again with the new one.",
  "account-deleted": "Your account and all its data were deleted.",
  "session-ended": "You were signed out because your account changed on another device.",
} as const;
export type SignedOutReason = keyof typeof SIGNED_OUT_REASONS;

/** Version of the export format; bump when its shape changes. */
export const EXPORT_FORMAT_VERSION = 1;

/**
 * The JSON a user downloads from GET /api/export ("Download my data").
 * Only the signed-in user's rows. NEVER password hashes, session versions,
 * OAuth tokens, or anything of another user.
 */
export type AccountExport = {
  format: "patheo-export";
  version: typeof EXPORT_FORMAT_VERSION;
  exportedAt: string; // ISO, UTC
  account: { name: string | null; email: string | null; createdAt: string; githubLinked: boolean };
  profile: Record<string, unknown> | null;
  profileItems: Record<string, unknown>[];
  applications: (Record<string, unknown> & {
    events: Record<string, unknown>[];
    analysis: Record<string, unknown> | null;
    cvs: Record<string, unknown>[];
    reminders: Record<string, unknown>[];
  })[];
  githubSnapshot: Record<string, unknown> | null;
  aiUsage: { kind: string; createdAt: string }[];
};
