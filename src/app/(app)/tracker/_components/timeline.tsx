import { ArrowRight, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { applicationEvents } from "@/db/schema";
import {
  EVENT_LABELS,
  NOTE_EVENT_TYPES,
  formatDayFull,
  timestampToDay,
} from "@/lib/tracker";
import { deleteNoteAction } from "../actions";
import { StatusBadge } from "./status-badge";

type EventRow = typeof applicationEvents.$inferSelect;

export function Timeline({ events }: { events: EventRow[] }) {
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing here yet.</p>;
  }

  return (
    <ol className="relative space-y-5 border-l border-border pl-5">
      {events.map((e) => {
        const isNote = (NOTE_EVENT_TYPES as readonly string[]).includes(e.type);
        return (
          <li key={e.id} className="relative">
            <span
              aria-hidden
              className="absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full border-2 border-card bg-viz-bar"
            />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                {e.type === "status_change" && e.toStatus ? (
                  <p className="flex flex-wrap items-center gap-1.5 text-sm">
                    {e.fromStatus ? (
                      <>
                        <StatusBadge status={e.fromStatus} />
                        <ArrowRight aria-label="changed to" className="size-3.5 text-muted-foreground" />
                        <StatusBadge status={e.toStatus} />
                      </>
                    ) : (
                      <>
                        <span className="text-muted-foreground">Added as</span>
                        <StatusBadge status={e.toStatus} />
                      </>
                    )}
                  </p>
                ) : (
                  <p className="text-sm font-medium">{EVENT_LABELS[e.type]}</p>
                )}
                {e.note && <p className="text-sm whitespace-pre-line">{e.note}</p>}
                <p className="text-xs text-muted-foreground">
                  {formatDayFull(timestampToDay(e.occurredAt))}
                </p>
              </div>

              {isNote && (
                <form action={deleteNoteAction}>
                  <input type="hidden" name="id" value={e.id} />
                  <Button
                    type="submit"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete this ${EVENT_LABELS[e.type].toLowerCase()}`}
                  >
                    <Trash2 className="text-muted-foreground" />
                  </Button>
                </form>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
