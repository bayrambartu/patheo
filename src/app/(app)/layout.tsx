import { Suspense } from "react";
import { NavLink } from "./_components/nav-link";
import {
  AuthGate,
  PageSkeleton,
  UserCard,
  UserCardSkeleton,
} from "./_components/session";

// The frame is static; everything that needs the session streams in behind a
// Suspense boundary so the shell can be prerendered.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-1">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-zinc-200 p-4 dark:border-zinc-800 md:flex">
        <div className="mb-6 px-3 text-xl font-bold tracking-tight">Patheo</div>
        <nav className="flex flex-1 flex-col gap-1">
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Apply &amp; Track
          </p>
          <NavLink href="/tracker">Job Tracker</NavLink>
          <p className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            General
          </p>
          <NavLink href="/profile">Profile</NavLink>
          <NavLink href="/settings">Settings</NavLink>
        </nav>
        <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <Suspense fallback={<UserCardSkeleton />}>
            <UserCard />
          </Suspense>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-6 md:p-8">
        <Suspense fallback={<PageSkeleton />}>
          <AuthGate>{children}</AuthGate>
        </Suspense>
      </main>
    </div>
  );
}
