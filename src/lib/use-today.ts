"use client";

import { useSyncExternalStore } from "react";

const noSubscription = () => () => {};

/** The viewer's local calendar day as "YYYY-MM-DD" (sv-SE happens to format it that way). */
function localDay() {
  return new Date().toLocaleDateString("sv-SE");
}

/**
 * Today in the viewer's timezone. Empty on the server and during hydration, then
 * the real value, so server-rendered forms never mismatch. Use it as a `key` on
 * the input so the default is re-applied once it is known.
 */
export function useToday(): string {
  return useSyncExternalStore(noSubscription, localDay, () => "");
}
