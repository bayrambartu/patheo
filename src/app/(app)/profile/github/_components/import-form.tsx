"use client";

import { useActionState, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import type { GithubProposal } from "@/lib/github";
import { ErrorMessage, SubmitButton } from "../../_components/form-bits";
import { importGithubAction } from "../../../settings/actions";

type Project = Extract<GithubProposal, { kind: "project" }>;
type Skill = Extract<GithubProposal, { kind: "skill" }>;

const month = (d: string) =>
  new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

function dates(p: Project) {
  if (!p.startDate && !p.endDate && !p.isCurrent) return null;
  const start = p.startDate ? month(p.startDate) : "";
  const end = p.isCurrent ? "Present" : p.endDate ? month(p.endDate) : "";
  return [start, end].filter(Boolean).join(" – ");
}

export function ImportForm({
  proposals,
  snapshotAt,
}: {
  proposals: GithubProposal[];
  /** ISO time of the snapshot these proposals were built from; the server refuses a stale review. */
  snapshotAt: string;
}) {
  const uid = useId();
  const [state, action] = useActionState(importGithubAction, undefined);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const projects = proposals.filter((p): p is Project => p.kind === "project");
  const skills = proposals.filter((p): p is Skill => p.kind === "skill");
  const selectable = proposals.filter((p) => !p.alreadyInProfile);
  const selectedCount = selectable.filter((p) => checked[p.key]).length;

  const setAll = (value: boolean) =>
    setChecked(Object.fromEntries(selectable.map((p) => [p.key, value])));

  return (
    <form action={action} className="space-y-8">
      <input type="hidden" name="snapshotAt" value={snapshotAt} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" onClick={() => setAll(true)} className="underline underline-offset-2">
          Select all
        </button>
        <span aria-hidden>·</span>
        <button type="button" onClick={() => setAll(false)} className="underline underline-offset-2">
          Select none
        </button>
        <span aria-live="polite" className="text-muted-foreground">
          {selectedCount} selected
        </span>
      </div>

      <fieldset className="space-y-3">
        <legend id="github-projects" tabIndex={-1} className="mb-2 text-base font-semibold outline-none">
          Projects
        </legend>
        <p className="text-sm text-muted-foreground">
          Imported entries are marked as written in English; change the language on your profile if
          the description is in Turkish.
        </p>
        {projects.length === 0 && (
          <p className="text-sm text-muted-foreground">No public, non-fork repositories found.</p>
        )}
        {projects.map((p, i) => {
          const id = `${uid}-p${i}`;
          const descId = `${id}-desc`;
          const datesId = `${id}-dates`;
          const skillsId = `${id}-skills`;
          const done = p.alreadyInProfile;
          const range = dates(p);
          return (
            <div key={p.key} className="flex gap-3 rounded-lg border p-3">
              <input
                id={id}
                type="checkbox"
                name="key"
                value={p.key}
                className="mt-1 size-5 shrink-0 accent-primary"
                disabled={done}
                aria-describedby={[descId, range ? datesId : null, p.skills.length > 0 ? skillsId : null]
                  .filter(Boolean)
                  .join(" ")}
                checked={!done && Boolean(checked[p.key])}
                onChange={(e) => setChecked((c) => ({ ...c, [p.key]: e.target.checked }))}
              />
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <label htmlFor={id} className="block font-medium [overflow-wrap:anywhere]">
                  {p.title}
                  {done && <span className="ml-1 font-normal text-muted-foreground">{" "}Already in your profile</span>}
                </label>
                <p id={descId} className="[overflow-wrap:anywhere] text-muted-foreground">
                  {p.description ?? "No description on GitHub"}
                </p>
                {range && (
                  <p id={datesId} className="text-muted-foreground">
                    {range}
                  </p>
                )}
                {p.skills.length > 0 && (
                  <ul id={skillsId} className="flex flex-wrap gap-1.5" aria-label={`Skills for ${p.title}`}>
                    {p.skills.map((s) => (
                      <li key={s}>
                        <Badge variant="outline" className="h-auto whitespace-normal [overflow-wrap:anywhere]">
                          {s}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
                <a
                  href={p.evidenceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block underline underline-offset-2 [overflow-wrap:anywhere]"
                >
                  View {p.title} on GitHub (opens in a new tab)
                </a>
              </div>
            </div>
          );
        })}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-2 text-base font-semibold">Skills (languages)</legend>
        <p className="text-sm text-muted-foreground">
          Imported without a level; you can set one on your profile.
        </p>
        {skills.length === 0 && (
          <p className="text-sm text-muted-foreground">No languages found.</p>
        )}
        {skills.map((p, i) => {
          const id = `${uid}-s${i}`;
          const done = p.alreadyInProfile;
          return (
            <div key={p.key} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
              <input
                id={id}
                type="checkbox"
                name="key"
                value={p.key}
                className="size-5 shrink-0 accent-primary"
                disabled={done}
                checked={!done && Boolean(checked[p.key])}
                onChange={(e) => setChecked((c) => ({ ...c, [p.key]: e.target.checked }))}
              />
              <label htmlFor={id} className="min-w-0 flex-1 text-sm font-medium">
                {p.title}
                <span className="ml-1 font-normal text-muted-foreground">
                  {" "}
                  {Math.round(p.share * 100)}% of your public code
                </span>
                {done && <span className="ml-1 font-normal text-muted-foreground">{" "}Already in your profile</span>}
              </label>
            </div>
          );
        })}
      </fieldset>

      <ErrorMessage message={state?.error} />
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pendingLabel="Adding…">Add selected to profile</SubmitButton>
        {state?.ok && (
          <span role="status" className="text-sm text-muted-foreground">
            Added to your profile. You can edit or delete them there.
          </span>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Imported entries are ordinary profile entries: edit or delete them on your profile like any
        other.
      </p>
    </form>
  );
}
