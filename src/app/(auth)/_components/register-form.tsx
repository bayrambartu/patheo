"use client";

import { useActionState } from "react";
import { registerAction } from "../actions";
import { Field, FormError, SubmitButton } from "./auth-ui";

export function RegisterForm() {
  const [state, action] = useActionState(registerAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Name" name="name" autoComplete="name" />
      <Field label="Email" name="email" type="email" autoComplete="email" />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={8}
      />
      <FormError message={state?.error} />
      <SubmitButton>Create account</SubmitButton>
    </form>
  );
}
