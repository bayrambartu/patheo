import { and, eq } from "drizzle-orm";
import { githubEnabled, signIn } from "@/auth";
import { db } from "@/db";
import { accounts } from "@/db/schema";
import { redirect } from "next/navigation";
import { getAccountSummary } from "@/lib/account-server";
import { getSession } from "@/lib/session";
import { buttonVariants } from "@/components/ui/button";
import { ChangePasswordForm } from "./_components/change-password-form";
import { DeleteAccount } from "./_components/delete-account";

export const metadata = { title: "Settings · Patheo" };

export default async function SettingsPage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;
  const summary = await getAccountSummary(userId);
  if (!summary) redirect("/login");

  const github = await db.query.accounts.findFirst({
    where: and(eq(accounts.userId, userId), eq(accounts.provider, "github")),
    columns: { providerAccountId: true },
  });

  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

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
        <h2 className="font-medium">GitHub</h2>
        <p className="mt-1 text-sm text-zinc-500">
          Connect GitHub so Patheo can learn your languages and tools from your
          public repositories.
        </p>
        <div className="mt-4">
          {github ? (
            <span className="rounded-md bg-emerald-500/15 px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              Connected
            </span>
          ) : githubEnabled ? (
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
    </div>
  );
}
