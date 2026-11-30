import { cn } from "@/lib/utils";

/**
 * The one page frame for every signed-in page: centred in the main area,
 * `wide` for data pages (tracker, skills, CV), `narrow` for form pages
 * (profile, settings).
 */
export function PageContainer({
  width,
  className,
  children,
}: {
  width: "wide" | "narrow";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-auto w-full min-w-0",
        width === "wide" ? "max-w-6xl" : "max-w-3xl",
        className ?? "space-y-6",
      )}
    >
      {children}
    </div>
  );
}

/** h1 plus a muted subtitle, the same on every page. Actions sit at the end. */
export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && (
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">{description}</p>
        )}
        {children}
      </div>
      {actions}
    </header>
  );
}
