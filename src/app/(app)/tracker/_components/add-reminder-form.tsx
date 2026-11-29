"use client";

import { useActionState, useEffect, useRef } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MAX_REMINDER_NOTE_CHARS } from "@/lib/reminders";
import { ErrorMessage, FormField, SubmitButton } from "../../profile/_components/form-bits";
import { addReminderAction } from "../actions";

export function AddReminderForm({
  applicationId,
  defaultDay,
}: {
  applicationId: string;
  /** UTC today + 7 days, computed on the server so it agrees with the statuses. */
  defaultDay: string;
}) {
  const [state, action] = useActionState(addReminderAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="applicationId" value={applicationId} />
      <FormField label="Remind me on" htmlFor="reminder-day">
        <Input
          id="reminder-day"
          name="day"
          type="date"
          required
          defaultValue={defaultDay}
        />
      </FormField>
      <FormField label="Reminder note (optional)" htmlFor="reminder-note">
        <Textarea
          id="reminder-note"
          name="note"
          rows={2}
          maxLength={MAX_REMINDER_NOTE_CHARS}
          placeholder="Follow up with the recruiter"
        />
      </FormField>
      <ErrorMessage message={state?.error} />
      <div className="flex items-center gap-3">
        <SubmitButton pendingLabel="Adding…">Add reminder</SubmitButton>
        {state?.ok && (
          <span role="status" className="text-sm text-muted-foreground">
            Reminder added
          </span>
        )}
      </div>
    </form>
  );
}
