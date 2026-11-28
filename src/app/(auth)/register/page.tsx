import Link from "next/link";
import { githubEnabled } from "@/auth";
import { GithubButton } from "../_components/github-button";
import { RegisterForm } from "../_components/register-form";

export const metadata = { title: "Create account · Patheo" };

export default function RegisterPage() {
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold">Create your account</h2>
      <RegisterForm />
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
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-amber-600 hover:underline dark:text-amber-400">
          Sign in
        </Link>
      </p>
    </div>
  );
}
