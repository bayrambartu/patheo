"use client";

import { Plus } from "lucide-react";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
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
import {
  ITEM_META,
  LANGUAGE_LEVELS,
  LOCALES,
  LOCALE_LABELS,
  SKILL_LEVELS,
  type ItemType,
  type ItemView,
} from "@/lib/profile-items";
import { deleteItemAction, saveItemAction } from "../actions";
import { ErrorMessage, FormField } from "./form-bits";

type Props = {
  type: ItemType;
  /** Present when editing; absent when adding. */
  item?: ItemView;
  /** What opens the dialog. Defaults to an "Add" button. */
  trigger?: React.ReactElement;
};

export function ItemDialog({ type, item, trigger }: Props) {
  const [open, setOpen] = useState(false);
  const meta = ITEM_META[type];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          trigger ?? (
            <Button variant="outline" size="sm">
              <Plus />
              Add
            </Button>
          )
        }
      />
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {item ? `Edit ${meta.singular}` : `Add ${meta.singular}`}
          </DialogTitle>
          <DialogDescription>
            {item?.source === "github"
              ? "Imported from GitHub. Your edits are kept."
              : "Only add things that are true. Your CVs are built from these entries."}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form state resets every time. */}
        <ItemForm type={type} item={item} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ItemForm({
  type,
  item,
  onDone,
}: {
  type: ItemType;
  item?: ItemView;
  onDone: () => void;
}) {
  const meta = ITEM_META[type];
  const [state, formAction, savePending] = useActionState(saveItemAction, undefined);
  const [deletePending, startDelete] = useTransition();
  const pending = savePending || deletePending;
  const formRef = useRef<HTMLFormElement>(null);
  // The duplicate warning is dropped as soon as the user edits anything, so a
  // later Enter can never confirm a duplicate they did not see.
  const [edits, setEdits] = useState(0);
  const editsRef = useRef(0);
  // How many edits had been made when the latest save was sent. The warning
  // shows only while nothing changed since then: an edit made while the save
  // was pending or after the warning appeared hides it, so "Add anyway" can
  // only ever confirm exactly what was checked and is still on screen.
  const [sentEdits, setSentEdits] = useState(0);
  // Exactly what was sent for the latest save request.
  const lastSent = useRef<FormData | null>(null);
  const [, startSave] = useTransition();

  // Submitting through onSubmit (not the `action` prop) keeps React from
  // resetting the form: typed values and focus stay where they are.
  function submit(extra?: Record<string, string>) {
    const form = formRef.current;
    if (!form || pending) return;
    const fd = new FormData();
    // "Add anyway" resends the copy the warning is about, not what is typed now.
    (extra && lastSent.current ? lastSent.current : new FormData(form)).forEach((v, k) =>
      fd.append(k, v),
    );
    for (const [k, v] of Object.entries(extra ?? {})) fd.set(k, v);
    if (!extra) {
      lastSent.current = new FormData();
      fd.forEach((v, k) => lastSent.current?.append(k, v));
    }
    setSentEdits(editsRef.current);
    startSave(() => formAction(fd));
  }
  function edited() {
    editsRef.current += 1;
    setEdits(editsRef.current);
  }
  function remove() {
    const form = formRef.current;
    if (!form || pending) return;
    const fd = new FormData(form);
    startDelete(async () => {
      await deleteItemAction(fd);
      onDone();
    });
  }
  const [isCurrent, setIsCurrent] = useState(item?.isCurrent ?? false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);

  // Move keyboard focus to the warning's main action when it appears.
  const anywayRef = useRef<HTMLButtonElement>(null);
  const duplicate = edits === sentEdits ? state?.duplicate : undefined;
  useEffect(() => {
    if (duplicate) anywayRef.current?.focus();
  }, [duplicate]);

  const month = (d: string | null | undefined) => (d ? d.slice(0, 7) : "");

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onInput={edited}
      className="space-y-4"
    >
      <input type="hidden" name="type" value={type} />
      {item && <input type="hidden" name="id" value={item.id} />}

      <FormField label={meta.titleLabel} htmlFor="title">
        <Input
          id="title"
          name="title"
          required
          maxLength={120}
          placeholder={meta.titlePlaceholder}
          defaultValue={item?.title ?? ""}
        />
      </FormField>

      {meta.organizationLabel && (
        <FormField label={meta.organizationLabel} htmlFor="organization">
          <Input
            id="organization"
            name="organization"
            maxLength={120}
            placeholder={meta.organizationPlaceholder}
            defaultValue={item?.organization ?? ""}
          />
        </FormField>
      )}

      {meta.level && (
        <FormField label="Level" htmlFor="level">
          <NativeSelect
            id="level"
            name="level"
            required
            defaultValue={item?.level ?? ""}
          >
            <option value="">Select…</option>
            {(meta.level === "skill" ? SKILL_LEVELS : LANGUAGE_LEVELS).map((l) => (
              <option key={l} value={l}>
                {l === "native" ? "Native" : l[0].toUpperCase() + l.slice(1)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      )}

      {meta.dates === "range" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Start" htmlFor="startDate">
              <Input
                id="startDate"
                name="startDate"
                type="month"
                defaultValue={month(item?.startDate)}
              />
            </FormField>
            <FormField label="End" htmlFor="endDate">
              <Input
                id="endDate"
                name="endDate"
                type="month"
                disabled={isCurrent}
                defaultValue={month(item?.endDate)}
              />
            </FormField>
          </div>
          {meta.currentLabel && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="isCurrent"
                checked={isCurrent}
                onChange={(e) => setIsCurrent(e.target.checked)}
                className="size-4 accent-primary"
              />
              {meta.currentLabel}
            </label>
          )}
        </div>
      )}

      {meta.dates === "single" && (
        <FormField label={meta.singleDateLabel ?? "Date"} htmlFor="startDate">
          <Input
            id="startDate"
            name="startDate"
            type="month"
            defaultValue={month(item?.startDate)}
          />
        </FormField>
      )}

      {meta.description && (
        <FormField label="Description" htmlFor="description">
          <Textarea
            id="description"
            name="description"
            rows={4}
            maxLength={2000}
            placeholder={meta.descriptionPlaceholder}
            defaultValue={item?.description ?? ""}
          />
        </FormField>
      )}

      {meta.skillsLabel && (
        <FormField
          label={meta.skillsLabel}
          htmlFor="skills"
          hint="Separate with commas, e.g. TypeScript, PostgreSQL, Docker"
        >
          <Input
            id="skills"
            name="skills"
            defaultValue={item?.skills.join(", ") ?? ""}
          />
        </FormField>
      )}

      {meta.urlLabel && (
        <FormField label={meta.urlLabel} htmlFor="evidenceUrl">
          <Input
            id="evidenceUrl"
            name="evidenceUrl"
            type="url"
            placeholder="https://"
            defaultValue={item?.evidenceUrl ?? ""}
          />
        </FormField>
      )}

      <FormField
        label="Written in"
        htmlFor="locale"
        hint="The language you wrote this entry in. We translate it only when a CV needs it."
      >
        <NativeSelect id="locale" name="locale" defaultValue={item?.locale ?? "en"}>
          {LOCALES.map((l) => (
            <option key={l} value={l}>
              {LOCALE_LABELS[l]}
            </option>
          ))}
        </NativeSelect>
      </FormField>

      <ErrorMessage message={state?.error} />

      {duplicate && (
        <div
          role="status"
          className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <p id="duplicate-msg">
            You already have &ldquo;{duplicate.title}&rdquo; in {duplicate.typeLabel}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              ref={anywayRef}
              type="button"
              size="sm"
              aria-disabled={pending || undefined}
              aria-describedby="duplicate-msg"
              onClick={() => submit({ allowDuplicate: "1" })}
            >
              {item ? "Save anyway" : "Add anyway"}
            </Button>
            <Button type="button" variant="outline" size="sm" aria-disabled={pending || undefined} onClick={() => !pending && onDone()}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <DialogFooter className="items-center sm:justify-between">
        {item ? (
          confirmDelete ? (
            <div className="flex items-center gap-2">
              <Button type="button" variant="destructive" aria-disabled={pending || undefined} onClick={remove}>
                {deletePending ? "Deleting…" : "Yes, delete"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setConfirmDelete(false)}>
                Keep
              </Button>
            </div>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          )
        ) : (
          <span />
        )}
        <Button type="submit" aria-disabled={pending || undefined}>
          {savePending ? "Saving…" : item ? "Save changes" : "Add"}
        </Button>
      </DialogFooter>
    </form>
  );
}
