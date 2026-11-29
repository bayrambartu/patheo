import { layoutCv, type CvDocument } from "@/lib/cv";

/**
 * Print-style preview. Rendered only from layoutCv(), the same text model the
 * PDF uses. Always white on black (it is paper), also in dark mode.
 */
export function CvPreview({ cv }: { cv: Pick<CvDocument, "locale" | "header" | "items"> }) {
  const blocks = layoutCv(cv);
  return (
    <article
      aria-label="CV preview"
      lang={cv.locale}
      className="mx-auto w-full max-w-[210mm] overflow-hidden border bg-white p-6 text-[13px] leading-snug text-black shadow-sm sm:p-10 sm:text-sm"
      style={{ colorScheme: "light" }}
    >
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "name":
            return (
              <h2 key={i} className="text-2xl font-bold [overflow-wrap:anywhere]">
                {b.text}
              </h2>
            );
          case "contact":
            return (
              <p key={i} className="mt-1 text-neutral-700 [overflow-wrap:anywhere]">
                {b.parts.join(" | ")}
              </p>
            );
          case "heading":
            return (
              <h3 key={i} className="mt-4 mb-1 border-b border-neutral-400 pb-0.5 text-sm font-bold">
                {b.text}
              </h3>
            );
          case "entry":
            return (
              <div key={i} className="mt-2">
                {/* DOM order = cvPlainText order (title, organization, dates); grid places dates on the title row. */}
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3">
                  <p className="min-w-0 font-semibold [overflow-wrap:anywhere]">{b.title}</p>
                  {b.subtitle && (
                    <p className="min-w-0 text-neutral-700 [overflow-wrap:anywhere]">{b.subtitle}</p>
                  )}
                  {b.dates && (
                    <p className="col-start-2 row-start-1 text-neutral-700">{b.dates}</p>
                  )}
                </div>
                {b.lines.map((l, j) => (
                  <p key={j} className="[overflow-wrap:anywhere]">{l}</p>
                ))}
                {b.skills && <p className="text-neutral-700 [overflow-wrap:anywhere]">{b.skills}</p>}
              </div>
            );
          case "list":
            return (
              <p key={i} className="mt-1 [overflow-wrap:anywhere]">
                {b.text}
              </p>
            );
        }
      })}
    </article>
  );
}
