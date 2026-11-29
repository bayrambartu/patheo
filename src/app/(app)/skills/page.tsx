import Link from "next/link";
import { redirect } from "next/navigation";
import { getSkillsGapData } from "@/lib/skills-gap-server";
import { getSession } from "@/lib/session";
import { GapsChart } from "./_components/gaps-chart";
import { GapsTable } from "./_components/gaps-table";

export const metadata = { title: "Skills Gap · Patheo" };

export default async function SkillsPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");

  const { gaps, analysedCount, staleCount } = await getSkillsGapData(session.user.id);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Skills Gap</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          The requirements your profile misses or only partly meets, most wanted first. Computed
          from your analysed applications; it never invents requirements.
        </p>
      </header>

      {analysedCount === 0 ? (
        <section className="rounded-xl border border-dashed p-10 text-center">
          <h2 className="font-semibold">Nothing to compare yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            Analyse an application (it needs the job posting text) and its gaps show up here.{" "}
            <Link href="/tracker" className="underline underline-offset-2">
              Go to the Job Tracker
            </Link>
            .
          </p>
        </section>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Based on {analysedCount} analysed {analysedCount === 1 ? "application" : "applications"}.
          </p>
          {staleCount > 0 && (
            <p
              role="status"
              className="rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200"
            >
              {staleCount} {staleCount === 1 ? "analysis is" : "analyses are"} out of date because
              the posting or your profile changed since. Re-run them on the application page to
              refresh these gaps.
            </p>
          )}

          {gaps.length === 0 ? (
            <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
              No gaps: your profile meets every requirement found so far.
            </p>
          ) : (
            <>
              <section
                aria-labelledby="chart-title"
                className="rounded-xl border bg-card p-5 text-card-foreground"
              >
                <h2 id="chart-title" className="mb-3 font-semibold">
                  Most wanted gaps
                </h2>
                <GapsChart gaps={gaps} />
              </section>
              <section
                aria-labelledby="table-title"
                className="rounded-xl border bg-card p-5 text-card-foreground"
              >
                <details open>
                  <summary id="table-title" className="cursor-pointer font-semibold">
                    Table view
                  </summary>
                  <div className="mt-3">
                    <GapsTable gaps={gaps} />
                  </div>
                </details>
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
