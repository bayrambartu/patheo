"use client";

import { useActionState, useEffect, useRef } from "react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useToday } from "@/lib/use-today";
import { EVENT_LABELS, NOTE_EVENT_TYPES } from "@/lib/tracker";
import { ErrorMessage, FormField, SubmitButton } from "../../profile/_components/form-bits";
import { addNoteAction } from "../actions";

export function NoteForm({ id }: { id: string }) {
  const [state, action] = useActionState(addNoteAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const today = useToday();

  // Clear the text after a successful add so the next one starts fresh.
  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="What are you adding?" htmlFor="note-type">
          <NativeSelect id="note-type" name="type" defaultValue="note">
            {NOTE_EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {EVENT_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Date" htmlFor="note-date">
          <Input key={today} id="note-date" name="date" type="date" defaultValue={today} />
        </FormField>
      </div>
      <FormField label="Details" htmlFor="note-text">
        <Textarea
          id="note-text"
          name="note"
          required
          rows={3}
          maxLength={2000}
          placeholder="What was said or asked, who you spoke to, how it felt…"
        />
      </FormField>
      <ErrorMessage message={state?.error} />
      <SubmitButton pendingLabel="Adding…">Add to timeline</SubmitButton>
    </form>
  );
}
