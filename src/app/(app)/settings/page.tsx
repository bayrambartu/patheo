import Link from "next/link";
import { Suspense } from "react";
import { signIn } from "@/auth";
import { getGithubPageData } from "@/lib/github-server";
import { redirect } from "next/navigation";
import { getAccountSummary } from "@/lib/account-server";
import { getSession } from "@/lib/session";
import { dayIn } from "@/lib/time-zone";
import { getUserTimeZone } from "@/lib/time-zone-server";
import { formatDayFull } from "@/lib/tracker";
import { PageContainer, PageHeader } from "@/components/page-container";
import { buttonVariants } from "@/components/ui/button";
import { ChangePasswordForm } from "./_components/change-password-form";
import { GithubLinkNotice } from "./_components/github-link-notice";
import { GithubLive } from "./_components/github-live";
import { DisconnectGithub, RefreshGithub } from "./_components/github-actions";
import { DeleteAccount } from "./_components/delete-account";

export const metadata = { title: "Settings · Patheo" };

export default async function SettingsPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;
  const summary = await getAccountSummary(userId);
  if (!summary) redirect("/login");

  const github = await getGithubPageData(userId);
  const timeZone = await getUserTimeZone();

  return (
    <PageContainer width="narrow" className="">
      <PageHeader title="Settings" description="Your account, your data and connected services." />

      <section
        aria-labelledby="account-title"
        className="mt-8 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
      >
        <h2 id="account-title" className="font-medium">
          Account
        </h2>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[6rem_1fr]">
          <dt className="text-zinc-500">Name</dt>
          <dd>{summary.name ?? "—"}</dd>
          <dt className="text-zinc-500">Email</dt>
          <dd className="break-all">{summary.email ?? "—"}</dd>
        </dl>
        <h3 className="mt-6 text-sm font-medium">
          {summary.hasPassword ? "Change password" : "Set a password"}
        </h3>
        <p className="mt-1 mb-4 text-sm text-zinc-500">
          {summary.hasPassword
            ? "Changing it signs you out everywhere, including here."
            : "You signed up with GitHub, so this account has no password yet. Set one to also sign in with your email. You will be signed out everywhere afterwards."}
        </p>
        <ChangePasswordForm hasPassword={summary.hasPassword} />
      </section>

      <section
        aria-labelledby="export-title"
        className="mt-8 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800"
      >
        <h2 id="export-title" className="font-medium">
          Download my data
        </h2>
        <p className="mt-1 mb-4 text-sm text-zinc-500">
          A JSON file with your profile, applications and their history, analyses, CVs, reminders,
          GitHub snapshot and a log of when you used AI features. Passwords and sign-in tokens are never included.
        </p>
        <a
          href="/api/export"
          download
          className={buttonVariants({ variant: "outline" })}
        >
          Download my data (JSON)
        </a>
      </section>

      <section className="mt-8 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
        <h2 id="github-title" tabIndex={-1} className="font-medium outline-none">
          GitHub
        </h2>
        <GithubLive />
        <Suspense fallback={null}>
          <GithubLinkNotice />
        </Suspense>
        <p className="mt-1 text-sm text-zinc-500">
          Connect GitHub so Patheo can learn your languages and tools from your
          public repositories.
        </p>
        <p className="mt-1 text-sm text-zinc-500">
          Patheo reads only your public, non-fork repositories and never changes anything on GitHub.
        </p>
        <div className="mt-4 space-y-4">
          {github.linked ? (
            <>
              <p className="text-sm">
                <span className="rounded-md bg-emerald-500/15 px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  Connected
                </span>{" "}
                as <strong>{github.login ?? "your GitHub account"}</strong>
              </p>
              <p className="text-sm text-zinc-500">
                Last fetched:{" "}
                {github.fetchedAt ? formatDayFull(dayIn(timeZone, github.fetchedAt)) : "never"}
              </p>
              <RefreshGithub />
              <p className="text-sm">
                <Link href="/profile/github" className="underline underline-offset-2">
                  Review and import
                </Link>
              </p>
              {github.disconnectBlocked ? (
                <p className="text-sm text-zinc-500">
                  GitHub is your only way to sign in, so it can&apos;t be disconnected yet.{" "}
                  <Link href="#account-title" className="underline underline-offset-2">
                    Set a password
                  </Link>{" "}
                  first.
                </p>
              ) : (
                <>
                  <DisconnectGithub />
                  <p className="text-sm text-zinc-500">
                    This removes Patheo&apos;s access here; to revoke the authorisation on GitHub too,
                    use{" "}
                    <a
                      href="https://github.com/settings/applications"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline underline-offset-2"
                    >
                      github.com/settings/applications
                    </a>
                    .
                  </p>
                </>
              )}
            </>
          ) : github.available ? (
            <form
              action={async () => {
                "use server";
                await signIn("github", { redirectTo: "/settings" });
              }}
            >
              <button className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
                Connect GitHub
              </button>
            </form>
          ) : (
            <p className="text-sm text-zinc-500">
              GitHub sign-in is not configured on this server yet.
            </p>
          )}
        </div>
      </section>

      <section
        aria-labelledby="danger-title"
        className="mt-8 rounded-xl border border-destructive/40 p-5"
      >
        <h2 id="danger-title" className="font-medium text-destructive">
          Delete account
        </h2>
        <p className="mt-1 mb-4 text-sm text-zinc-500">
          Permanently removes your account and everything in it. Download your data first if you
          want a copy.
        </p>
        <DeleteAccount email={summary.email} name={summary.name} hasPassword={summary.hasPassword} />
      </section>
    </PageContainer>
  );
}
