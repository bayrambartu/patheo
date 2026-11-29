"use client";

import { useSearchParams } from "next/navigation";

/** Shown after the auth callback refused to link a second GitHub account (?github=already-linked). */
export function GithubLinkNotice() {
  if (useSearchParams().get("github") !== "already-linked") return null;
  return (
    <p
      role="status"
      className="mt-3 rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200"
    >
      That GitHub account wasn&apos;t linked: your Patheo account is already connected to another
      GitHub account. Disconnect it first to switch.
    </p>
  );
}
