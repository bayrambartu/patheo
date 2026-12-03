import { redirect } from "next/navigation";
import { PageContainer, PageHeader } from "@/components/page-container";
import { getTrackerData } from "@/lib/applications";
import { listDueReminders } from "@/lib/reminders-server";
import { getSession } from "@/lib/session";
import { getUserTimeZone, getUserToday } from "@/lib/time-zone-server";
import {
  FILTER_KEYS,
  computeMetrics,
  matchesFilter,
  parseFilter,
  dailyApplications,
  weeklyApplications,
  type FilterKey,
} from "@/lib/tracker";
import { ApplicationDialog } from "./_components/application-dialog";
import { ApplicationsTable } from "./_components/applications-table";
import { DueReminders } from "./_components/due-reminders";
import { Filters } from "./_components/filters";
import { MetricsPanel } from "./_components/metrics";

export const metadata = { title: "Job Tracker · Patheo" };

export default async function TrackerPage({ searchParams }: PageProps<"/tracker">) {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");

  const params = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const filter = parseFilter(first(params.status));
  const q = (first(params.q) ?? "").trim().slice(0, 100);

  const [today, timeZone] = await Promise.all([getUserToday(), getUserTimeZone()]);
  const [{ apps, events }, dueReminders] = await Promise.all([
    getTrackerData(session.user.id),
    listDueReminders(session.user.id, today),
  ]);

  // Metrics and tab counts always describe everything; only the list is filtered.
  const metrics = computeMetrics(apps, events);
  const weeks = weeklyApplications(apps, today);
  const days = dailyApplications(apps, today);
  const counts = Object.fromEntries(
    FILTER_KEYS.map((k) => [k, apps.filter((a) => matchesFilter(a, k)).length]),
  ) as Record<FilterKey, number>;

  const needle = q.toLowerCase();
  const visible = apps.filter(
    (a) =>
      matchesFilter(a, filter) &&
      (!needle || a.company.toLowerCase().includes(needle) || a.role.toLowerCase().includes(needle)),
  );

  return (
    <PageContainer width="wide">
      <PageHeader
        title="Job Tracker"
        description="Every application, its status and what the company said."
        actions={<ApplicationDialog />}
      />

      <DueReminders reminders={dueReminders} today={today} />

      {apps.length === 0 ? (
        <section className="rounded-xl border border-dashed p-10 text-center">
          <h2 className="font-semibold">No applications yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            Log the first job you applied to, or save one you are still thinking about.
            Your pipeline and weekly numbers appear here as you go.
          </p>
        </section>
      ) : (
        <>
          <MetricsPanel metrics={metrics} weeks={weeks} days={days} />

          <Filters active={filter} q={q} counts={counts} />

          {visible.length === 0 ? (
            <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              No applications match
              {q ? ` “${q}”` : " this filter"}.
            </p>
          ) : (
            <ApplicationsTable apps={visible} timeZone={timeZone} />
          )}
          <p className="text-xs text-muted-foreground">
            Showing {visible.length} of {apps.length}
          </p>
        </>
      )}
    </PageContainer>
  );
}
