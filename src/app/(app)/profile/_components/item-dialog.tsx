"use client";

import { Plus } from "lucide-react";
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
import { ErrorMessage, FormField, SubmitButton } from "./form-bits";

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
  const [state, action] = useActionState(saveItemAction, undefined);
  const [isCurrent, setIsCurrent] = useState(item?.isCurrent ?? false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);

  const month = (d: string | null | undefined) => (d ? d.slice(0, 7) : "");

  return (
    <form action={action} className="space-y-4">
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

      <DialogFooter className="items-center sm:justify-between">
        {item ? (
          confirmDelete ? (
            <div className="flex items-center gap-2">
              <Button
                type="submit"
                variant="destructive"
                formAction={deleteItemAction}
                formNoValidate
              >
                Yes, delete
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
        <SubmitButton>{item ? "Save changes" : "Add"}</SubmitButton>
      </DialogFooter>
    </form>
  );
}
