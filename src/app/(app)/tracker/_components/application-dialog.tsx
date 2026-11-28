"use client";

import { Pencil, Plus } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useToday } from "@/lib/use-today";
import {
  APPLICATION_STATUSES,
  SOURCE_SUGGESTIONS,
  STATUS_LABELS,
  type ApplicationStatus,
} from "@/lib/tracker";
import { createApplicationAction, updateApplicationAction } from "../actions";
import { ErrorMessage, FormField, SubmitButton } from "../../profile/_components/form-bits";

export type EditableApplication = {
  id: string;
  company: string;
  role: string;
  jobUrl: string | null;
  source: string;
  status: ApplicationStatus;
  appliedAt: string | null;
  postingText: string | null;
};

/** "Log application" when `application` is absent, "Edit" when present. */
export function ApplicationDialog({ application }: { application?: EditableApplication }) {
  const [open, setOpen] = useState(false);
  const editing = Boolean(application);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          editing ? (
            <Button variant="outline" size="sm">
              <Pencil />
              Edit
            </Button>
          ) : (
            <Button>
              <Plus />
              Log application
            </Button>
          )
        }
      />
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit application" : "Log an application"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Changes to the job posting are used the next time it is analysed."
              : "Save a job you are considering, or log one you already sent."}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form resets every time. */}
        <ApplicationForm application={application} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ApplicationForm({
  application,
  onDone,
}: {
  application?: EditableApplication;
  onDone: () => void;
}) {
  const editing = Boolean(application);
  const [state, action] = useActionState(
    editing ? updateApplicationAction : createApplicationAction,
    undefined,
  );
  const [status, setStatus] = useState<ApplicationStatus>(application?.status ?? "applied");
  const today = useToday();

  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);

  // New applications default to today; edits keep their date. Saved jobs have none.
  const showDate = editing ? application!.status !== "saved" : status !== "saved";

  return (
    <form action={action} className="space-y-4">
      {application && <input type="hidden" name="id" value={application.id} />}

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Company" htmlFor="company">
          <Input
            id="company"
            name="company"
            required
            maxLength={120}
            placeholder="Acme Inc."
            defaultValue={application?.company ?? ""}
          />
        </FormField>
        <FormField label="Role" htmlFor="role">
          <Input
            id="role"
            name="role"
            required
            maxLength={120}
            placeholder="Backend Engineer"
            defaultValue={application?.role ?? ""}
          />
        </FormField>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {!editing && (
          <FormField label="Status" htmlFor="status">
            <NativeSelect
              id="status"
              name="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ApplicationStatus)}
            >
              {APPLICATION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        )}
        {showDate && (
          <FormField label="Date applied" htmlFor="appliedAt">
            <Input
              // re-applies the default once the viewer's local date is known
              key={editing ? "edit" : today}
              id="appliedAt"
              name="appliedAt"
              type="date"
              defaultValue={application?.appliedAt ?? today}
            />
          </FormField>
        )}
      </div>

      <FormField label="Job link (optional)" htmlFor="jobUrl">
        <Input
          id="jobUrl"
          name="jobUrl"
          type="url"
          placeholder="https://"
          defaultValue={application?.jobUrl ?? ""}
        />
      </FormField>

      <FormField label="Where did you find it?" htmlFor="source">
        <Input
          id="source"
          name="source"
          list="source-suggestions"
          maxLength={60}
          placeholder="LinkedIn, referral…"
          defaultValue={application?.source && application.source !== "Other" ? application.source : ""}
        />
        <datalist id="source-suggestions">
          {SOURCE_SUGGESTIONS.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </FormField>

      <FormField
        label="Job posting (optional)"
        htmlFor="postingText"
        hint="Paste the full description. Patheo will use it to check your fit and tailor your CV."
      >
        <Textarea
          id="postingText"
          name="postingText"
          rows={6}
          maxLength={20000}
          defaultValue={application?.postingText ?? ""}
        />
      </FormField>

      <ErrorMessage message={state?.error} />
      <DialogFooter>
        <SubmitButton>{editing ? "Save changes" : "Log application"}</SubmitButton>
      </DialogFooter>
    </form>
  );
}
