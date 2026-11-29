"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorMessage, SubmitButton } from "../../profile/_components/form-bits";
import { announceGithub } from "./github-live";
import { disconnectGithubAction, refreshGithubAction } from "../actions";

export function RefreshGithub({
  hideReviewLink = false,
  focusId,
}: {
  /** On the review page the "Review and import" self-link is pointless. */
  hideReviewLink?: boolean;
  /** Element id that takes focus once a fetch succeeds (the list appears there). */
  focusId?: string;
}) {
  const [state, action] = useActionState(refreshGithubAction, undefined);
  useEffect(() => {
    if (!state?.ok || !focusId) return;
    const t = requestAnimationFrame(() => document.getElementById(focusId)?.focus());
    return () => cancelAnimationFrame(t);
  }, [state, focusId]);
  return (
    <form action={action} className="space-y-2">
      <SubmitButton pendingLabel="Fetching…">Fetch my repositories</SubmitButton>
      <ErrorMessage message={state?.error} />
      {state?.ok && (
        <p role="status" className="text-sm text-zinc-500">
          {state.message ?? "Repositories fetched."}
          {!hideReviewLink && (
            <>
              {" "}
              <Link href="/profile/github" className="underline underline-offset-2">
                Review and import
              </Link>
            </>
          )}
        </p>
      )}
    </form>
  );
}

export function DisconnectGithub() {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  return (
    <div className="space-y-2">
      {!confirming ? (
        <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
          Disconnect GitHub
        </Button>
      ) : (
        <form
          action={async (fd) => {
            setPending(true);
            setError(undefined);
            const res = await disconnectGithubAction(undefined, fd);
            setPending(false);
            if (res?.error) {
              setError(res.error);
              return;
            }
            // This component is about to unmount (the section switches to "not connected"),
            // so announce through the page's stable live region and move focus to the heading.
            announceGithub("GitHub disconnected. Imported entries stay on your profile.");
            requestAnimationFrame(() => document.getElementById("github-title")?.focus());
          }}
          className="space-y-2 rounded-lg border p-3"
        >
          <p className="text-sm">
            Disconnect GitHub? Entries you already imported stay on your profile.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" size="sm" aria-disabled={pending || undefined}>
              {pending ? "Disconnecting…" : "Yes, disconnect"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Keep connected
            </Button>
          </div>
        </form>
      )}
      <ErrorMessage message={error} />
    </div>
  );
}
