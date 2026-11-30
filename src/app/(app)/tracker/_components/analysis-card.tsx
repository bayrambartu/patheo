import { Check, Minus, X } from "lucide-react";
import Link from "next/link";
import {
  FIT_BAND_LABELS,
  fitBand,
  summarize,
  type JobRequirement,
  type MatchLevel,
} from "@/lib/analysis";
import { KEYWORD_ANALYZER_MODEL } from "@/lib/keyword-analyzer";
import { formatDayFull } from "@/lib/tracker";
import { AnalyzeButton } from "./analyze-button";

type Analysis = {
  score: number;
  requirements: JobRequirement[];
  createdAt: Date;
  /** Which analyser made it; KEYWORD_ANALYZER_MODEL means a keyword match. */
  model: string;
};

const KEYWORD_NOTE =
  "Compares the technologies named in the posting with your profile. Years of experience, degrees and spoken languages aren't checked.";

const GROUPS: { match: MatchLevel; title: string; icon: typeof Check; tone: string; hint?: string }[] = [
  {
    match: "missing",
    title: "Missing",
    icon: X,
    tone: "text-red-700 dark:text-red-300",
    hint: "Only add something to your profile if it's true. Patheo never adds skills for you.",
  },
  { match: "partial", title: "Partly covered", icon: Minus, tone: "text-amber-700 dark:text-amber-300" },
  { match: "met", title: "Covered", icon: Check, tone: "text-emerald-700 dark:text-emerald-300" },
];

export function AnalysisCard({
  applicationId,
  hasPosting,
  available,
  analysis,
  stale,
  itemTitles,
  analyzerModel,
  analysedDay,
}: {
  applicationId: string;
  hasPosting: boolean;
  /** Whether an analyser is switched on at all. */
  available: boolean;
  analysis: Analysis | null;
  /** The posting or the profile changed after this analysis was made. */
  stale: boolean;
  itemTitles: Record<string, string>;
  /** The analyser that would run now (undefined when none). */
  analyzerModel?: string;
  /** Day the analysis was made, in the viewer's time zone ("YYYY-MM-DD"). */
  analysedDay?: string;
}) {
  const summary = analysis ? summarize(analysis.requirements) : null;
  const keyword = analysis?.model === KEYWORD_ANALYZER_MODEL;

  return (
    <section
      aria-labelledby="fit-title"
      className="rounded-xl border bg-card p-5 text-card-foreground"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="fit-title" className="font-semibold">
            Fit analysis
          </h2>
          {analysis && (
            <p className="text-xs text-muted-foreground">
              {keyword && <span className="font-medium text-foreground">Keyword match · </span>}
              Analysed {formatDayFull(analysedDay ?? null)}
            </p>
          )}
          {analysis && keyword && (
            <p className="mt-1 max-w-prose text-xs text-muted-foreground">{KEYWORD_NOTE}</p>
          )}
        </div>
        {hasPosting && available && (
          <AnalyzeButton id={applicationId} label={
              analysis
                ? keyword
                  ? "Re-check"
                  : "Re-analyze"
                : analyzerModel === KEYWORD_ANALYZER_MODEL
                  ? "Check fit"
                  : "Analyze fit"
            } />
        )}
      </div>

      {!analysis && (
        <p className="mt-3 text-sm text-muted-foreground">
          {!hasPosting
            ? "Add the job posting to see how well your profile fits. Use Edit and paste the full description."
            : !available
              ? "Fit analysis isn't switched on yet. Your posting and profile are saved and will be used as soon as it is."
              : analyzerModel === KEYWORD_ANALYZER_MODEL
                ? "Compares the technologies named in the posting with your profile: what you already cover and what is missing. Years of experience, degrees and spoken languages aren't checked."
                : "Compare this posting with your profile: what you already cover and what is missing."}
        </p>
      )}

      {analysis && summary && (
        <>
          {stale && (
            <p
              role="status"
              className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200"
            >
              Your profile or the posting changed since this analysis, so it may be out of date.
              {available ? (keyword ? " Re-check to refresh it." : " Re-analyze to refresh it.") : ""}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-end gap-x-4 gap-y-1">
            <p className="text-5xl font-semibold tracking-tight">{analysis.score}%</p>
            <div className="pb-1">
              <p className="font-medium">{FIT_BAND_LABELS[fitBand(analysis.score)]}</p>
              <p className="text-sm text-muted-foreground">
                {summary.met} of {summary.total} covered
                {summary.partial > 0 && ` · ${summary.partial} partly`}
                {summary.missing > 0 && ` · ${summary.missing} missing`}
                {summary.mustMissing > 0 && ` (${summary.mustMissing} must-have)`}
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-5">
            {GROUPS.map((g) => {
              const items = analysis.requirements
                .filter((r) => r.match === g.match)
                .sort((a, b) => (a.importance === b.importance ? 0 : a.importance === "must" ? -1 : 1));
              if (items.length === 0) return null;
              const Icon = g.icon;
              return (
                <div key={g.match}>
                  <h3 className={`mb-2 flex items-center gap-1.5 text-sm font-semibold ${g.tone}`}>
                    <Icon aria-hidden className="size-4" />
                    {g.title}
                    <span className="font-normal text-muted-foreground">{items.length}</span>
                  </h3>
                  {g.hint && <p className="mb-2 text-xs text-muted-foreground">{g.hint}</p>}
                  <ul className="space-y-2.5">
                    {items.map((r) => (
                      <li key={r.text} className="text-sm">
                        <span>{r.text}</span>{" "}
                        <span className="text-xs text-muted-foreground">
                          {r.importance === "must" ? "Must-have" : "Nice to have"}
                        </span>
                        {r.profileItemIds.length > 0 && (
                          <ul className="mt-1 flex flex-wrap gap-1.5">
                            {r.profileItemIds.map((id) => (
                              <li key={id}>
                                <Link
                                  href="/profile"
                                  className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  {itemTitles[id] ?? "Profile entry"}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
