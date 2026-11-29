/**
 * Skills Gap: which requirements the user's analysed applications ask for most
 * often that the profile does not (fully) cover. Pure, computed in code from
 * saved analyses; no model involved.
 *
 * CONTRACT (orchestrator, plan-v1 C1); bodies by the backend (B1).
 */

import { foldCase, type Importance, type JobRequirement, type MatchLevel } from "./analysis";

export type GapInput = {
  applicationId: string;
  company: string;
  role: string;
  requirements: JobRequirement[];
};

export type SkillGap = {
  /** Normalised grouping key (see gapKey). */
  key: string;
  /** The most frequent original wording in the group (ties: the shortest, then alphabetical). */
  label: string;
  /** Applications whose posting asks for it and the profile misses or only partly meets. */
  applications: {
    id: string;
    company: string;
    role: string;
    importance: Importance;
    match: Exclude<MatchLevel, "met">;
  }[];
  mustCount: number;
  niceCount: number;
  missingCount: number;
  partialCount: number;
  /** Sort key: must-haves weigh 3, nice-to-haves 1; a partial match counts half. */
  weight: number;
};

/**
 * Normalised key for grouping requirement texts: case-folded like the grounding
 * check (foldCase in ./analysis), punctuation and extra spaces removed, so
 * "TypeScript", "typescript." and "  TypeScript " group together. Different
 * wordings ("3+ years of TypeScript" vs "TypeScript") are NOT merged in v1.
 *
 * "+", "#" and "." survive inside a word (C++, C#, Node.js, .NET); a trailing
 * "." and any other punctuation do not ("CI/CD" becomes "ci cd").
 */
export function gapKey(text: string): string {
  return foldCase(text)
    .replace(/[^\p{L}\p{N}\s+#.]/gu, " ")
    .split(/\s+/)
    .map((token) => token.replace(/\.+$/, "").replace(/^[+#]+/, ""))
    .filter((token) => /[\p{L}\p{N}]/u.test(token))
    .join(" ");
}

const MATCH_RANK: Record<Exclude<MatchLevel, "met">, number> = { partial: 0, missing: 1 };

type Entry = { text: string; importance: Importance; match: Exclude<MatchLevel, "met"> };

/**
 * Groups every requirement whose match is "missing" or "partial" across the
 * inputs (an application counts once per group), drops met ones, sorts by
 * weight desc, then application count desc, then label. At most `limit` groups.
 *
 * When one application has several requirements in a group, it keeps the
 * strongest importance (must over nice) and, among the entries with that
 * importance, the worse match (missing over partial). The label is the most
 * frequent original wording across the group's entries (trimmed, case kept);
 * ties go to the shortest, then alphabetical.
 */
export function computeSkillsGap(inputs: GapInput[], limit = 50): SkillGap[] {
  const groups = new Map<string, { perApp: Map<string, { input: GapInput; entries: Entry[] }>; wordings: Map<string, number> }>();

  for (const input of inputs) {
    for (const req of input.requirements) {
      if (req.match === "met") continue;
      const key = gapKey(req.text);
      if (!key) continue;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { perApp: new Map(), wordings: new Map() }));
      let app = group.perApp.get(input.applicationId);
      if (!app) group.perApp.set(input.applicationId, (app = { input, entries: [] }));
      app.entries.push({ text: req.text, importance: req.importance, match: req.match });
      const wording = req.text.trim();
      group.wordings.set(wording, (group.wordings.get(wording) ?? 0) + 1);
    }
  }

  const gaps: SkillGap[] = [];
  for (const [key, group] of groups) {
    const applications: SkillGap["applications"] = [];
    for (const { input, entries } of group.perApp.values()) {
      const importance: Importance = entries.some((e) => e.importance === "must") ? "must" : "nice";
      const match = entries
        .filter((e) => e.importance === importance)
        .reduce<Exclude<MatchLevel, "met">>((worst, e) => (MATCH_RANK[e.match] > MATCH_RANK[worst] ? e.match : worst), "partial");
      applications.push({ id: input.applicationId, company: input.company, role: input.role, importance, match });
    }
    applications.sort(
      (a, b) =>
        Number(b.importance === "must") - Number(a.importance === "must") ||
        compare(a.company, b.company) ||
        compare(a.role, b.role) ||
        compare(a.id, b.id),
    );

    const label = [...group.wordings.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].length - b[0].length || compare(a[0], b[0]),
    )[0][0];

    let weight = 0;
    for (const a of applications) weight += (a.importance === "must" ? 3 : 1) * (a.match === "partial" ? 0.5 : 1);

    gaps.push({
      key,
      label,
      applications,
      mustCount: applications.filter((a) => a.importance === "must").length,
      niceCount: applications.filter((a) => a.importance === "nice").length,
      missingCount: applications.filter((a) => a.match === "missing").length,
      partialCount: applications.filter((a) => a.match === "partial").length,
      weight,
    });
  }

  gaps.sort(
    (a, b) =>
      b.weight - a.weight ||
      b.applications.length - a.applications.length ||
      compare(a.label, b.label) ||
      compare(a.key, b.key),
  );
  return gaps.slice(0, Math.max(0, limit));
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
