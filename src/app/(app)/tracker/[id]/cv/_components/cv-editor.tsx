"use client";

import { ArrowDown, ArrowUp, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  CV_SECTIONS,
  CV_SECTION_LABELS,
  LIST_SECTIONS,
  MAX_CV_TEXT_CHARS,
  type CvItem,
} from "@/lib/cv";
import type { Locale } from "@/lib/profile-items";
import { editCvItemAction, moveCvItemAction, toggleCvItemAction } from "../actions";
import { CvError } from "./cv-error";
import { useCvAction } from "./use-cv-action";

type Run = (
  fn: () => Promise<{ ok: true } | { error: string }>,
  focusIds: string[] | null,
  onDone?: () => void,
) => void;

export function CvEditor({ cvId, locale, items }: { cvId: string; locale: Locale; items: CvItem[] }) {
  const { pending, error, run: rawRun } = useCvAction();
  // After a change the list re-renders and may move or remount the control the
  // user just used; put focus back on it (or the first of these ids that exists
  // and is enabled) once the update has landed.
  const focusTargets = useRef<string[] | null>(null);

  useEffect(() => {
    if (pending || !focusTargets.current) return;
    for (const id of focusTargets.current) {
      const el = document.getElementById(id) as HTMLButtonElement | HTMLInputElement | null;
      if (el && !el.disabled) {
        el.focus();
        break;
      }
    }
    focusTargets.current = null;
  });

  const run: Run = (fn, focusIds, onDone) => {
    if (pending) return;
    focusTargets.current = focusIds;
    rawRun(fn, onDone);
  };

  return (
    <div className="space-y-5">
      <CvError message={error} />
      {CV_SECTIONS.map((section) => {
        const inSection = items.filter((i) => i.type === section).sort((a, b) => a.order - b.order);
        if (inSection.length === 0) return null;
        const headingId = `cv-section-${section}`;
        return (
          <section key={section} aria-labelledby={headingId}>
            <h3 id={headingId} className="mb-2 text-sm font-semibold">
              {CV_SECTION_LABELS[locale][section]}
            </h3>
            <ul className="space-y-2">
              {inSection.map((item, idx) => (
                <EditorRow
                  key={item.profileItemId}
                  cvId={cvId}
                  item={item}
                  first={idx === 0}
                  last={idx === inSection.length - 1}
                  pending={pending}
                  run={run}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function EditorRow({
  cvId,
  item,
  first,
  last,
  pending,
  run,
}: {
  cvId: string;
  item: CvItem;
  first: boolean;
  last: boolean;
  pending: boolean;
  run: Run;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef(false);
  const label = item.organization ? `${item.title}, ${item.organization}` : item.title;
  const editId = `cv-edit-${item.profileItemId}`;
  const upId = `cv-up-${item.profileItemId}`;
  const downId = `cv-down-${item.profileItemId}`;

  useEffect(() => {
    if (editing) textRef.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      document.getElementById(editId)?.focus();
    }
  }, [editing, editId]);

  function closeEditor() {
    returnFocus.current = true;
    setEditing(false);
  }
  const listType = LIST_SECTIONS.includes(item.type);
  const checkId = `cv-include-${item.profileItemId}`;
  const textId = `cv-text-${item.profileItemId}`;

  return (
    <li className={`rounded-lg border p-3 ${item.included ? "" : "bg-muted/40"}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            id={checkId}
            type="checkbox"
            className="size-5 shrink-0 accent-primary aria-disabled:opacity-50"
            checked={item.included}
            aria-disabled={pending || undefined}
            onChange={(e) =>
              run(() => toggleCvItemAction(cvId, item.profileItemId, e.target.checked), [checkId])
            }
          />
          <label htmlFor={checkId} className="min-w-0 text-sm font-medium break-words">
            {item.title}
            {item.organization && (
              <span className="font-normal text-muted-foreground"> · {item.organization}</span>
            )}
            <span className="sr-only">{item.included ? " (included)" : " (not included)"}</span>
          </label>
          {!item.included && <Badge variant="outline">Left out</Badge>}
          {item.origin === "user" && <Badge variant="secondary">Your edit</Badge>}
          {item.origin === "model" && <Badge variant="secondary">Reworded</Badge>}
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            id={upId}
            disabled={first}
            aria-disabled={pending || undefined}
            aria-label={`Move up: ${label}`}
            onClick={() => run(() => moveCvItemAction(cvId, item.profileItemId, "up"), [upId, downId])}
          >
            <ArrowUp />
          </Button>
          <Button
            variant="outline"
            size="icon"
            id={downId}
            disabled={last}
            aria-disabled={pending || undefined}
            aria-label={`Move down: ${label}`}
            onClick={() => run(() => moveCvItemAction(cvId, item.profileItemId, "down"), [downId, upId])}
          >
            <ArrowDown />
          </Button>
          {!listType && !editing && (
            <Button
              variant="outline"
              size="sm"
              id={editId}
              aria-disabled={pending || undefined}
              aria-label={`Edit text: ${label}`}
              onClick={() => {
                if (pending) return;
                setDraft(item.text);
                setEditing(true);
              }}
            >
              <Pencil />
              Edit text
            </Button>
          )}
        </div>
      </div>

      {item.flagged.length > 0 && (
        <p className="mt-2 rounded-md border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          <strong>Warning:</strong> A suggested rewrite added details that aren&apos;t in your profile (
          {item.flagged.join(", ")}), so your original wording was kept.
        </p>
      )}

      {!listType && !editing && item.text && (
        <p className="mt-2 line-clamp-3 text-sm whitespace-pre-line text-muted-foreground">{item.text}</p>
      )}

      {editing && (
        <div className="mt-3 space-y-2">
          <label htmlFor={textId} className="text-sm font-medium">
            Text for {label}
          </label>
          <Textarea
            id={textId}
            ref={textRef}
            value={draft}
            maxLength={MAX_CV_TEXT_CHARS}
            rows={5}
            onChange={(e) => setDraft(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            One line per bullet. {draft.length} / {MAX_CV_TEXT_CHARS}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              aria-disabled={pending || undefined}
              onClick={() => {
                if (draft === item.text) return closeEditor();
                run(() => editCvItemAction(cvId, item.profileItemId, draft), null, closeEditor);
              }}
            >
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={closeEditor}>
              Cancel
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-disabled={pending || undefined}
              onClick={() => run(() => editCvItemAction(cvId, item.profileItemId, null), null, closeEditor)}
            >
              Use my profile wording
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
