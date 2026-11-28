import { ExternalLink, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ITEM_META,
  formatDateRange,
  type ItemType,
  type ItemView,
} from "@/lib/profile-items";
import { ItemDialog } from "./item-dialog";

const SOURCE_LABEL: Record<ItemView["source"], string | null> = {
  github: "GitHub",
  cv: "From CV",
  manual: null,
};

function levelLabel(level: string | null) {
  if (!level) return null;
  return level === "native" ? "Native" : level[0].toUpperCase() + level.slice(1);
}

export function ItemSection({
  type,
  items,
}: {
  type: ItemType;
  items: ItemView[];
}) {
  const meta = ITEM_META[type];
  const compact = type === "skill" || type === "language";

  return (
    <section aria-labelledby={`section-${type}`}>
      <div className="mb-3 flex items-center justify-between">
        <h2 id={`section-${type}`} className="text-base font-semibold">
          {meta.label}
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            {items.length}
          </span>
        </h2>
        <ItemDialog type={type} />
      </div>

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          {meta.emptyHint}
        </p>
      ) : compact ? (
        <ul className="flex flex-wrap gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <ItemDialog
                type={type}
                item={item}
                trigger={
                  <button
                    type="button"
                    className="rounded-full border px-3 py-1 text-sm transition-colors hover:bg-muted"
                  >
                    {item.title}
                    {item.level && (
                      <span className="ml-1.5 text-muted-foreground">
                        · {levelLabel(item.level)}
                      </span>
                    )}
                  </button>
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ItemCard({ item }: { item: ItemView }) {
  const range = formatDateRange(item);
  const subtitle = [item.organization, range].filter(Boolean).join(" · ");
  const source = SOURCE_LABEL[item.source];

  return (
    <li className="rounded-xl border bg-card p-4 text-card-foreground">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-medium">{item.title}</h3>
          {subtitle && (
            <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {source && <Badge variant="secondary">{source}</Badge>}
          {item.evidenceUrl && (
            <Button
              variant="ghost"
              size="icon-sm"
              render={
                <a
                  href={item.evidenceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open link for ${item.title}`}
                />
              }
            >
              <ExternalLink />
            </Button>
          )}
          <ItemDialog
            type={item.type}
            item={item}
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label={`Edit ${item.title}`}>
                <Pencil />
              </Button>
            }
          />
        </div>
      </div>

      {item.description && (
        <p className="mt-3 line-clamp-4 whitespace-pre-line text-sm">
          {item.description}
        </p>
      )}

      {item.skills.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {item.skills.map((s) => (
            <li key={s}>
              <Badge variant="outline">{s}</Badge>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
