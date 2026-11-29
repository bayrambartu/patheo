"use client";

import { useSyncExternalStore } from "react";

/* A stable polite live region for the GitHub section. It lives in the page, so it
   survives the linked -> not linked switch that unmounts the Disconnect button. */
let message = "";
const listeners = new Set<() => void>();

export function announceGithub(text: string) {
  message = "";
  listeners.forEach((l) => l());
  setTimeout(() => {
    message = text;
    listeners.forEach((l) => l());
  }, 50);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function GithubLive() {
  const text = useSyncExternalStore(subscribe, () => message, () => "");
  return (
    <p role="status" aria-live="polite" className="mt-2 text-sm text-zinc-500 empty:hidden">
      {text}
    </p>
  );
}
