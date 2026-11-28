import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";

// Signed-in users have no business on the login/register pages. Kept in its own
// Suspense boundary so the form itself stays part of the static shell.
async function RedirectIfSignedIn() {
  const session = await getSession();
  if (session?.user) redirect("/tracker");
  return null;
}

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <Suspense fallback={null}>
        <RedirectIfSignedIn />
      </Suspense>
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight">
            Patheo
            <span className="ml-2 rounded-md bg-amber-500/15 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              Beta
            </span>
          </h1>
          <p className="mt-2 text-sm text-zinc-500">
            Track every application. Tailor every CV.
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          {children}
        </div>
      </div>
    </main>
  );
}
