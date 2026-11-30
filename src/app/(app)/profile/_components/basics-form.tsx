"use client";

import { useActionState } from "react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  LOCALES,
  LOCALE_LABELS,
  SENIORITIES,
  SENIORITY_LABELS,
  type Locale,
} from "@/lib/profile-items";
import { saveBasicsAction } from "../actions";
import { ErrorMessage, FormField, SubmitButton } from "./form-bits";

export type BasicsValues = {
  targetRole: string | null;
  seniority: string | null;
  yearsOfExperience: number | null;
  defaultCvLocale: Locale;
  phone: string | null;
  location: string | null;
  linkedinUrl: string | null;
  websiteUrl: string | null;
  githubUrl: string | null;
};

export function BasicsForm({ values }: { values: BasicsValues }) {
  const [state, action] = useActionState(saveBasicsAction, undefined);

  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Target role" htmlFor="targetRole">
          <Input
            id="targetRole"
            name="targetRole"
            maxLength={100}
            placeholder="Backend Developer"
            defaultValue={values.targetRole ?? ""}
          />
        </FormField>
        <FormField label="Level" htmlFor="seniority">
          <NativeSelect
            id="seniority"
            name="seniority"
            defaultValue={values.seniority ?? ""}
          >
            <option value="">Select…</option>
            {SENIORITIES.map((s) => (
              <option key={s} value={s}>
                {SENIORITY_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField
          label="Years of experience"
          htmlFor="yearsOfExperience"
          hint="Total professional experience, internships included."
        >
          <Input
            id="yearsOfExperience"
            name="yearsOfExperience"
            type="number"
            inputMode="numeric"
            min={0}
            max={60}
            step={1}
            defaultValue={values.yearsOfExperience ?? ""}
          />
        </FormField>
        <FormField
          label="Default CV language"
          htmlFor="defaultCvLocale"
          hint="You can change it for each application."
        >
          <NativeSelect
            id="defaultCvLocale"
            name="defaultCvLocale"
            defaultValue={values.defaultCvLocale}
          >
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {LOCALE_LABELS[l]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>

      <fieldset className="space-y-4 border-t pt-4">
        <legend className="float-left mb-1 w-full text-sm font-medium">Contact details</legend>
        <p className="clear-both mt-0 text-xs text-muted-foreground">
          These are printed at the top of your CVs. All optional.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Phone" htmlFor="phone">
            <Input id="phone" name="phone" type="tel" maxLength={40} defaultValue={values.phone ?? ""} />
          </FormField>
          <FormField label="Location" htmlFor="location">
            <Input
              id="location"
              name="location"
              maxLength={100}
              placeholder="Istanbul, Türkiye"
              defaultValue={values.location ?? ""}
            />
          </FormField>
          <FormField label="LinkedIn" htmlFor="linkedinUrl">
            <Input id="linkedinUrl" name="linkedinUrl" type="url" maxLength={200} placeholder="https://linkedin.com/in/…" defaultValue={values.linkedinUrl ?? ""} />
          </FormField>
          <FormField label="Website" htmlFor="websiteUrl">
            <Input id="websiteUrl" name="websiteUrl" type="url" maxLength={200} placeholder="https://…" defaultValue={values.websiteUrl ?? ""} />
          </FormField>
          <FormField label="GitHub" htmlFor="githubUrl">
            <Input id="githubUrl" name="githubUrl" type="url" maxLength={200} placeholder="https://github.com/…" defaultValue={values.githubUrl ?? ""} />
          </FormField>
        </div>
      </fieldset>

      <ErrorMessage message={state?.error} />
      <div className="flex items-center gap-3">
        <SubmitButton>Save basics</SubmitButton>
        {state?.ok && (
          <span role="status" className="text-sm text-muted-foreground">
            Saved
          </span>
        )}
      </div>
    </form>
  );
}
