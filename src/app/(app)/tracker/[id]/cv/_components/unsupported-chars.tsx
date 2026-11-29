const MAX_SHOWN = 20;

function codePoint(ch: string) {
  const cp = ch.codePointAt(0) ?? 0;
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Note about characters the PDF prints as "?". Informational, not an error. */
export function UnsupportedChars({
  chars,
  approved,
}: {
  chars: string[];
  approved: boolean;
}) {
  if (chars.length === 0) return null;
  const shown = chars.slice(0, MAX_SHOWN);
  const more = chars.length - shown.length;
  return (
    <section
      aria-labelledby="unsupported-title"
      className="rounded-lg border border-amber-600/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200"
    >
      <p id="unsupported-title" className="font-semibold">
        Some characters can&apos;t be printed
      </p>
      <p className="mt-1">
        {approved
          ? "This PDF shows \"?\" in place of: "
          : "They will appear as \"?\" in the PDF: "}
      </p>
      <ul className="my-1.5 flex flex-wrap gap-1.5">
        {shown.map((ch) => (
          <li key={ch}>
            <kbd
              className="inline-block min-w-7 rounded border border-current/40 bg-background px-1.5 py-0.5 text-center font-sans text-foreground"
            >
              <span aria-hidden="true">{ch}</span>
              <span className="sr-only">
                {ch} ({codePoint(ch)})
              </span>
            </kbd>
          </li>
        ))}
        {more > 0 && <li className="self-center">and {more} more</li>}
      </ul>
      {!approved && <p>Edit the text (or your profile) to replace them.</p>}
      {approved && <p>Delete this CV and create a new one after editing your profile to replace them.</p>}
    </section>
  );
}
