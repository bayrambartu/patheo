import { and, eq } from "drizzle-orm";
import { githubEnabled, signIn } from "@/auth";
import { db } from "@/db";
import { accounts } from "@/db/schema";
import { getSession } from "@/lib/session";

export const metadata = { title: "Settings · Patheo" };

export default async function SettingsPage() {
  const session = await getSession();
  const userId = session!.user.id;

  const github = await db.query.accounts.findFirst({
    where: and(eq(accounts.userId, userId), eq(accounts.provider, "github")),
    columns: { providerAccountId: true },
  });

  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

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
    </div>
  );
}
