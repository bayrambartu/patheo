import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getGithubPageData } from "@/lib/github-server";
import { getSession } from "@/lib/session";
import { formatDayFull, timestampToDay } from "@/lib/tracker";
import { RefreshGithub } from "../../settings/_components/github-actions";
import { ImportForm } from "./_components/import-form";

export const metadata = { title: "Import from GitHub · Patheo" };

export default async function GithubImportPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  const data = await getGithubPageData(session.user.id);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link
        href="/profile"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Profile
      </Link>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Import from GitHub</h1>
        <p className="mt-2 max-w-prose text-sm text-muted-foreground">
          Patheo reads only your public, non-fork repositories and never changes anything on GitHub.
          Nothing is added until you select it, and only what GitHub itself says is used.
        </p>
      </header>

      {!data.linked ? (
        <section className="rounded-xl border bg-card p-5 text-card-foreground">
          <h2 className="font-semibold">GitHub isn&apos;t connected</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect your GitHub account first.{" "}
            <Link href="/settings" className="underline underline-offset-2">
              Go to Settings
            </Link>
            .
          </p>
        </section>
      ) : (
        <>
          {data.fetchedAt ? (
            <p className="text-sm text-muted-foreground">
              {data.login ? `${data.login}, ` : ""}last fetched{" "}
              {formatDayFull(timestampToDay(data.fetchedAt))}.
            </p>
          ) : (
            <section className="space-y-1 rounded-xl border bg-card p-5 text-card-foreground">
              <h2 className="font-semibold">Fetch your repositories first</h2>
              <p className="text-sm text-muted-foreground">
                Connected as {data.login ?? "your GitHub account"}. Nothing has been fetched yet.
              </p>
            </section>
          )}
          {/* One instance for both states, so it keeps its status message across the first fetch. */}
          <RefreshGithub hideReviewLink focusId="github-projects" />
          {data.fetchedAt && (
            <ImportForm proposals={data.proposals} snapshotAt={data.fetchedAt.toISOString()} />
          )}
        </>
      )}
    </div>
  );
}
