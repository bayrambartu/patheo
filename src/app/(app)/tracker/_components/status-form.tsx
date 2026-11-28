"use client";

import { useActionState } from "react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useToday } from "@/lib/use-today";
import { APPLICATION_STATUSES, STATUS_LABELS, type ApplicationStatus } from "@/lib/tracker";
import { ErrorMessage, FormField, SubmitButton } from "../../profile/_components/form-bits";
import { changeStatusAction } from "../actions";

/** The page gives this a `key` of the current status, so it resets after every change. */
export function StatusForm({ id, current }: { id: string; current: ApplicationStatus }) {
  const [state, action] = useActionState(changeStatusAction, undefined);
  const today = useToday();

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="New status" htmlFor="status">
          <NativeSelect id="status" name="status" defaultValue={current}>
            {APPLICATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
                {s === current ? " (current)" : ""}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Date" htmlFor="status-date">
          <Input key={today} id="status-date" name="date" type="date" defaultValue={today} />
        </FormField>
      </div>
      <FormField label="Note (optional)" htmlFor="status-note">
        <Input
          id="status-note"
          name="note"
          maxLength={2000}
          placeholder="e.g. Recruiter called, technical round on Friday"
        />
      </FormField>
      <ErrorMessage message={state?.error} />
      <SubmitButton pendingLabel="Updating…">Update status</SubmitButton>
    </form>
  );
}
