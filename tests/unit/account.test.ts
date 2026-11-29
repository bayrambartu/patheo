import assert from "node:assert/strict";
import {
  isDeleteConfirmed, MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH, parsePasswordChange, passwordSchema,
} from "../../src/lib/account";
import { isDeliberateRevocation, isTokenCurrent, versionForNewToken, withSessionVersionCheck } from "../../src/lib/session-version";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };
const form = (o: Record<string, string>) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.set(k, v); return fd; };
const err = (r: ReturnType<typeof parsePasswordChange>) => (r.ok ? null : r.error);

console.log("== parsePasswordChange (has a password)");
t("accepts a valid change", () => {
  const r = parsePasswordChange(form({ currentPassword: "old-password", newPassword: "new-password-1", confirmPassword: "new-password-1" }), true);
  assert.deepEqual(r, { ok: true, data: { currentPassword: "old-password", newPassword: "new-password-1" } });
});
t("missing current password", () => {
  assert.equal(err(parsePasswordChange(form({ newPassword: "new-password-1", confirmPassword: "new-password-1" }), true)), "Enter your current password.");
});
t("too short", () => {
  const short = "a".repeat(MIN_PASSWORD_LENGTH - 1);
  assert.equal(err(parsePasswordChange(form({ currentPassword: "x", newPassword: short, confirmPassword: short }), true)), "Password must be at least 8 characters.");
});
t("exactly the minimum is fine", () => {
  const ok = "a".repeat(MIN_PASSWORD_LENGTH);
  assert.equal(parsePasswordChange(form({ currentPassword: "x", newPassword: ok, confirmPassword: ok }), true).ok, true);
});
t("too long in bytes: 72 ASCII ok, 73 rejected", () => {
  const ok = "a".repeat(MAX_PASSWORD_BYTES), bad = "a".repeat(MAX_PASSWORD_BYTES + 1);
  assert.equal(parsePasswordChange(form({ currentPassword: "x", newPassword: ok, confirmPassword: ok }), true).ok, true);
  assert.equal(err(parsePasswordChange(form({ currentPassword: "x", newPassword: bad, confirmPassword: bad }), true)), "Password is too long (max 72 bytes).");
});
t("multibyte Turkish characters count as bytes (37 x 'ş' = 74 bytes but 37 chars)", () => {
  const pw = "ş".repeat(37);
  assert.ok(pw.length < MAX_PASSWORD_BYTES && Buffer.byteLength(pw) > MAX_PASSWORD_BYTES);
  assert.equal(err(parsePasswordChange(form({ currentPassword: "x", newPassword: pw, confirmPassword: pw }), true)), "Password is too long (max 72 bytes).");
  const edge = "ş".repeat(36); // exactly 72 bytes
  assert.equal(parsePasswordChange(form({ currentPassword: "x", newPassword: edge, confirmPassword: edge }), true).ok, true);
});
t("confirmation mismatch", () => {
  assert.equal(err(parsePasswordChange(form({ currentPassword: "x", newPassword: "new-password-1", confirmPassword: "new-password-2" }), true)), "The new passwords do not match.");
});
t("new equals current", () => {
  assert.equal(err(parsePasswordChange(form({ currentPassword: "same-password", newPassword: "same-password", confirmPassword: "same-password" }), true)), "The new password must be different from the current one.");
});

console.log("== parsePasswordChange (set a password, GitHub-only)");
t("no current password needed, and any supplied one is ignored", () => {
  const r = parsePasswordChange(form({ currentPassword: "junk", newPassword: "new-password-1", confirmPassword: "new-password-1" }), false);
  assert.deepEqual(r, { ok: true, data: { currentPassword: "", newPassword: "new-password-1" } });
});
t("same rules apply: short, mismatch", () => {
  assert.equal(err(parsePasswordChange(form({ newPassword: "short", confirmPassword: "short" }), false)), "Password must be at least 8 characters.");
  assert.equal(err(parsePasswordChange(form({ newPassword: "new-password-1", confirmPassword: "nope-nope-nope" }), false)), "The new passwords do not match.");
});
t("missing fields do not throw", () => {
  assert.equal(err(parsePasswordChange(new FormData(), false)), "Password must be at least 8 characters.");
  assert.equal(err(parsePasswordChange(new FormData(), true)), "Enter your current password.");
});

console.log("== shared sign-up rule");
t("passwordSchema uses the same limits and messages", () => {
  assert.equal(passwordSchema.safeParse("1234567").error?.issues[0]?.message, "Password must be at least 8 characters.");
  assert.equal(passwordSchema.safeParse("a".repeat(73)).error?.issues[0]?.message, "Password is too long (max 72 bytes).");
  assert.equal(passwordSchema.safeParse("12345678").success, true);
});

console.log("== isDeleteConfirmed");
const acct = { email: "Ayse@Example.com", name: "Ayşe" };
t("email: trimmed and case-insensitive", () => {
  assert.equal(isDeleteConfirmed("  ayse@example.com ", acct), true);
});
t("email: wrong or empty is rejected, and DELETE/name do not substitute when an email exists", () => {
  assert.equal(isDeleteConfirmed("other@example.com", acct), false);
  assert.equal(isDeleteConfirmed("", acct), false);
  assert.equal(isDeleteConfirmed("   ", acct), false);
  assert.equal(isDeleteConfirmed("DELETE", acct), false);
  assert.equal(isDeleteConfirmed("Ayşe", acct), false);
});
t("no email: the word DELETE (exact) or the name", () => {
  const noEmail = { email: null, name: "Octo Cat" };
  assert.equal(isDeleteConfirmed("DELETE", noEmail), true);
  assert.equal(isDeleteConfirmed("delete", noEmail), false);
  assert.equal(isDeleteConfirmed(" octo cat ", noEmail), true);
  assert.equal(isDeleteConfirmed("", noEmail), false);
});
t("no email and no name: only DELETE works", () => {
  const bare = { email: null, name: null };
  assert.equal(isDeleteConfirmed("DELETE", bare), true);
  assert.equal(isDeleteConfirmed("null", bare), false);
});

console.log("== revoked-cookie logging");
const sessionErr = (type: string, cause: unknown) => Object.assign(new Error("x", { cause }), { type });
t("only a JWTSessionError caused by Invalid JWT is silenced", () => {
  assert.equal(isDeliberateRevocation(sessionErr("JWTSessionError", { err: new Error("Invalid JWT") })), true);
  assert.equal(isDeliberateRevocation(sessionErr("JWTSessionError", new Error("Invalid JWT"))), true);
  assert.equal(isDeliberateRevocation(sessionErr("JWTSessionError", { err: new Error("boom") })), false);
  assert.equal(isDeliberateRevocation(sessionErr("SignOutError", { err: new Error("Invalid JWT") })), false);
  assert.equal(isDeliberateRevocation(sessionErr("JWTSessionError", undefined)), false);
  assert.equal(isDeliberateRevocation(new Error("Invalid JWT")), false);
});

// Async tests: collected, awaited, then the summary prints.
const pending: Promise<void>[] = [];
const ta = (name: string, fn: () => Promise<void>) => {
  pending.push(fn().then(() => { n++; console.log("  PASS ", name); }));
};

console.log("== session version (revocation)");
const versions: Record<string, number> = { u1: 3 };
const lookup = async (id: string) => (id in versions ? versions[id] : null);
type Tok = { sub?: string; sv?: number };
const decodeTo = (tok: Tok | null) => withSessionVersionCheck(async () => tok, lookup, () => {});
ta("decode wrapper returns the token when sv matches the user's current version", async () => {
  const tok = { sub: "u1", sv: 3 };
  assert.equal(await decodeTo(tok)({ token: "x" }), tok);
});
ta("decode wrapper returns null for a revoked token (version bumped)", async () => {
  assert.equal(await decodeTo({ sub: "u1", sv: 2 })({ token: "x" }), null);
});
ta("decode wrapper returns null for a deleted user, a token without sv, or without sub", async () => {
  assert.equal(await decodeTo({ sub: "gone", sv: 0 })({ token: "x" }), null);
  assert.equal(await decodeTo({ sub: "u1" })({ token: "x" }), null);
  assert.equal(await decodeTo({ sv: 3 })({ token: "x" }), null);
});
ta("decode wrapper passes an undecodable cookie (null) through as null without a lookup", async () => {
  let calls = 0;
  const d = withSessionVersionCheck(async () => null as Tok | null, async () => { calls++; return 1; });
  assert.equal(await d({ token: "x" }), null);
  assert.equal(calls, 0);
});
ta("a failing lookup fails closed and reports the error", async () => {
  let reported: unknown;
  const d = withSessionVersionCheck(async () => ({ sub: "u1", sv: 3 }), async () => { throw new Error("db down"); }, (e) => { reported = e; });
  assert.equal(await d({ token: "x" }), null);
  assert.ok(reported instanceof Error);
  assert.equal(await isTokenCurrent({ sub: "u1", sv: 3 }, async () => { throw new Error("x"); }), false);
});
t("a new token keeps the version read with the credentials, even if the row moved on", () => {
  assert.equal(versionForNewToken(3, 4), 3); // stale on purpose: decode then rejects it
  assert.equal(versionForNewToken(undefined, 4), 4);
  assert.equal(versionForNewToken(null, 4), 4);
});

Promise.all(pending).then(() => console.log(`\n${n} passed`), (e) => { console.error(e); process.exit(1); });
