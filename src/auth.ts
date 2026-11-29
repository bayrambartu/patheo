import { DrizzleAdapter } from "@auth/drizzle-adapter";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import NextAuth, { type DefaultSession } from "next-auth";
import { decode as defaultDecode } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { z } from "zod";
import { db } from "@/db";
import { accounts, profiles, users } from "@/db/schema";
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
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;

        const { email, password } = parsed.data;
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
