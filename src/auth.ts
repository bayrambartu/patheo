import { DrizzleAdapter } from "@auth/drizzle-adapter";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { z } from "zod";
import { db } from "@/db";
import { accounts, profiles, users } from "@/db/schema";

declare module "next-auth" {
  interface Session {
    user: { id: string } & DefaultSession["user"];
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

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
  }),
  // The Credentials provider only works with JWT sessions.
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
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

        return { id: user.id, name: user.name, email: user.email, image: user.image };
      },
    }),
    ...(githubEnabled ? [GitHub] : []),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.sub = user.id;
      return token;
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
