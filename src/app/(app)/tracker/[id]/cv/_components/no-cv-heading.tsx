"use client";

import { useEffect, useRef } from "react";
import { consumeDeleted } from "./use-cv-action";

/** The no-CV heading. Takes focus only right after the user deleted a CV here. */
export function NoCvHeading({
  applicationId,
  locale,
  children,
}: {
  applicationId: string;
  locale: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (consumeDeleted(applicationId, locale)) ref.current?.focus();
  }, [applicationId, locale]);
  return (
    <h2 id="no-cv" ref={ref} tabIndex={-1} className="font-semibold outline-none">
      {children}
    </h2>
  );
}
