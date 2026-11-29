"use client";

import { useEffect, useRef } from "react";
import { deleteFocus } from "./use-cv-action";

/** The no-CV heading. Takes focus only right after the user deleted a CV here. */
export function NoCvHeading({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!deleteFocus.pending) return;
    deleteFocus.pending = false;
    ref.current?.focus();
  }, []);
  return (
    <h2 id="no-cv" ref={ref} tabIndex={-1} className="font-semibold outline-none">
      {children}
    </h2>
  );
}
