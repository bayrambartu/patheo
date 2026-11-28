"use client";

import { useState } from "react";
import { formatDay, niceAxisMax, type WeekBucket } from "@/lib/tracker";

/**
 * Applications per week: one series, so no legend (the card title names it).
 * Marks: columns up to 24px, 4px rounded cap, square on the baseline. Only the
 * current week and the busiest week carry a value; the axis, the tooltip and the
 * table below carry the rest, so nothing is reachable by hover alone.
 */
export function WeeklyChart({ weeks }: { weeks: WeekBucket[] }) {
  const [active, setActive] = useState<number | null>(null);

  const peak = Math.max(0, ...weeks.map((w) => w.count));
  const top = niceAxisMax(peak);
  const ticks = [top, top / 2, 0];
  const last = weeks.length - 1;
  const peakIndex = peak > 0 ? weeks.findIndex((w) => w.count === peak) : -1;

  return (
    <div>
      <div className="flex gap-2">
        {/* y-axis */}
        <div
          aria-hidden
          className="relative mt-6 h-36 w-5 shrink-0 text-right text-[11px] text-muted-foreground"
        >
          {ticks.map((t, i) => (
            <span
              key={t}
              className="absolute right-0 -translate-y-1/2 tabular-nums"
              style={{ top: `${(i / 2) * 100}%` }}
            >
              {t}
            </span>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          {/* plot */}
          <div
            role="group"
            aria-label={`Applications per week, last ${weeks.length} weeks`}
            className="relative mt-6 h-36"
          >
            {ticks.map((t, i) => (
              <div
                key={t}
                aria-hidden
                className="absolute inset-x-0 border-t border-border"
                style={{ top: `${(i / 2) * 100}%` }}
              />
            ))}

            <div className="absolute inset-0 flex">
              {weeks.map((w, i) => {
                const showValue = w.count > 0 && (i === last || i === peakIndex);
                const align =
                  i === 0 ? "left-0" : i === last ? "right-0" : "left-1/2 -translate-x-1/2";
                return (
                  <button
                    key={w.start}
                    type="button"
                    aria-label={`Week of ${formatDay(w.start)}: ${w.count} ${w.count === 1 ? "application" : "applications"}`}
                    onPointerEnter={() => setActive(i)}
                    onPointerLeave={() => setActive(null)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    className="group relative flex h-full min-w-0 flex-1 items-end justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {/* the hit area is the whole column, not just the painted bar */}
                    <span
                      aria-hidden
                      className="block w-full max-w-6 rounded-t-[4px] bg-viz-bar transition-[filter] group-hover:brightness-110 group-focus-visible:brightness-110"
                      style={{ height: `${top === 0 ? 0 : (w.count / top) * 100}%` }}
                    />
                    {showValue && (
                      <span
                        aria-hidden
                        className="absolute -translate-y-1 text-xs font-semibold tabular-nums text-foreground"
                        style={{ bottom: `${(w.count / top) * 100}%` }}
                      >
                        {w.count}
                      </span>
                    )}
                    {active === i && (
                      <span
                        role="status"
                        className={`pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-popover px-2.5 py-1 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 ${align}`}
                        // sits just above the bar (and above its value label)
                        style={{ bottom: `calc(${(w.count / top) * 100}% + 1.5rem)` }}
                      >
                        <span className="font-semibold tabular-nums">{w.count}</span>{" "}
                        <span className="text-muted-foreground">
                          · week of {formatDay(w.start)}
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* x-axis */}
          <div aria-hidden className="mt-1.5 flex">
            {weeks.map((w, i) => (
              <span
                key={w.start}
                className={`min-w-0 flex-1 text-center text-[10px] whitespace-nowrap sm:text-[11px] ${
                  i === last ? "font-medium text-foreground" : "text-muted-foreground"
                }`}
              >
                {formatDay(w.start)}
              </span>
            ))}
          </div>
        </div>
      </div>

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          View as table
        </summary>
        <table className="mt-2 w-full text-left text-sm">
          <caption className="sr-only">Applications per week</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 font-medium">Week starting</th>
              <th scope="col" className="py-1 text-right font-medium">Applications</th>
            </tr>
          </thead>
          <tbody>
            {[...weeks].reverse().map((w) => (
              <tr key={w.start} className="border-t border-border">
                <td className="py-1">{formatDay(w.start)}</td>
                <td className="py-1 text-right tabular-nums">{w.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
