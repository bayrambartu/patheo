"use client";

import { Button } from "@/components/ui/button";
import { announceReminder } from "./reminder-live";

type Props = {
  /** The existing server action (FormData with id, and done for set-done). */
  action: (formData: FormData) => Promise<{ ok?: boolean; error?: string } | undefined | void>;
  id: string;
  /** Only for set-done: "1" marks done, "0" reopens. */
  done?: "0" | "1";
  label: string;
  ariaLabel: string;
  variant: "outline" | "ghost";
  announce: string;
  /** Element id of the section heading that takes focus afterwards. */
  headingId: string;
};

/** A reminder action button. Afterwards it announces the result and moves focus to the section heading (the item may be gone). */
export function ReminderButton({ action, id, done, label, ariaLabel, variant, announce, headingId }: Props) {
  return (
    <form
      action={async (fd) => {
        const res = await action(fd);
        if (res && res.error) {
          // Nothing changed: show the error and leave focus on this button.
          announceReminder(res.error, true);
          return;
        }
        announceReminder(announce);
        requestAnimationFrame(() => document.getElementById(headingId)?.focus());
      }}
    >
      <input type="hidden" name="id" value={id} />
      {done && <input type="hidden" name="done" value={done} />}
      <Button type="submit" variant={variant} size="sm" aria-label={ariaLabel}>
        {label}
      </Button>
    </form>
  );
}
