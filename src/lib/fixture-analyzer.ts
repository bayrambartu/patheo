import type {
  ExtractedRequirement,
  JobAnalyzer,
  MatchableItem,
  RawMatch,
} from "./analysis";

/**
 * A deterministic stand-in for the language model: bullet lines become
 * requirements and a requirement counts as covered when its keywords appear in a
 * profile entry. It exists so the whole analysis flow can be built and tested
 * without an API key. It is crude on purpose and is NOT a real analyser. It only
 * runs when ANALYZER_FIXTURE=1 is set; setting that on a real deployment would
 * hand users fake analyses, so it is for local development and tests only.
 */

const NICE_HEADING = /^(nice[- ]to[- ]have|preferred|bonus|a plus|pluses)\b/i;
const MUST_HEADING = /^(requirements?|qualifications?|must[- ]have|what you(?:'|’)ll need)\b/i;
const BULLET = /^\s*[-*•]\s+(.*\S)\s*$/;

const GENERIC = new Set([
  "and", "the", "for", "with", "you", "our", "are", "have", "has", "years", "year",
  "experience", "strong", "knowledge", "ability", "working", "work", "good", "using",
  "skills", "skill", "proficiency", "understanding", "familiarity", "plus", "nice",
]);

function keywords(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9+#.]{2,}/g) ?? [];
  return [...new Set(words.map((w) => w.replace(/\.+$/, "")).filter((w) => w.length >= 2 && !GENERIC.has(w) && !/^\d+\+?$/.test(w)))];
}

function haystack(item: MatchableItem): string {
  return [item.title, item.organization ?? "", item.description ?? "", item.skills.join(" ")]
    .join(" ")
    .toLowerCase();
}

export const fixtureAnalyzer: JobAnalyzer = {
  model: "fixture",

  async extractRequirements(postingText: string): Promise<ExtractedRequirement[]> {
    let importance: "must" | "nice" = "must";
    const out: ExtractedRequirement[] = [];
    for (const line of postingText.split("\n")) {
      const heading = line.trim().replace(/[:：]$/, "");
      if (NICE_HEADING.test(heading)) { importance = "nice"; continue; }
      if (MUST_HEADING.test(heading)) { importance = "must"; continue; }
      const m = BULLET.exec(line);
      if (!m) continue;
      const nice = /\(nice to have\)|\(bonus\)/i.test(m[1]);
      out.push({ text: m[1].replace(/\s*\((nice to have|bonus)\)/i, ""), importance: nice ? "nice" : importance });
    }
    return out;
  },

  async matchRequirements(requirements, items): Promise<RawMatch[]> {
    const stacks = items.map((item) => ({ id: item.id, text: haystack(item) }));
    return requirements.map((req, index) => {
      const words = keywords(req.text);
      if (words.length === 0) return { index, match: "missing", profileItemIds: [] };

      const covered = new Set<string>();
      const hits: { id: string; n: number }[] = [];
      for (const s of stacks) {
        const found = words.filter((w) => s.text.includes(w));
        found.forEach((w) => covered.add(w));
        if (found.length) hits.push({ id: s.id, n: found.length });
      }
      const share = covered.size / words.length;
      const match = share >= 0.99 ? "met" : share >= 0.34 ? "partial" : "missing";
      const ids = hits.sort((a, b) => b.n - a.n).slice(0, 3).map((h) => h.id);
      return { index, match, profileItemIds: match === "missing" ? [] : ids };
    });
  },
};
