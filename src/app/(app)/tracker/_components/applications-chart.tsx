"use client";

import { useState } from "react";
import type { ChartPeriod, DayBucket, WeekBucket } from "@/lib/tracker";
import { WeeklyChart } from "./weekly-chart";

const OPTIONS: { value: ChartPeriod; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
];

/** The applications card: a Day / Week switch over one chart. Both datasets are tiny, so switching is local. */
export function ApplicationsChart({ weeks, days }: { weeks: WeekBucket[]; days: DayBucket[] }) {
  const [period, setPeriod] = useState<ChartPeriod>("week");
  const data = period === "day" ? days : weeks;

  const now = data[data.length - 1]?.count ?? 0;
  const before = data[data.length - 2]?.count ?? 0;
  const diff = now - before;
  const [nowWord, prevWord] = period === "day" ? ["Today", "yesterday"] : ["This week", "last week"];
  const trend =
    diff === 0 ? `same as ${prevWord}` : `${diff > 0 ? "+" : "−"}${Math.abs(diff)} vs ${prevWord}`;

  return (
    <section
      aria-labelledby="weekly-title"
      className="rounded-xl border bg-card p-5 text-card-foreground"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 id="weekly-title" className="font-semibold">
            Applications per {period}
          </h2>
          <p className="text-sm text-muted-foreground">
            {nowWord} {now} · {trend}
          </p>
        </div>
        <div
          role="group"
          aria-label="Chart period"
          className="inline-flex shrink-0 rounded-lg border bg-muted p-0.5"
        >
          {OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={period === o.value}
              onClick={() => setPeriod(o.value)}
              className={`rounded-md px-3 py-1 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                period === o.value
                  ? "bg-background text-foreground shadow-sm ring-1 ring-foreground/10"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <WeeklyChart weeks={data} period={period} />
    </section>
  );
}
