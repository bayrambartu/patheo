import Link from "next/link";
import { MAX_DUE_REMINDERS } from "@/lib/reminders-server";
import { reminderStatus, type ReminderView } from "@/lib/reminders";
import { formatDayFull, todayUtc } from "@/lib/tracker";
import { setReminderDoneAction } from "../actions";
import { ReminderButton } from "./reminder-button";
import { ReminderLive } from "./reminder-live";
import { ReminderStatusBadge } from "./reminder-status";

/** Overdue and today's reminders across all applications. */
const MAX_SHOWN = 10;

export function DueReminders({ reminders }: { reminders: ReminderView[] }) {
  if (reminders.length === 0) return null;
  const today = todayUtc();
  const shown = reminders.slice(0, MAX_SHOWN);
  const more = reminders.length - shown.length;
  return (
    <section aria-labelledby="due-title" className="rounded-xl border bg-card p-5 text-card-foreground">
      <h2 id="due-title" tabIndex={-1} className="mb-3 font-semibold outline-none">
        Due reminders
      </h2>
      <ReminderLive />
      <ul className="divide-y">
        {shown.map((r) => {
          const day = formatDayFull(r.dueDay);
          return (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm first:pt-0 last:pb-0">
              <div className="min-w-0 space-y-0.5">
                <Link href={`/tracker/${r.applicationId}`} className="font-medium underline-offset-2 hover:underline">
                  {r.company}, {r.role}
                </Link>
                <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  {day}
                  <ReminderStatusBadge status={reminderStatus(r, today)} />
                </p>
                {r.note && <p className="break-words">{r.note}</p>}
              </div>
              <ReminderButton
                action={setReminderDoneAction}
                id={r.id}
                done="1"
                label="Mark done"
                ariaLabel={`Mark done: reminder for ${r.company}, ${r.role}, ${day}`}
                variant="outline"
                announce="Reminder marked done"
                headingId="due-title"
              />
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          and {more}
          {reminders.length >= MAX_DUE_REMINDERS ? "+" : ""} more due
        </p>
      )}
    </section>
  );
}
