/**
 * Job analysis rules. Pure functions: no database, no model calls, no React.
 *
 * The language model only ever does two narrow things: list what a posting asks
 * for, and say which profile entries answer each point. Everything that decides
 * what the user sees (the percentage, what counts as a match, whether a claim is
 * backed by the profile) is computed here, in code, so it is repeatable and can
 * be explained line by line.
 */

import type { ItemView } from "./profile-items";

export type Importance = "must" | "nice";
export type MatchLevel = "met" | "partial" | "missing";

export type JobRequirement = {
  text: string;
  importance: Importance;
  match: MatchLevel;
  /** profile_item ids that answer this requirement. Empty when missing. */
  profileItemIds: string[];
};

export type ExtractedRequirement = { text: string; importance: Importance };
export type RawMatch = { index: number; match: MatchLevel; profileItemIds: string[] };

/** The slice of a profile entry that is shown to a matcher. */
export type MatchableItem = Pick<
  ItemView,
  | "id"
  | "type"
  | "title"
  | "organization"
  | "startDate"
  | "endDate"
  | "isCurrent"
  | "description"
  | "skills"
  | "level"
>;

/** Anything that can read a posting and compare it with a profile (a model, or a test double). */
export interface JobAnalyzer {
  /** Recorded with each result, e.g. the model name. */
  readonly model: string;
  extractRequirements(postingText: string): Promise<ExtractedRequirement[]>;
  matchRequirements(
    requirements: ExtractedRequirement[],
    items: MatchableItem[],
  ): Promise<RawMatch[]>;
}

export const MIN_POSTING_CHARS = 80;
export const MAX_REQUIREMENTS = 40;
export const MAX_REQUIREMENT_CHARS = 300;
export const MAX_ITEMS_PER_MATCH = 5;
export const DEFAULT_MONTHLY_LIMIT = 50;

/* -------------------------------------------------------------------------- */
/*  Score                                                                     */
/* -------------------------------------------------------------------------- */

const WEIGHT: Record<Importance, number> = { must: 3, nice: 1 };
const CREDIT: Record<MatchLevel, number> = { met: 1, partial: 0.5, missing: 0 };

/**
 * Weighted share of the posting the profile covers, 0-100. Must-haves count
 * three times a nice-to-have; a partial match earns half. Null when the posting
 * produced no requirements, because 0% would claim something we don't know.
 */
export function computeFitScore(requirements: JobRequirement[]): number | null {
  let total = 0;
  let earned = 0;
  for (const r of requirements) {
    const w = WEIGHT[r.importance];
    total += w;
    earned += w * CREDIT[r.match];
  }
  return total === 0 ? null : Math.round((earned / total) * 100);
}

export type FitBand = "strong" | "moderate" | "low";

export function fitBand(score: number): FitBand {
  if (score >= 75) return "strong";
  if (score >= 50) return "moderate";
  return "low";
}

export const FIT_BAND_LABELS: Record<FitBand, string> = {
  strong: "Strong fit",
  moderate: "Moderate fit",
  low: "Low fit",
};

export function summarize(requirements: JobRequirement[]) {
  const count = (m: MatchLevel) => requirements.filter((r) => r.match === m).length;
  return {
    total: requirements.length,
    met: count("met"),
    partial: count("partial"),
    missing: count("missing"),
    mustMissing: requirements.filter((r) => r.importance === "must" && r.match === "missing")
      .length,
  };
}

/* -------------------------------------------------------------------------- */
/*  Cleaning what comes back from the model                                   */
/* -------------------------------------------------------------------------- */

/** Trim, drop empties and duplicates, cap the length and the count. */
export function normalizeExtracted(list: ExtractedRequirement[]): ExtractedRequirement[] {
  const seen = new Set<string>();
  const out: ExtractedRequirement[] = [];
  for (const r of list) {
    const text = String(r?.text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_REQUIREMENT_CHARS);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text, importance: r.importance === "nice" ? "nice" : "must" });
    if (out.length >= MAX_REQUIREMENTS) break;
  }
  return out;
}

/**
 * Turns raw matches into final requirements, and refuses anything unbacked:
 *  - ids that are not real entries of this user's profile are dropped, so a
 *    made-up reference can never count as evidence;
 *  - "met" or "partial" with no real entry behind it becomes "missing";
 *  - unknown match values become "missing", and a requirement the matcher
 *    skipped stays "missing" rather than getting the benefit of the doubt.
 */
export function normalizeMatches(
  requirements: ExtractedRequirement[],
  raw: RawMatch[],
  validItemIds: ReadonlySet<string>,
): JobRequirement[] {
  const byIndex = new Map<number, RawMatch>();
  for (const m of raw) if (!byIndex.has(m.index)) byIndex.set(m.index, m);

  return requirements.map((req, i) => {
    const m = byIndex.get(i);
    const ids = [...new Set((m?.profileItemIds ?? []).filter((id) => validItemIds.has(id)))].slice(
      0,
      MAX_ITEMS_PER_MATCH,
    );
    const claimed: MatchLevel = m?.match === "met" || m?.match === "partial" ? m.match : "missing";
    const match: MatchLevel = claimed !== "missing" && ids.length === 0 ? "missing" : claimed;
    return {
      text: req.text,
      importance: req.importance,
      match,
      profileItemIds: match === "missing" ? [] : ids,
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  "No lies": is a rewritten sentence backed by the profile?                 */
/*                                                                            */
/*  Used when a CV is tailored. Rewording is fine; new facts are not. Concrete */
/*  details (numbers, names, technologies) in the new text must already exist */
/*  in the entry it was made from.                                            */
/* -------------------------------------------------------------------------- */

const MONTHS_AND_DAYS = new Set(
  [
    "january", "february", "march", "april", "may", "june", "july", "august",
    "september", "october", "november", "december", "monday", "tuesday",
    "wednesday", "thursday", "friday", "saturday", "sunday",
  ],
);

/** A word-like token: "Node.js", "C++", "PostgreSQL", "3.5", "40%". */
const TOKEN = /[A-Za-z0-9][A-Za-z0-9+#./_-]*[A-Za-z0-9+#]|[A-Za-z0-9]/g;

function numberKey(raw: string): string {
  return raw.replace(/[,\s]/g, "").replace(/^0+(?=\d)/, "");
}

/** Digit groups in a text, normalised so "1,000" equals "1000" and "40 %" equals "40%". */
function numbersIn(text: string): string[] {
  return (text.match(/\d[\d.,]*/g) ?? []).map((n) => numberKey(n.replace(/[.,]+$/, "")));
}

/** Concrete details a sentence asserts: numbers, plus names and technologies. */
export function extractClaims(text: string): { numbers: string[]; names: string[] } {
  const numbers = new Set<string>();
  const names = new Set<string>();

  for (const n of numbersIn(text)) numbers.add(n);

  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const tokens = sentence.match(TOKEN) ?? [];
    tokens.forEach((token, i) => {
      if (/\d/.test(token)) return; // numbers are checked above
      const bare = token.replace(/[.]+$/, "");
      if (bare.length < 2) return;
      const lower = bare.toLowerCase();
      if (MONTHS_AND_DAYS.has(lower)) return;

      const innerCapital = /[A-Z]/.test(bare.slice(1)); // TypeScript, AWS, McKinsey
      const symbol = /[+#]$/.test(bare); // C++, C#
      const dotted = /^[A-Z]/.test(bare) && bare.includes("."); // Node.js, Vue.js
      const properNoun = /^[A-Z][a-z]+$/.test(bare) && i > 0; // Acme, mid-sentence
      if (innerCapital || symbol || dotted || properNoun) names.add(bare);
    });
  }
  return { numbers: [...numbers], names: [...names] };
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Details in `rewritten` that none of the `sources` contain. Empty means every
 * number and every name is already in the profile entry it came from.
 * `extraFacts` are things we computed ourselves (like "3 years" from the dates).
 */
export function findUngroundedClaims(
  rewritten: string,
  sources: string[],
  extraFacts: string[] = [],
): string[] {
  const haystack = [...sources, ...extraFacts].join("\n");
  // From a stored date like 2024-05-01 only the year is a fact worth matching;
  // its month and day digits would otherwise let an invented "5" or "1" pass.
  const known = new Set(numbersIn(haystack.replace(/\b(\d{4})-\d{2}(?:-\d{2})?\b/g, "$1")));
  const lowerHaystack = haystack.toLowerCase();
  const { numbers, names } = extractClaims(rewritten);

  const missing: string[] = [];
  for (const n of numbers) if (!known.has(n)) missing.push(n);
  for (const name of names) {
    // "APIs" is backed by "API": a plural is the same fact.
    const forms = [name, ...(/s$/i.test(name) && name.length > 3 ? [name.slice(0, -1)] : [])];
    const backed = forms.some((form) =>
      new RegExp(`(^|[^a-z0-9])${escapeRegex(form.toLowerCase())}($|[^a-z0-9])`).test(lowerHaystack),
    );
    if (!backed) missing.push(name);
  }
  return missing;
}

/** Everything a profile entry says, as the text a rewrite is checked against. */
export function itemSourceTexts(item: MatchableItem): string[] {
  return [
    item.title,
    item.organization ?? "",
    item.description ?? "",
    item.skills.join(", "),
    item.level ?? "",
    item.startDate ?? "",
    item.endDate ?? "",
  ].filter(Boolean);
}
