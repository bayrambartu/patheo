"use client";

import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { deleteApplicationAction } from "../actions";

/** Two steps, because it removes the whole timeline too. */
export function DeleteApplication({ id, company }: { id: string; company: string }) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        <Trash2 />
        Delete
      </Button>
    );
  }

  return (
    <form action={deleteApplicationAction} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <span className="text-sm text-muted-foreground">Delete {company} and its history?</span>
      <Button type="submit" variant="destructive" size="sm">
        Yes, delete
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        Keep
      </Button>
    </form>
  );
}
