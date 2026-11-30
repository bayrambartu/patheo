import { Suspense } from "react";
import { NavLink, PlainNavLink } from "./_components/nav-link";
import {
  AuthGate,
  PageSkeleton,
  UserCard,
  UserCardSkeleton,
} from "./_components/session";
import { TimeZoneSync } from "./_components/time-zone-sync";

// The frame is static; everything that needs the session streams in behind a
// Suspense boundary so the shell can be prerendered.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-1 flex-col md:flex-row">
      <TimeZoneSync />
      {/* Phones: a top bar, since the sidebar is hidden there. */}
      <header className="border-b border-zinc-200 p-3 md:hidden dark:border-zinc-800">
        <div className="flex items-center justify-between gap-3">
          <span className="px-1 text-lg font-bold tracking-tight">Patheo</span>
          <div className="min-w-0 max-w-[60%]">
            <Suspense fallback={<UserCardSkeleton />}>
              <UserCard />
            </Suspense>
          </div>
        </div>
        <Suspense fallback={<Nav Link={PlainNavLink} horizontal />}>
          <Nav Link={NavLink} horizontal />
        </Suspense>
      </header>

      <aside className="hidden w-60 shrink-0 flex-col border-r border-zinc-200 p-4 md:flex dark:border-zinc-800">
        <div className="mb-6 px-3 text-xl font-bold tracking-tight">Patheo</div>
        {/* NavLink reads the URL; until it is known the same links render unhighlighted. */}
        <Suspense fallback={<Nav Link={PlainNavLink} />}>
          <Nav Link={NavLink} />
        </Suspense>
        <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <Suspense fallback={<UserCardSkeleton />}>
            <UserCard />
          </Suspense>
        </div>
      </aside>

      <main className="min-w-0 flex-1 p-4 md:p-8">
        <Suspense fallback={<PageSkeleton />}>
          <AuthGate>{children}</AuthGate>
        </Suspense>
      </main>
    </div>
  );
}

function Nav({ Link, horizontal = false }: { Link: typeof NavLink; horizontal?: boolean }) {
  if (horizontal) {
    return (
      <nav aria-label="Main" className="mt-3 flex gap-1 overflow-x-auto">
        <Link href="/tracker">Job Tracker</Link>
        <Link href="/profile">Profile</Link>
        <Link href="/skills">Skills Gap</Link>
        <Link href="/settings">Settings</Link>
      </nav>
    );
  }
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
      <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
        Apply &amp; Track
      </p>
      <Link href="/tracker">Job Tracker</Link>
      <p className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
        General
      </p>
      <Link href="/profile">Profile</Link>
      <Link href="/skills">Skills Gap</Link>
      <Link href="/settings">Settings</Link>
    </nav>
  );
}
