import { Search } from "lucide-react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { FILTER_KEYS, FILTER_LABELS, type FilterKey } from "@/lib/tracker";

export function trackerHref(filter: FilterKey, q: string) {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("status", filter);
  if (q) params.set("q", q);
  const qs = params.toString();
  return qs ? `/tracker?${qs}` : "/tracker";
}

/** One row above the list; a plain GET form and links, so it works without JavaScript. */
export function Filters({
  active,
  q,
  counts,
}: {
  active: FilterKey;
  q: string;
  counts: Record<FilterKey, number>;
}) {
  return (
    <div className="space-y-3">
      <form action="/tracker" method="get" role="search" className="relative">
        {active !== "all" && <input type="hidden" name="status" value={active} />}
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search company or role…"
          aria-label="Search company or role"
          maxLength={100}
          className="h-9 pl-8"
        />
        <button type="submit" className="sr-only">
          Search
        </button>
      </form>

      <nav aria-label="Filter applications" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {FILTER_KEYS.map((key) => {
          const isActive = key === active;
          return (
            <Link
              key={key}
              href={trackerHref(key, q)}
              aria-current={isActive ? "page" : undefined}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors ${
                isActive
                  ? "border-primary/50 bg-primary/15 font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {FILTER_LABELS[key]}
              <span className="tabular-nums text-xs opacity-80">{counts[key]}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
