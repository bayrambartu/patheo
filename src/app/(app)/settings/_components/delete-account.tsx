"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { isDeleteConfirmed } from "@/lib/account";
import { Input } from "@/components/ui/input";
import { ErrorMessage, FormField } from "../../profile/_components/form-bits";
import { deleteAccountAction } from "../actions";

export function DeleteAccount({
  email,
  name,
  hasPassword,
}: {
  email: string | null;
  name: string | null;
  hasPassword: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(deleteAccountAction, undefined);
  const [typed, setTyped] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useRef(false);
  const matches = isDeleteConfirmed(typed, { email, name });

  useEffect(() => {
    if (open) inputRef.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      document.getElementById("delete-account-open")?.focus();
    }
  }, [open]);

  if (!open) {
    return (
      <Button id="delete-account-open" variant="destructive" onClick={() => setOpen(true)}>
        Delete my account…
      </Button>
    );
  }

  return (
    <form action={action} className="space-y-4 rounded-lg border border-destructive/40 p-4">
      <p className="text-sm">
        This is permanent. Your profile, applications, CVs, reminders and every other record are
        deleted and cannot be recovered.
      </p>
      <FormField label={email ? `Type ${email} to confirm` : name ? `Type ${name} or DELETE to confirm` : "Type DELETE to confirm"} htmlFor="confirmEmail">
        <Input
          id="confirmEmail"
          ref={inputRef}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          name="confirmEmail"
          type="text"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          required
        />
      </FormField>
      {hasPassword && (
        <FormField label="Your password" htmlFor="deletePassword">
          <Input
            id="deletePassword"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </FormField>
      )}
      <ErrorMessage message={state?.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive" disabled={!matches || pending}>
          {pending ? "Deleting…" : "Delete my account permanently"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            returnFocus.current = true;
            setOpen(false);
            setTyped("");
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
