import type { SkillGap } from "@/lib/skills-gap";

const TOP = 10;

/**
 * Top gaps by weight. Thin bars, each row labelled directly with its requirement and
 * counts, so nothing depends on hover. The full table is below it.
 */
export function GapsChart({ gaps }: { gaps: SkillGap[] }) {
  const top = gaps.slice(0, TOP);
  const max = Math.max(1, ...top.map((g) => g.weight));
  return (
    <figure aria-labelledby="gaps-chart-title">
      <figcaption id="gaps-chart-title" className="mb-3 text-sm text-muted-foreground">
        Top {top.length} gaps by weight (must-haves count 3, nice-to-haves 1; a partial match counts half)
      </figcaption>
      <ul className="space-y-3">
        {top.map((g) => (
          <li key={g.key} className="text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{g.label}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {g.mustCount} must · {g.niceCount} nice · weight {g.weight}
              </span>
            </div>
            <span aria-hidden className="mt-1 block h-2.5 border-l border-border">
              <span
                className="block h-full rounded-r-[4px] bg-viz-bar"
                style={{ width: `${(g.weight / max) * 100}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
