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
 * One-shot hint: the user just deleted the CV of this application and locale
 * here, so the no-CV heading for exactly that page takes focus. Expires after
 * 10 s so a later unrelated visit never steals focus.
 */
export const deleteFocus: { target: { applicationId: string; locale: string; at: number } | null } = {
  target: null,
};

export function markDeleted(applicationId: string, locale: string) {
  deleteFocus.target = { applicationId, locale, at: Date.now() };
}

/** True once, only for the matching page and only while fresh. */
export function consumeDeleted(applicationId: string, locale: string) {
  const t = deleteFocus.target;
  deleteFocus.target = null;
  return Boolean(t && t.applicationId === applicationId && t.locale === locale && Date.now() - t.at < 10_000);
}
