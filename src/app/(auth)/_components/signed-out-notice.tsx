"use client";

import { useSearchParams } from "next/navigation";
import { SIGNED_OUT_REASONS } from "@/lib/account";

/** Why the user landed here (?reason=). Unknown values show nothing. */
export function SignedOutNotice() {
  const reason = useSearchParams().get("reason");
  if (!reason || !Object.hasOwn(SIGNED_OUT_REASONS, reason)) return null;
  const message = SIGNED_OUT_REASONS[reason as keyof typeof SIGNED_OUT_REASONS];
  return (
    <p
      role="status"
      className="rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-900 dark:text-emerald-200"
    >
      {message}
    </p>
  );
}
