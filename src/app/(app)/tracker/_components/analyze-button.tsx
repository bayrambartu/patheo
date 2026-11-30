"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { ErrorMessage } from "../../profile/_components/form-bits";
import { analyzeApplicationAction } from "../actions";

function Submit({ label, disabled }: { label: string; disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={disabled || pending}>
      {pending ? "Analyzing…" : label}
    </Button>
  );
}

export function AnalyzeButton({
  id,
  label,
  disabled = false,
}: {
  id: string;
  label: string;
  disabled?: boolean;
}) {
  const [state, action] = useActionState(analyzeApplicationAction, undefined);

  return (
    <form action={action} className="flex flex-col items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <Submit label={label} disabled={disabled} />
      {/* Always mounted so screen readers announce the text when it appears. */}
      <div role="status" aria-live="polite" className="max-w-xs empty:hidden">
        {state?.ok && state.cached && (
          <p className="text-xs text-muted-foreground">
            Already up to date. Nothing changed since the last analysis.
          </p>
        )}
      </div>
      {state?.error && (
        <div className="max-w-xs">
          <ErrorMessage message={state.error} />
        </div>
      )}
    </form>
  );
}
