import Link from "next/link";
import { Suspense } from "react";
import { githubEnabled } from "@/auth";
import { GithubButton } from "../_components/github-button";
import { SignedOutNotice } from "../_components/signed-out-notice";
import { LoginForm } from "../_components/login-form";

export const metadata = { title: "Sign in · Patheo" };

export default function LoginPage() {
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold">Sign in</h2>
      <Suspense fallback={null}>
        <SignedOutNotice />
      </Suspense>
      <LoginForm />
      {githubEnabled && (
        <>
          <div className="flex items-center gap-3 text-xs text-zinc-500">
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
            or
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
          </div>
          <GithubButton />
        </>
      )}
      <p className="text-center text-sm text-zinc-500">
        New here?{" "}
        <Link href="/register" className="font-medium text-amber-600 hover:underline dark:text-amber-400">
          Create an account
        </Link>
      </p>
    </div>
  );
}
