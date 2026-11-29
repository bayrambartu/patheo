"use client";

import { useState, useTransition } from "react";

type Result = { ok: true } | { error: string };

/** Runs a CV server action, tracks pending state and shows its error message. */
export function useCvAction() {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => Promise<Result>, onDone?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (res && "error" in res) setError(res.error);
        else onDone?.();
      } catch {
        setError("Something went wrong. Please try again.");
      }
    });
  }

  return { pending, error, run, clearError: () => setError(null) };
}

/**
 * One-shot flag: set right after the user deletes a CV from this page, read and
 * cleared by the no-CV heading so focus lands there (never on a normal load).
 */
export const deleteFocus = { pending: false };
