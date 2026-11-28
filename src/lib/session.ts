import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";

/**
 * The session, for code that runs while rendering (layouts, pages, components).
 *
 * Auth.js generates a random CSRF token on every auth() call. With Cache
 * Components Next.js refuses random values during prerendering, so we wait for
 * a real request first (connection()). Server actions and route handlers only
 * ever run at request time and can call auth() directly.
 */
export async function getSession() {
  await connection();
  return auth();
}

/** For server actions: the signed-in user's id, or a redirect to /login. */
export async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return session.user.id;
}
