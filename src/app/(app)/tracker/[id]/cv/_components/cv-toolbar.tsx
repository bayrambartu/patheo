"use client";

import { Check, Download, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { approveCvAction, deleteCvAction, rewordCvAction } from "../actions";
import { CvError } from "./cv-error";
import { markDeleted, useCvAction } from "./use-cv-action";

type Confirm = "approve" | "delete" | null;

export function CvToolbar({
  cvId,
  applicationId,
  locale,
  status,
  rewordAvailable,
}: {
  cvId: string;
  applicationId: string;
  locale: string;
  status: "draft" | "approved";
  rewordAvailable: boolean;
}) {
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [message, setMessage] = useState("");
  const { pending, error, run: rawRun, clearError } = useCvAction();
  const approveRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const downloadRef = useRef<HTMLAnchorElement>(null);
  const justApproved = useRef(false);
  const returnTo = useRef<"approve" | "delete" | null>(null);
  const run: typeof rawRun = (fn, onDone) => {
    if (pending) return;
    setMessage("");
    rawRun(fn, onDone);
  };
  function cancelConfirm() {
    returnTo.current = confirm;
    setConfirm(null);
  }
  useEffect(() => {
    if (confirm !== null || !returnTo.current) return;
    (returnTo.current === "approve" ? approveRef : deleteRef).current?.focus();
    returnTo.current = null;
  }, [confirm]);
  const draft = status === "draft";
  useEffect(() => {
    if (status === "approved" && justApproved.current) {
      justApproved.current = false;
      downloadRef.current?.focus();
    }
  }, [status]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {draft && (
          <Button
            variant="outline"
            size="sm"
            disabled={!rewordAvailable}
            aria-disabled={pending || undefined}
            aria-describedby={rewordAvailable ? undefined : "reword-reason"}
            onClick={() =>
              run(() => rewordCvAction(cvId), () => setMessage("Rewording finished. Entries marked Reworded changed; check any warnings."))
            }
          >
            <Sparkles />
            Reword for this job
          </Button>
        )}
        {draft && (
          <Button
            ref={approveRef}
            size="sm"
            disabled={pending}
            onClick={() => {
              clearError();
              setConfirm("approve");
            }}
          >
            <Check />
            Approve
          </Button>
        )}
        {!draft && (
          <a
            ref={downloadRef}
            href={`/api/cv/${cvId}/pdf`}
            download
            className={buttonVariants({ size: "sm" })}
          >
            <Download />
            Download PDF
          </a>
        )}
        <Button
          ref={deleteRef}
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={() => {
            clearError();
            setConfirm("delete");
          }}
        >
          <Trash2 />
          Delete
        </Button>
      </div>

      {draft && !rewordAvailable && (
        <p id="reword-reason" className="text-sm text-muted-foreground">
          Rewording needs the AI key, which isn&apos;t set up yet. Your original wording is used.
        </p>
      )}

      {confirm === "approve" && (
        <div role="group" aria-label="Confirm approval" className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
          <span className="text-sm">Approving freezes this CV: you can no longer edit it. Approve?</span>
          <Button
            size="sm"
            aria-disabled={pending || undefined}
            onClick={() =>
              run(() => approveCvAction(cvId), () => {
                justApproved.current = true;
                setConfirm(null);
                setMessage("CV approved.");
              })
            }
          >
            Yes, approve
          </Button>
          <Button variant="ghost" size="sm" onClick={cancelConfirm}>
            Keep editing
          </Button>
        </div>
      )}
      {confirm === "delete" && (
        <div role="group" aria-label="Confirm delete" className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
          <span className="text-sm">Delete this CV?{!draft && " You will need to create a new one."}</span>
          <Button
            variant="destructive"
            size="sm"
            aria-disabled={pending || undefined}
            onClick={() =>
              run(() => deleteCvAction(cvId), () => {
                markDeleted(applicationId, locale);
                setConfirm(null);
              })
            }
          >
            Yes, delete
          </Button>
          <Button variant="ghost" size="sm" onClick={cancelConfirm}>
            Keep
          </Button>
        </div>
      )}

      <CvError message={error} />
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {message}
      </p>
    </div>
  );
}
