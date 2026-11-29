import { z } from "zod";
import { auth } from "@/auth";
import { renderCvPdf } from "@/lib/cv-pdf";
import { getApprovedCv } from "@/lib/cv-server";

/**
 * Download of an approved CV as a PDF. Route handlers run at request time, so
 * auth() is called directly (getSession() is for render-time code).
 *
 * A CV that is not the user's, does not exist, is still a draft, or whose id is
 * not a UUID all get the same 404, so the response leaks nothing about other
 * users' data.
 */

/**
 * Rendering is CPU-bound and blocks the server, so finished PDFs of approved CVs
 * (which never change) are kept in a small LRU. Looked up only AFTER
 * getApprovedCv has proven the CV is the signed-in user's; the key is the CV id
 * plus its approval time, so a deleted and re-approved CV never reuses an entry.
 * Holding the promise also makes concurrent requests for one CV share one render.
 */
const CACHE_SIZE = 20;
const cache = new Map<string, Promise<Uint8Array>>();

function renderCached(cv: NonNullable<Awaited<ReturnType<typeof getApprovedCv>>>): Promise<Uint8Array> {
  if (!cv.approvedAt) return renderCvPdf(cv);
  const key = `${cv.id}:${cv.approvedAt.getTime()}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key); // refresh recency
    cache.set(key, hit);
    return hit;
  }
  const pending = renderCvPdf(cv);
  cache.set(key, pending);
  pending.catch(() => cache.delete(key)); // never keep a failure
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return pending;
}

const json = (body: { error: string }, status: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** "Ayşe Yılmaz" -> "ayse-yilmaz": ASCII only, safe in a quoted header value. */
function asciiSlug(text: string): string {
  const slug = text
    .replace(/ı/g, "i")
    .replace(/İ/g, "I")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "cv";
}

const encodeRfc5987 = (s: string) =>
  encodeURIComponent(s).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return json({ error: "Not signed in." }, 401);

  const { id } = await ctx.params;
  const notFound = () => json({ error: "CV not found." }, 404);
  if (!z.uuid().safeParse(id).success) return notFound();

  const cv = await getApprovedCv(userId, id);
  if (!cv) return notFound();

  let pdf: Uint8Array;
  try {
    pdf = await renderCached(cv);
  } catch (error) {
    // Never log the CV itself: only that, and why, it failed.
    console.error("cv pdf failed", cv.id, error instanceof Error ? error.message : "unknown error");
    return json({ error: "Couldn't build the PDF." }, 500);
  }

  const base = `${cv.header.name.trim() || "cv"}-cv-${cv.locale}.pdf`;
  const ascii = `${asciiSlug(cv.header.name)}-cv-${cv.locale}.pdf`;
  return new Response(pdf as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.byteLength),
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(base)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
