import type { Metrics, Rate, WeekBucket } from "@/lib/tracker";
import { WeeklyChart } from "./weekly-chart";

const pct = (r: Rate) =>
  r.pct === null ? "—" : `${Number.isInteger(r.pct) ? r.pct : r.pct.toFixed(1)}%`;

const share = (n: number, total: number) =>
  total === 0 ? "—" : `${Math.round((n / total) * 100)}%`;

/** Funnel order, not sorted by size. Terminal outcomes use the neutral tone. */
const ROWS = [
  { key: "applied", label: "Applied", hint: "waiting to hear back", muted: false },
  { key: "screening", label: "Screening", muted: false },
  { key: "interview", label: "Interview", muted: false },
  { key: "offer", label: "Offer", muted: false },
  { key: "rejected", label: "Rejected", muted: true },
  { key: "closed", label: "Closed", hint: "withdrawn or no response", muted: true },
] as const;

export function MetricsPanel({
  metrics,
  weeks,
}: {
  metrics: Metrics;
  weeks: WeekBucket[];
}) {
  const largest = Math.max(1, ...ROWS.map((r) => metrics.pipeline[r.key]));
  const thisWeek = weeks[weeks.length - 1]?.count ?? 0;
  const lastWeek = weeks[weeks.length - 2]?.count ?? 0;
  const diff = thisWeek - lastWeek;
  const trend =
    diff === 0 ? "same as last week" : `${diff > 0 ? "+" : "−"}${Math.abs(diff)} vs last week`;

  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <section
        aria-labelledby="pipeline-title"
        className="rounded-xl border bg-card p-5 text-card-foreground"
      >
        <h2 id="pipeline-title" className="font-semibold">
          Pipeline
        </h2>
        <p className="text-sm text-muted-foreground">
          {metrics.applications} {metrics.applications === 1 ? "application" : "applications"} ·{" "}
          {metrics.inPlay} still in play
        </p>

        <ul className="mt-4 space-y-2.5">
          {ROWS.map((row) => {
            const n = metrics.pipeline[row.key];
            return (
              <li
                key={row.key}
                className="grid grid-cols-[5.5rem_1fr_5rem] items-center gap-3 text-sm sm:grid-cols-[6.5rem_1fr_5.5rem]"
                title={"hint" in row ? row.hint : undefined}
              >
                <span>{row.label}</span>
                {/* the track's left edge is the baseline: square there, 4px rounded at the data end */}
                <span aria-hidden className="block h-2.5 border-l border-border">
                  {n > 0 && (
                    <span
                      className={`block h-full rounded-r-[4px] ${row.muted ? "bg-viz-muted" : "bg-viz-bar"}`}
                      style={{ width: `${(n / largest) * 100}%` }}
                    />
                  )}
                </span>
                <span className="text-right tabular-nums">
                  <span className="font-semibold">{n}</span>{" "}
                  <span className="text-muted-foreground">{share(n, metrics.applications)}</span>
                </span>
              </li>
            );
          })}
        </ul>

        <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-border pt-4">
          <Stat
            label="Response rate"
            value={pct(metrics.responseRate)}
            caption={`${metrics.responseRate.num} of ${metrics.responseRate.den} reached screening`}
          />
          <Stat
            label="Interview rate"
            value={pct(metrics.interviewRate)}
            caption={`${metrics.interviewRate.num} of ${metrics.interviewRate.den} reached interviews`}
          />
          <Stat
            label="Offer rate"
            value={pct(metrics.offerRate)}
            caption={`${metrics.offerRate.num} of ${metrics.offerRate.den} interviewed`}
          />
        </dl>

        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
            How these are calculated
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            <li>
              Applications are everything except jobs still at Saved or withdrawn
              before you sent them.
            </li>
            <li>
              Rates look at the whole history: something rejected after an
              interview still counts as interviewed.
            </li>
            <li>Offer rate is offers out of the applications that reached an interview.</li>
          </ul>
        </details>
      </section>

      <section
        aria-labelledby="weekly-title"
        className="rounded-xl border bg-card p-5 text-card-foreground"
      >
        <h2 id="weekly-title" className="font-semibold">
          Applications per week
        </h2>
        <p className="text-sm text-muted-foreground">
          This week {thisWeek} · {trend}
        </p>
        <WeeklyChart weeks={weeks} />
      </section>
    </div>
  );
}

function Stat({ label, value, caption }: { label: string; value: string; caption: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd>
        <span className="text-2xl font-semibold tracking-tight">{value}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{caption}</span>
      </dd>
    </div>
  );
}
