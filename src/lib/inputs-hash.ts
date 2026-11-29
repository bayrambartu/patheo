import { createHash } from "node:crypto";
import type { MatchableItem } from "./analysis";

/**
 * Fingerprint of everything an analysis depends on (posting + profile entries).
 * Pure so it can be unit-tested; `hashInputs` in ./analyzer delegates here.
 *
 * `makeInputsHasher(items)` sorts and serialises the profile once and returns a
 * function that hashes it with any posting. For every posting it returns exactly
 * the same string as `hashInputs(posting, items)` (the saved hashes stay valid).
 */
export function makeInputsHasher(items: MatchableItem[]): (postingText: string) => string {
  const stable = [...items]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((i) => [i.id, i.type, i.title, i.organization, i.startDate, i.endDate, i.isCurrent, i.description, [...i.skills].sort(), i.level]);
  const stableJson = JSON.stringify(stable);
  return (postingText) =>
    // Same bytes as JSON.stringify({ postingText, stable }).
    createHash("sha256")
      .update(`{"postingText":${JSON.stringify(postingText.trim())},"stable":${stableJson}}`)
      .digest("hex");
}
