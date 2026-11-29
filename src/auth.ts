import { DrizzleAdapter } from "@auth/drizzle-adapter";
import bcrypt from "bcryptjs";
import { and, eq } from "drizzle-orm";
import NextAuth, { type DefaultSession } from "next-auth";
import { decode as defaultDecode } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { z } from "zod";
import { db } from "@/db";
import { accounts, profiles, users } from "@/db/schema";
import { clientIp, recordSignInAttempt } from "@/lib/rate-limit-server";
import { isDeliberateRevocation, versionForNewToken, withSessionVersionCheck } from "@/lib/session-version";

declare module "next-auth" {
  interface Session {
    user: { id: string } & DefaultSession["user"];
  }
}

declare module "next-auth" {
  interface User {
    /** Set by authorize(): the version read together with the password hash. */
    sessionVersion?: number;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    /** users.session_version at sign-in; see the jwt callback. */
    sv?: number;
  }
}

export const githubEnabled = Boolean(
  process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET,
);

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1),
});

export const BCRYPT_ROUNDS = 12;

// A real bcrypt hash of a random string, built once. Compared against when the
// email is unknown so response time does not reveal which emails are registered.
// Built lazily on the first sign-in attempt: generating random values while the
// module loads would run during prerendering, which Cache Components rejects.
let dummyHash: Promise<string> | undefined;
function getDummyHash() {
  return (dummyHash ??= bcrypt.hash(crypto.randomUUID(), BCRYPT_ROUNDS));
}

async function lookupSessionVersion(userId: string): Promise<number | null> {
  const [row] = await db
    .select({ sessionVersion: users.sessionVersion })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ? row.sessionVersion : null;
}

// Annotated on purpose: `auth` is defined by the NextAuth() call below, whose callbacks use this.
async function currentUserId(): Promise<string | undefined> {
  return (await auth())?.user?.id;
}

const logSessionError = (error: unknown) =>
  console.error("[auth] session version check failed; ending session", error);

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
  }),
  // The Credentials provider only works with JWT sessions.
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  logger: {
    error(error) {
      // Expected on every request from a revoked device: see isDeliberateRevocation.
      if (isDeliberateRevocation(error)) return;
      const name = (error as { type?: string }).type ?? error.name;
      console.error(`[auth][error] ${name}: ${error.message}`);
      const cause = error.cause;
      const inner =
        cause && typeof cause === "object" && "err" in cause ? (cause as { err: unknown }).err : undefined;
      if (inner instanceof Error) console.error("[auth][cause]:", inner.stack);
      else if (error.stack) console.error(error.stack);
    },
  },
  // Revocation lives at decode time: the OAuth callback decodes the cookie to
  // find the signed-in user WITHOUT running the jwt callback, so a check only in
  // the callback would let a revoked cookie be revived by linking GitHub.
  jwt: {
    decode: withSessionVersionCheck(defaultDecode, lookupSessionVersion, logSessionError),
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(raw, request) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;

        const { email, password } = parsed.data;

        // Count the attempt BEFORE any bcrypt work, and refuse once over the
        // limit. The answer is the same null as a wrong password, so it reveals
        // nothing about whether the email exists.
        const attempt = await recordSignInAttempt(email, clientIp(request.headers));
        if (attempt.limited) return null;

        const user = await db.query.users.findFirst({
          where: eq(users.email, email),
        });

        // GitHub-only accounts have no password: still burn a compare.
        const ok = await bcrypt.compare(
          password,
          user?.passwordHash ?? (await getDummyHash()),
        );
        if (!user || !user.passwordHash || !ok) return null;

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
          // Same row read as the hash: a password change committing after this
          // read leaves the new token stale, and decode then rejects it.
          sessionVersion: user.sessionVersion,
        };
      },
    }),
    ...(githubEnabled ? [GitHub] : []),
  ],
  callbacks: {
    // One GitHub account per user. Linking happens when someone who is signed in
    // (Credentials) clicks "Connect GitHub". If they already have a GitHub account
    // linked, a second one is refused with a redirect back to settings (the page
    // shows the notice), BEFORE anything is stored. The callback is not told who is
    // signed in, so the current session is read; if that fails the sign-in goes on as
    // for a signed-out visitor (which can never add a second account to a user).
    async signIn({ account }): Promise<boolean | string> {
      if (account?.provider !== "github") return true;
      let userId: string | undefined;
      try {
        userId = await currentUserId();
      } catch {
        return true;
      }
      if (!userId) return true;
      const linked = await db
        .select({ providerAccountId: accounts.providerAccountId })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.provider, "github")));
      if (linked.length > 0 && !linked.some((a) => a.providerAccountId === account.providerAccountId)) {
        return "/settings?github=already-linked";
      }
      return true;
    },
    // Revocation is enforced in jwt.decode above, which runs before this for
    // every auth() call (one indexed query per request, not two). Here we only
    // stamp the version at sign-in. Fails closed: any error returns null.
    async jwt({ token, user }) {
      if (!user?.id) return token;
      try {
        const current = await lookupSessionVersion(user.id);
        if (current === null) return null;
        token.sub = user.id;
        token.sv = versionForNewToken(user.sessionVersion, current);
        return token;
      } catch (error) {
        logSessionError(error);
        return null;
      }
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      return session;
    },
  },
  events: {
    // Users created through the adapter (GitHub) get an empty profile.
    // Email/password users get theirs in the register action.
    async createUser({ user }) {
      if (!user.id) return;
      await db.insert(profiles).values({ userId: user.id }).onConflictDoNothing();
    },
  },
});
