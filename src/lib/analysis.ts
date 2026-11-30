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
import { stripInvisible } from "./text";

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
  /**
   * False for analysers that cost nothing (the keyword matcher): they never
   * reserve `ai_usage`. Omitted means paid, so a new model-backed analyser is
   * counted against the monthly limit by default.
   */
  readonly paid?: boolean;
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

/**
 * Case folding that works for English and Turkish on both sides of a
 * comparison: İ, I and ı all become "i", then lowercase, then any stray combining
 * dot (U+0307, left by "İ".toLowerCase()) is dropped. So "İstanbul" backs
 * "ISTANBUL" and "istanbul", "IBM" backs "ibm" (never "ıbm"), "Işık" backs "IŞIK".
 */
export function foldCase(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[İIı]/g, "i")
    .toLowerCase()
    .replace(/̇/g, "");
}

const MONTHS_AND_DAYS = new Set(
  [
    "january", "february", "march", "april", "may", "june", "july", "august",
    "september", "october", "november", "december", "monday", "tuesday",
    "wednesday", "thursday", "friday", "saturday", "sunday",
    "ocak", "şubat", "mart", "nisan", "mayıs", "haziran", "temmuz", "ağustos",
    "eylül", "ekim", "kasım", "aralık", "pazartesi", "salı", "çarşamba",
    "perşembe", "cuma", "cumartesi", "pazar",
  ].map(foldCase),
);

/**
 * Well-known technologies, matched as whole words in any case, so an invented
 * lowercase "kubernetes" or "aws" is caught as well as "Kubernetes". Kept short
 * and unambiguous on purpose; capitalised names are caught by the shape rules
 * below. Known cost: a few of these are also ordinary words ("react", "rust",
 * "node", "azure"), so a rewrite that uses them as plain words while the source
 * never mentions them is flagged (the safe side).
 */
export const KNOWN_TECHNOLOGIES: readonly string[] = [
  "kubernetes", "k8s", "docker", "aws", "gcp", "azure", "terraform", "ansible", "jenkins",
  "react", "vue", "vue.js", "angular", "svelte", "next.js", "node", "node.js", "nodejs",
  "python", "java", "golang", "rust", "kotlin", "typescript", "javascript",
  "kafka", "rabbitmq", "redis", "postgres", "postgresql", "mysql", "mongodb", "elasticsearch",
  "graphql", "sql", "linux", "django", "nginx", "github", "gitlab", "tensorflow", "pytorch",
  "grafana", "prometheus",
];
const TECH_SET = new Set(KNOWN_TECHNOLOGIES.map(foldCase));

/** A word-like token: "Node.js", "C++", "PostgreSQL", "Şişecam", "3.5", "40%". Unicode letters. */
const TOKEN = /[\p{L}\p{N}][\p{L}\p{N}\p{M}+#./_-]*[\p{L}\p{N}\p{M}+#]|[\p{L}\p{N}]/gu;

/**
 * A number as a comparable key, for English and Turkish writing alike:
 * "1,000" and "1.000" are 1000 (a lone separator followed by exactly three
 * digits is a thousands separator), "3,5" and "3.5" are 3.5 (never 35),
 * "1.234,56" and "1,234.56" are 1234.56. Known limit: an English decimal written
 * with three decimals ("2.500") reads as 2500; that can only make a rewrite look
 * backed when the source has "2.500", never invent a number.
 */
function numberKey(raw: string): string {
  const s = raw.replace(/\s/g, "");
  const strip = (x: string) => x.replace(/^0+(?=\d)/, "");
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  if (last === -1) return strip(s);

  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  const frac = s.slice(last + 1);
  if (hasDot && hasComma) return `${strip(s.slice(0, last).replace(/[.,]/g, ""))}.${frac}`;

  const sep = s[last];
  const groups = s.split(sep);
  const thousands = groups.slice(1).every((g) => g.length === 3) && groups[0] !== "0" && groups[0].length <= 3;
  if (thousands) return strip(groups.join(""));
  if (groups.length === 2) return `${strip(groups[0])}.${groups[1]}`; // a decimal, "," or "."
  return strip(s.replace(/,/g, "")); // "1.2.3", "3.11.2": versions stay as written
}

/** Digit groups in a text, normalised so "1,000" equals "1.000" equals "1000" and "40 %" equals "%40". */
function numbersIn(text: string): string[] {
  return (text.match(/\d[\d.,]*/g) ?? []).map((n) => numberKey(n.replace(/[.,]+$/, "")));
}

/** Marks, in the text being scanned, where an apostrophe suffix was cut off ("Trendyol'da"). */
const SUFFIX_MARK = "\uE000";
/** Suffixes after an apostrophe that are English contractions or possessives, not Turkish case endings. */
const ENGLISH_CONTRACTION_SUFFIXES = new Set(["t", "re", "ve", "ll", "d", "m", "s"]);

/**
 * Concrete details a sentence asserts: numbers, plus names and technologies.
 *
 * Names are tokens that look like one: inner capitals (TypeScript, AWS,
 * McKinsey, Türk-İş), a trailing + or # (C++, C#), a dotted capitalised name
 * (Node.js), a capitalised word in the middle of a sentence (Acme, Ankara,
 * Şişecam; Unicode case, so Turkish İ Ş Ç Ğ Ö Ü work), or a word from
 * KNOWN_TECHNOLOGIES in any case. Turkish suffixes after an apostrophe
 * ("Ankara'da", "AWS'de") are cut off, so the stem is what gets checked.
 *
 * A capitalised word that carried such a suffix is a name in ANY position, even
 * first in the sentence ("Trendyol'da çalıştım."), because Turkish puts the
 * apostrophe only after proper nouns, abbreviations and numbers.
 *
 * KNOWN LIMIT: the first word of a sentence is never taken for a proper noun by
 * its capital alone, because rewording legitimately starts sentences with
 * "Built" or "Geliştirdim". So "Şişecam ile çalıştım." slips through unless the
 * name also has an inner capital or is a known technology. Likewise a
 * sentence-initial English possessive ("Google's API powered search.") is not
 * caught: a lone 's after an apostrophe is never taken as a Turkish suffix.
 */
export function extractClaims(text: string): { numbers: string[]; names: string[] } {
  const numbers = new Set<string>();
  const names = new Map<string, string>(); // folded -> first spelling seen

  // Decomposed "İzmir" must be one token, and invisible characters (which the PDF
  // drops) must not split a name the reader sees whole.
  const source = stripInvisible(text.normalize("NFC"));
  for (const n of numbersIn(source)) numbers.add(n);

  // Cut apostrophe suffixes, remembering which words had one. Turkish writes an
  // apostrophe before a case suffix only after proper nouns, abbreviations and
  // numbers, so a capitalised word that carried one is a name wherever it stands.
  // English contractions and possessives (don't, we're, it's, Acme's) are cut
  // without the mark: the lone "s" is never a Turkish suffix, so "Developer's
  // tools" is not a name by this rule.
  const stems = source.replace(
    /(?<=[\p{L}\p{N}])['’](\p{Ll}+)/gu,
    (_match, suffix: string) => (ENGLISH_CONTRACTION_SUFFIXES.has(suffix) ? "" : SUFFIX_MARK),
  );
  for (const sentence of stems.split(/(?<=[.!?])\s+|\n+/)) {
    const tokens = [...sentence.matchAll(TOKEN)];
    tokens.forEach((match, i) => {
      const token = match[0];
      if (/\d/.test(token)) return; // numbers are checked above
      const bare = token.replace(/[.]+$/, "");
      const chars = [...bare];
      if (chars.length < 2) return;
      const folded = foldCase(bare);
      if (MONTHS_AND_DAYS.has(folded)) return;

      const suffixed = sentence[(match.index ?? 0) + token.length] === SUFFIX_MARK;
      const rest = chars.slice(1).join("");
      const innerCapital = /\p{Lu}/u.test(rest); // TypeScript, AWS, McKinsey
      const symbol = /[+#]$/.test(bare); // C++, C#
      const dotted = /^\p{Lu}/u.test(bare) && bare.includes("."); // Node.js, Vue.js
      const properNoun = /^\p{Lu}\p{Ll}+$/u.test(bare) && i > 0; // Acme, Ankara, mid-sentence
      const suffixedName = suffixed && /^\p{Lu}/u.test(bare); // Trendyol'da, even first in a sentence
      const technology = TECH_SET.has(folded); // kubernetes, aws, in any case
      if ((innerCapital || symbol || dotted || properNoun || suffixedName || technology) && !names.has(folded)) {
        names.set(folded, bare);
      }
    });
  }
  return { numbers: [...numbers], names: [...names.values()] };
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Details in `rewritten` that none of the `sources` contain. Empty means every
 * number and every name is already in the profile entry it came from.
 * `extraFacts` are things we computed ourselves (like "3 years" from the dates).
 * Names are compared with foldCase on both sides and as whole words in the
 * Unicode sense ("AWS" is not in "laws", "Ali" is not in "Alişan").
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
  const foldedHaystack = foldCase(stripInvisible(haystack));
  const { numbers, names } = extractClaims(rewritten);

  const missing: string[] = [];
  for (const n of numbers) if (!known.has(n)) missing.push(n);
  for (const name of names) {
    const folded = foldCase(name);
    // "APIs" is backed by "API": a plural is the same fact.
    const forms = [folded, ...(/s$/.test(folded) && [...folded].length > 3 ? [folded.slice(0, -1)] : [])];
    const backed = forms.some((form) =>
      new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(form)}(?![\\p{L}\\p{N}])`, "u").test(foldedHaystack),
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
