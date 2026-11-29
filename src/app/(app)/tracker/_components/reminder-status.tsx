import type { ReminderStatus } from "@/lib/reminders";

const STYLES: Record<ReminderStatus, { label: string; cls: string }> = {
  overdue: { label: "Overdue", cls: "bg-red-500/15 text-red-700 dark:text-red-300" },
  today: { label: "Today", cls: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
  upcoming: { label: "Upcoming", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  done: { label: "Done", cls: "bg-muted text-muted-foreground" },
};

// The label is text, so colour is never the only signal.
export function ReminderStatusBadge({ status }: { status: ReminderStatus }) {
  const s = STYLES[status];
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${s.cls}`}>
      {s.label}
    </span>
  );
}
