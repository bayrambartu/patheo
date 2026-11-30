import { reminderStatus, sortReminders, type ReminderView } from "@/lib/reminders";
import { formatDayFull } from "@/lib/tracker";
import { deleteReminderAction, setReminderDoneAction } from "../actions";
import { ReminderButton } from "./reminder-button";
import { ReminderLive } from "./reminder-live";
import { AddReminderForm } from "./add-reminder-form";
import { ReminderStatusBadge } from "./reminder-status";

/** Reminders of one application: add form and list. Render only inside the session-gated page. */
export function RemindersCard({
  applicationId,
  reminders,
  today,
}: {
  applicationId: string;
  reminders: ReminderView[];
  /** The viewer's day, "YYYY-MM-DD". */
  today: string;
}) {
  const defaultDay = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const sorted = sortReminders(reminders, today);

  return (
    <section aria-labelledby="reminders-title" className="rounded-xl border bg-card p-5 text-card-foreground">
      <h2 id="reminders-title" tabIndex={-1} className="mb-3 font-semibold outline-none">
        Reminders
      </h2>
      <ReminderLive />
      <AddReminderForm applicationId={applicationId} defaultDay={defaultDay} />

      {sorted.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No reminders yet.</p>
      ) : (
        <ul className="mt-4 space-y-3 border-t pt-4">
          {sorted.map((r, i) => {
            const status = reminderStatus(r, today);
            const day = formatDayFull(r.dueDay);
            const excerpt = r.note ? `“${r.note.length > 30 ? `${r.note.slice(0, 30)}…` : r.note}”` : null;
            const which = excerpt ?? `reminder ${i + 1} of ${sorted.length}`;
            return (
              <li key={r.id} className="space-y-1.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={status === "done" ? "text-muted-foreground line-through" : "font-medium"}>
                    {day}
                  </span>
                  <ReminderStatusBadge status={status} />
                </div>
                {r.note && <p className="break-words text-muted-foreground">{r.note}</p>}
                <div className="flex flex-wrap gap-2">
                  <ReminderButton
                    action={setReminderDoneAction}
                    id={r.id}
                    done={r.doneAt ? "0" : "1"}
                    label={r.doneAt ? "Reopen" : "Mark done"}
                    ariaLabel={`${r.doneAt ? "Reopen" : "Mark done"}: reminder for ${day}, ${which}`}
                    variant="outline"
                    announce={r.doneAt ? "Reminder reopened" : "Reminder marked done"}
                    headingId="reminders-title"
                  />
                  <ReminderButton
                    action={deleteReminderAction}
                    id={r.id}
                    label="Delete"
                    ariaLabel={`Delete reminder for ${day}, ${which}`}
                    variant="ghost"
                    announce="Reminder deleted"
                    headingId="reminders-title"
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
