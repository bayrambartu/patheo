"use server";

import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { AuthError } from "next-auth";
import { z } from "zod";
import { BCRYPT_ROUNDS, signIn } from "@/auth";
import { db } from "@/db";
import { profiles, users } from "@/db/schema";
import { passwordSchema } from "@/lib/account";
import { currentClientIp, recordSignUpAttempt, signInLimitStatus } from "@/lib/rate-limit-server";

export type FormState = { error?: string } | undefined;

const AFTER_LOGIN = "/tracker";

const registerSchema = z.object({
  name: z.string().trim().min(1, "Please enter your name.").max(80),
  email: z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email.")),
  password: passwordSchema,
});

export async function registerAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = registerSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  const { name, email, password } = parsed.data;

  // Counted before any other work; without a reliable client IP (no
  // TRUST_PROXY) there is nothing to key on and the check is skipped.
  const signup = await recordSignUpAttempt(await currentClientIp());
  if (signup.limited) {
    return { error: "Too many sign-ups from this network. Try again later." };
  }

  const existing = await db.query.users.findFirst({
    where: eq(users.email, email),
    columns: { id: true },
  });
  if (existing) {
    return { error: "An account with this email already exists. Try signing in." };
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  try {
    await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ name, email, passwordHash })
        .returning({ id: users.id });
      await tx.insert(profiles).values({ userId: user.id });
    });
  } catch {
    // Most likely a concurrent sign-up with the same email (unique violation).
    return { error: "Could not create the account. Please try again." };
  }

  return signInWithCredentials(email, password);
}

export async function loginAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  return signInWithCredentials(email, password);
}

async function signInWithCredentials(
  email: string,
  password: string,
): Promise<FormState> {
  try {
    await signIn("credentials", { email, password, redirectTo: AFTER_LOGIN });
  } catch (error) {
    // On success signIn throws a redirect, which must propagate.
    if (error instanceof AuthError) {
      // authorize() returns null both for a wrong password and when over the
      // limit. Read-only check to word the error; it says the same for known
      // and unknown emails, so it reveals nothing about which exist.
      const limit = await signInLimitStatus(
        email.trim().toLowerCase(),
        await currentClientIp(),
      );
      if (limit.limited) {
        return {
          error: `Too many sign-in attempts. Try again in ${limit.retryAfterMin} minute${limit.retryAfterMin === 1 ? "" : "s"}.`,
        };
      }
      return { error: "Invalid email or password." };
    }
    throw error;
  }
}

export async function githubSignInAction() {
  await signIn("github", { redirectTo: AFTER_LOGIN });
}
