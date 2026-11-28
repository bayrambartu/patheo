import { redirect } from "next/navigation";
import { signOut } from "@/auth";
import { getSession } from "@/lib/session";

/**
 * Wraps every signed-in page and redirects anonymous visitors to /login.
 *
 * Caveat: with Cache Components the *static* part of a page is prerendered and
 * ends up in the shell for everyone, signed in or not. So static markup in these
 * pages is effectively public. Anything user-specific must be read at request
 * time after `await getSession()` (never at module level, never in a `use cache`
 * scope), and pages that read user data should call getSession() themselves.
 */
export async function AuthGate({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session?.user) redirect("/login");
  return <>{children}</>;
}

export async function UserCard() {
  const session = await getSession();
  const name = session?.user?.name ?? session?.user?.email ?? "You";
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="flex items-center gap-3">
      <div className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-500/20 text-xs font-semibold text-amber-700 dark:text-amber-300">
        {initials}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{name}</p>
        <form
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <button className="text-xs text-zinc-500 hover:underline">
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}

export function UserCardSkeleton() {
  return (
    <div className="flex items-center gap-3" aria-hidden>
      <div className="h-9 w-9 animate-pulse rounded-full bg-zinc-200 dark:bg-zinc-800" />
      <div className="h-4 w-24 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="h-8 w-48 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
      <div className="h-4 w-80 max-w-full animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
    </div>
  );
}
