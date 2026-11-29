"use client";

import { useSyncExternalStore } from "react";

/* A shared polite live region for the reminder buttons: an item that was just
   marked done or deleted may be gone from the page, so it cannot announce itself. */
let message = "";
const listeners = new Set<() => void>();

export function announceReminder(text: string, isError = false) {
  message = "";
  listeners.forEach((l) => l());
  // Clear first so the same text twice is announced twice.
  setTimeout(() => {
    message = (isError ? "!" : "") + text;
    listeners.forEach((l) => l());
  }, 50);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function ReminderLive() {
  const text = useSyncExternalStore(subscribe, () => message, () => "");
  const isError = text.startsWith("!");
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">
        {isError ? "" : text}
      </p>
      <div role="alert">
        {isError && (
          <p className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {text.slice(1)}
          </p>
        )}
      </div>
    </>
  );
}
