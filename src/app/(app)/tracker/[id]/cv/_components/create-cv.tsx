"use client";

import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/profile-items";
import { createCvDraftAction } from "../actions";
import { CvError } from "./cv-error";
import { useCvAction } from "./use-cv-action";

export function CreateCv({ applicationId, locale }: { applicationId: string; locale: Locale }) {
  const { pending, error, run } = useCvAction();
  return (
    <div className="space-y-3">
      <Button onClick={() => run(() => createCvDraftAction(applicationId, locale))} disabled={pending}>
        {pending ? "Creating…" : "Create CV"}
      </Button>
      <CvError message={error} />
    </div>
  );
}
