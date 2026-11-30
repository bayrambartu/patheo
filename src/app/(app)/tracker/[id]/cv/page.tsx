import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { PageContainer, PageHeader } from "@/components/page-container";
import { Badge } from "@/components/ui/badge";
import { getCvPageData } from "@/lib/cv-server";
import { LOCALES, LOCALE_LABELS } from "@/lib/profile-items";
import { getSession } from "@/lib/session";
import { dayIn } from "@/lib/time-zone";
import { getUserTimeZone } from "@/lib/time-zone-server";
import { formatDayFull } from "@/lib/tracker";
import { CreateCv } from "./_components/create-cv";
import { CvEditor } from "./_components/cv-editor";
import { CvPreview } from "./_components/cv-preview";
import { NoCvHeading } from "./_components/no-cv-heading";
import { UnsupportedChars } from "./_components/unsupported-chars";
import { CvToolbar } from "./_components/cv-toolbar";

export const metadata = { title: "Tailored CV · Patheo" };

export default async function CvPage({
  params,
  searchParams,
}: PageProps<"/tracker/[id]/cv">) {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { locale: requested } = await searchParams;

  const data = await getCvPageData(
    session.user.id,
    id,
    typeof requested === "string" ? requested : undefined,
  );
  if (!data) notFound();
  const timeZone = await getUserTimeZone();
  const { application, locale, cv, versions, stale, hasAnalysis, rewordAvailable, profileEmpty, unsupportedChars } = data;

  return (
    <PageContainer width="wide">
      <Link
        href={`/tracker/${application.id}`}
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {application.company}
      </Link>

      <PageHeader
        title="Tailored CV"
        description={`${application.role} at ${application.company}`}
        actions={
        <nav aria-label="CV language" className="flex flex-wrap gap-2">
          {LOCALES.map((l) => {
            const v = versions.find((x) => x.locale === l);
            const active = l === locale;
            return (
              <Link
                key={l}
                href={`/tracker/${application.id}/cv?locale=${l}`}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 text-sm ${
                  active ? "border-foreground bg-muted font-medium" : "hover:bg-muted"
                }`}
              >
                {LOCALE_LABELS[l]}
                <span className="text-xs text-muted-foreground">
                  {v ? (v.status === "approved" ? "Approved" : "Draft") : "No CV yet"}
                </span>
              </Link>
            );
          })}
        </nav>
        }
      />

      {!cv ? (
        <section
          aria-labelledby="no-cv"
          className="max-w-prose space-y-4 rounded-xl border bg-card p-5 text-card-foreground"
        >
          <NoCvHeading applicationId={application.id} locale={locale}>No {LOCALE_LABELS[locale]} CV for this application yet</NoCvHeading>
          {profileEmpty ? (
            <p className="text-sm text-muted-foreground">
              Your profile has no entries yet, so there is nothing to build a CV from.{" "}
              <Link href="/profile" className="underline underline-offset-2">
                Add entries to your profile
              </Link>
              .
            </p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {hasAnalysis
                  ? "The CV starts with the entries your fit analysis cited as evidence. You can switch entries on or off, reorder and edit them before approving."
                  : "There is no fit analysis yet, so the CV starts with every entry of your profile. Switch off what doesn't fit, reorder and edit before approving."}{" "}
                Nothing is added that isn&apos;t in your profile.
              </p>
              {locale === "tr" && (
                <p className="text-sm text-muted-foreground">
                  Entries you wrote in English stay in English until translation is switched on (it
                  needs the AI key).
                </p>
              )}
              <CreateCv applicationId={application.id} locale={locale} />
            </>
          )}
        </section>
      ) : (
        <>
          {stale && (
            <p role="status" className="rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
              Your profile or the posting changed since this CV was made. It has not been updated;
              delete it and create a new one to pick up the changes.
            </p>
          )}

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {cv.status === "draft" ? (
                  <Badge variant="outline">Draft, not approved yet</Badge>
                ) : (
                  <Badge variant="secondary">
                    Approved on {cv.approvedAt ? formatDayFull(dayIn(timeZone, cv.approvedAt)) : "—"}
                  </Badge>
                )}
              </div>
              <CvToolbar cvId={cv.id} applicationId={application.id} locale={cv.locale} status={cv.status} rewordAvailable={rewordAvailable} />
              {cv.status === "draft" && (
                <CvEditor cvId={cv.id} locale={cv.locale} items={cv.items} />
              )}
            </div>
            <div className="min-w-0">
              <div className="space-y-3">
                <UnsupportedChars chars={unsupportedChars} approved={cv.status === "approved"} />
                <CvPreview cv={cv} />
              </div>
            </div>
          </div>
        </>
      )}
    </PageContainer>
  );
}
