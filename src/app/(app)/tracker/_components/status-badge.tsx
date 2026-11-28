import { STATUS_LABELS, type ApplicationStatus } from "@/lib/tracker";

// Text always says the status, so colour is never the only signal.
const STYLES: Record<ApplicationStatus, string> = {
  saved: "bg-muted text-muted-foreground",
  applied: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  screening: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  interview: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  offer: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  rejected: "bg-red-500/15 text-red-700 dark:text-red-300",
  withdrawn: "bg-muted text-muted-foreground",
  no_response: "bg-muted text-muted-foreground",
};

export function StatusBadge({ status }: { status: ApplicationStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${STYLES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
