import { ArrowLeft, ExternalLink, FileText } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { PageContainer, PageHeader } from "@/components/page-container";
import { buttonVariants } from "@/components/ui/button";
import { analysisAvailable, getAnalyzer, hashInputs } from "@/lib/analyzer";
import { analysisIsCurrent } from "@/lib/keyword-analyzer";
import { getAnalysis, getApplicationDetail } from "@/lib/applications";
import { listProfileItems } from "@/lib/profile";
import { listApplicationReminders } from "@/lib/reminders-server";
import { getSession } from "@/lib/session";
import { dayIn } from "@/lib/time-zone";
import { getUserTimeZone, getUserToday } from "@/lib/time-zone-server";
import { formatDayFull } from "@/lib/tracker";
import { AnalysisCard } from "../_components/analysis-card";
import { ApplicationDialog } from "../_components/application-dialog";
import { DeleteApplication } from "../_components/delete-application";
import { FavoriteButton } from "../_components/favorite-button";
import { NoteForm } from "../_components/note-form";
import { RemindersCard } from "../_components/reminders-card";
import { StatusBadge } from "../_components/status-badge";
import { StatusForm } from "../_components/status-form";
import { Timeline } from "../_components/timeline";

export const metadata = { title: "Application · Patheo" };

export default async function ApplicationPage({ params }: PageProps<"/tracker/[id]">) {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  // Scoped by user id: someone else's application is simply "not found".
  const detail = await getApplicationDetail(session.user.id, id);
  if (!detail) notFound();
  const { application: a, events } = detail;

  // The analysis is out of date when the posting or any profile entry changed after it.
  const [today, timeZone] = await Promise.all([getUserToday(), getUserTimeZone()]);
  const analyzerModel = getAnalyzer()?.model;
  const [analysis, items, reminders] = await Promise.all([
    getAnalysis(a.id),
    listProfileItems(session.user.id),
    listApplicationReminders(session.user.id, a.id, today),
  ]);
  const stale = analysis
    ? !analysisIsCurrent(analysis, hashInputs(a.postingText ?? "", items), analyzerModel)
    : false;
  const itemTitles = Object.fromEntries(items.map((i) => [i.id, i.title]));

  return (
    <PageContainer width="wide">
      <Link
        href="/tracker"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Job Tracker
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{a.company}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
            {a.role}
            <StatusBadge status={a.status} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FavoriteButton id={a.id} favorite={a.favorite} label={a.company} />
          {a.jobUrl && (
            <a
              href={a.jobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <ExternalLink />
              Posting
            </a>
          )}
          <Link
            href={`/tracker/${a.id}/cv`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <FileText />
            Tailored CV
          </Link>
          <ApplicationDialog
            application={{
              id: a.id,
              company: a.company,
              role: a.role,
              jobUrl: a.jobUrl,
              source: a.source,
              status: a.status,
              appliedAt: a.appliedAt,
              postingText: a.postingText,
            }}
          />
          <DeleteApplication id={a.id} company={a.company} />
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div className="min-w-0 space-y-6">
          <AnalysisCard
            applicationId={a.id}
            hasPosting={Boolean(a.postingText?.trim())}
            available={analysisAvailable()}
            analyzerModel={analyzerModel}
            analysedDay={analysis ? dayIn(timeZone, analysis.createdAt) : undefined}
            analysis={analysis ?? null}
            stale={stale}
            itemTitles={itemTitles}
          />

          <section
            aria-labelledby="status-title"
            className="rounded-xl border bg-card p-5 text-card-foreground"
          >
            <h2 id="status-title" className="mb-3 font-semibold">
              Update status
            </h2>
            <StatusForm key={a.status} id={a.id} current={a.status} />
          </section>

          <RemindersCard applicationId={a.id} reminders={reminders} today={today} />

          <section
            aria-labelledby="note-title"
            className="rounded-xl border bg-card p-5 text-card-foreground"
          >
            <h2 id="note-title" className="mb-3 font-semibold">
              Add a note or feedback
            </h2>
            <NoteForm id={a.id} />
          </section>

          <section aria-labelledby="timeline-title">
            <h2 id="timeline-title" className="mb-4 font-semibold">
              Timeline
            </h2>
            <Timeline events={events} />
          </section>
        </div>

        <aside className="space-y-4">
          <section
            aria-labelledby="details-title"
            className="rounded-xl border bg-card p-5 text-card-foreground"
          >
            <h2 id="details-title" className="mb-3 font-semibold">
              Details
            </h2>
            <dl className="space-y-3 text-sm">
              <Row label="Applied" value={formatDayFull(a.appliedAt)} />
              <Row label="Source" value={a.source} />
              <Row label="Added" value={formatDayFull(dayIn(timeZone, a.createdAt))} />
              <Row
                label="Fit"
                value={a.fitScore === null ? "Not analysed yet" : `${a.fitScore}%`}
              />
            </dl>
          </section>

          {a.postingText && (
            <section className="rounded-xl border bg-card p-5 text-card-foreground">
              <details>
                <summary className="cursor-pointer font-semibold">Job posting</summary>
                <p className="mt-3 max-h-96 overflow-y-auto text-sm whitespace-pre-wrap text-muted-foreground">
                  {a.postingText}
                </p>
              </details>
            </section>
          )}
        </aside>
      </div>
    </PageContainer>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}
