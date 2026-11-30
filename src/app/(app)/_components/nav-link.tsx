"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const base = "flex items-center rounded-lg px-3 py-2 text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-amber-500";
const idle = "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900";
const on = "bg-amber-500/15 text-amber-700 dark:text-amber-300";

/** Highlights the current section. Reads the URL, so it must sit inside <Suspense>. */
export function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const active = usePathname().startsWith(href);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`${base} ${active ? on : idle}`}
    >
      {children}
    </Link>
  );
}

/** Same link without the highlight: the fallback while the URL is not known yet. */
export function PlainNavLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={`${base} ${idle}`}>
      {children}
    </Link>
  );
}
