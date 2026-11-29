import { createHash } from "node:crypto";
import type { CvHeader, CvSourceItem } from "./cv";

/**
 * Fingerprint of everything a CV is made from: the posting, the profile
 * entries (incl. translations) and the contact details. Kept out of
 * `cv-server.ts` (which is server-only) so the unit tests can import it.
 * Items are sorted by id and skills are sorted, so reordering changes nothing.
 */
export function hashCvInputs(postingText: string, items: CvSourceItem[], header: CvHeader): string {
  const stable = [...items]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((i) => [
      i.id,
      i.type,
      i.title,
      i.organization,
      i.startDate,
      i.endDate,
      i.isCurrent,
      i.description,
      [...i.skills].sort(),
      i.level,
      i.locale,
      (["en", "tr"] as const).map((l) => [
        l,
        i.translations?.[l]?.title ?? null,
        i.translations?.[l]?.description ?? null,
      ]),
    ]);
  const head = [
    header.name,
    header.email,
    header.phone,
    header.location,
    header.linkedinUrl,
    header.websiteUrl,
    header.githubUrl,
  ];
  return createHash("sha256")
    .update(JSON.stringify({ postingText: postingText.trim(), stable, head }))
    .digest("hex");
}
