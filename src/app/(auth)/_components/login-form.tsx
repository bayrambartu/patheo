"use client";

import { useActionState } from "react";
import { loginAction } from "../actions";
import { Field, FormError, SubmitButton } from "./auth-ui";

export function LoginForm() {
  const [state, action] = useActionState(loginAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Email" name="email" type="email" autoComplete="email" />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
      />
      <FormError message={state?.error} />
      <SubmitButton>Sign in</SubmitButton>
    </form>
  );
}
