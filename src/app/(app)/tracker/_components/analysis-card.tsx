import { Check, Minus, X } from "lucide-react";
import Link from "next/link";
import {
  FIT_BAND_LABELS,
  fitBand,
  summarize,
  type JobRequirement,
  type MatchLevel,
} from "@/lib/analysis";
import { formatDayFull, timestampToDay } from "@/lib/tracker";
import { AnalyzeButton } from "./analyze-button";

type Analysis = {
  score: number;
  requirements: JobRequirement[];
  createdAt: Date;
};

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
}: {
  applicationId: string;
  hasPosting: boolean;
  /** Whether an analyser is switched on at all. */
  available: boolean;
  analysis: Analysis | null;
  /** The posting or the profile changed after this analysis was made. */
  stale: boolean;
  itemTitles: Record<string, string>;
}) {
  const summary = analysis ? summarize(analysis.requirements) : null;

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
              Analysed {formatDayFull(timestampToDay(analysis.createdAt))}
            </p>
          )}
        </div>
        {hasPosting && available && (
          <AnalyzeButton id={applicationId} label={analysis ? "Re-analyze" : "Analyze fit"} />
        )}
      </div>

      {!analysis && (
        <p className="mt-3 text-sm text-muted-foreground">
          {!hasPosting
            ? "Add the job posting to see how well your profile fits. Use Edit and paste the full description."
            : !available
              ? "Fit analysis isn't switched on yet. Your posting and profile are saved and will be used as soon as it is."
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
              {available ? " Re-analyze to refresh it." : ""}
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
