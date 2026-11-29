/**
 * Tailored CV rules. Pure functions: no database, no model calls, no React, no
 * server-only imports (the CV page's client components import the labels and
 * the layout from here).
 *
 * A CV is built ONLY from the user's own profile entries: selected, ordered and
 * (with a model) reworded, never extended. Every entry is copied into the CV as
 * a snapshot when the draft is created, so an approved CV never changes when the
 * profile changes later; the page shows an out-of-date notice instead.
 *
 * CONTRACT (written by the orchestrator, step C0). Types and signatures are
 * fixed; bodies marked TODO are implemented by the backend (task T1).
 */

import type { ProfileItemTranslations } from "../db/schema";
import { findUngroundedClaims, itemSourceTexts, type JobRequirement } from "./analysis";
import type { ItemType, ItemView, Locale } from "./profile-items";

/* -------------------------------------------------------------------------- */
/*  Types                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Where the current text of a CV entry came from.
 *  - "profile": the user's own wording (or their cached translation);
 *  - "model":   a model rewrite that passed the grounding check;
 *  - "user":    the user edited it on the CV page (their CV, their words).
 */
export type CvTextOrigin = "profile" | "model" | "user";

/** One profile entry as it appears in a CV. Stored in `cv_version.items`. */
export type CvItem = {
  profileItemId: string;
  type: ItemType;
  /** Position within its section, 0-based, contiguous after every change. */
  order: number;
  /** Excluded entries stay in the list so the user can switch them back on. */
  included: boolean;
  /* Snapshot of the profile entry when the draft was created (never re-read). */
  title: string;
  organization: string | null;
  startDate: string | null;
  endDate: string | null;
  isCurrent: boolean;
  level: string | null;
  skills: string[];
  /** The body shown under the entry; lines separated by "\n". May be "". */
  text: string;
  /** The profile's own wording for `text` in this CV's locale (for "reset"). */
  sourceText: string;
  origin: CvTextOrigin;
  /**
   * Details a rejected model rewrite tried to add (numbers, names,
   * technologies not in the entry). Non-empty means the rewrite was thrown away
   * and `text` is the original; the UI tells the user. Cleared on any edit.
   */
  flagged: string[];
};

/** The contact block at the top of a CV. A snapshot, like the items. */
export type CvHeader = {
  name: string;
  email: string | null;
  phone: string | null;
  location: string | null;
  linkedinUrl: string | null;
  websiteUrl: string | null;
  githubUrl: string | null;
};

export type CvStatus = "draft" | "approved";

/** A CV version as the page and the PDF see it. */
export type CvDocument = {
  id: string;
  applicationId: string;
  locale: Locale;
  status: CvStatus;
  header: CvHeader;
  items: CvItem[];
  approvedAt: Date | null;
  updatedAt: Date;
};

/** A profile entry plus its cached translations: what a draft is built from. */
export type CvSourceItem = ItemView & { translations: ProfileItemTranslations };

/* -------------------------------------------------------------------------- */
/*  Sections and labels                                                       */
/* -------------------------------------------------------------------------- */

/** Fixed section order of the one-column CV. */
export const CV_SECTIONS: readonly ItemType[] = [
  "experience",
  "internship",
  "project",
  "education",
  "certificate",
  "course",
  "skill",
  "language",
] as const;

/** Sections rendered as one comma-separated line instead of entries. */
export const LIST_SECTIONS: readonly ItemType[] = ["skill", "language"] as const;

export const CV_SECTION_LABELS: Record<Locale, Record<ItemType, string>> = {
  en: {
    experience: "Experience",
    internship: "Internships",
    project: "Projects",
    education: "Education",
    certificate: "Certificates",
    course: "Courses",
    skill: "Skills",
    language: "Languages",
  },
  tr: {
    experience: "Deneyim",
    internship: "Stajlar",
    project: "Projeler",
    education: "Eğitim",
    certificate: "Sertifikalar",
    course: "Kurslar",
    skill: "Yetenekler",
    language: "Diller",
  },
};

/** Words the CV itself prints (not the app UI, which stays English). */
export const CV_WORDS: Record<Locale, { present: string; technologies: string }> = {
  en: { present: "Present", technologies: "Technologies" },
  tr: { present: "Halen", technologies: "Teknolojiler" },
};

/** Skill and language levels as printed on the CV. CEFR codes stay as they are. */
export const CV_LEVEL_LABELS: Record<Locale, Record<string, string>> = {
  en: { beginner: "Beginner", intermediate: "Intermediate", advanced: "Advanced", native: "Native" },
  tr: { beginner: "Başlangıç", intermediate: "Orta", advanced: "İleri", native: "Ana dil" },
};

export const MAX_CV_TEXT_CHARS = 2000;

/* -------------------------------------------------------------------------- */
/*  Building a draft                                                          */
/* -------------------------------------------------------------------------- */

/** Title and body of an entry in `locale`: its own wording, else a cached translation, else the original. */
export function localizedText(item: CvSourceItem, locale: Locale): { title: string; text: string } {
  const own = { title: item.title, text: item.description ?? "" };
  if (item.locale === locale) return own;
  const tr = item.translations?.[locale];
  return {
    title: tr?.title?.trim() ? tr.title : own.title,
    text: tr?.description?.trim() ? tr.description : own.text,
  };
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Does `title` appear in `text` as a whole word, case-insensitive? "Java" is not
 * found in "JavaScript", "Node" is not found in "Node.js", "C" is not found in "C++".
 */
function namedIn(title: string, text: string): boolean {
  const t = title.trim();
  if (!t) return false;
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegex(t)}(?![\\p{L}\\p{N}]|[.][\\p{L}\\p{N}]|[+#])`,
    "iu",
  ).test(text);
}

/** Collapses CRLF, trims every line and drops the empty ones. */
function cleanLines(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}

/**
 * The entries of a new draft, every profile entry exactly once.
 *
 * With an analysis, `included` is true for exactly:
 *  - entries cited in any requirement's `profileItemIds`;
 *  - every `education` and `language` entry;
 *  - `skill` entries that are cited OR whose title appears in the posting as a
 *    whole word (case-insensitive);
 * and false for everything else.
 * Without an analysis (no key), every entry is included.
 *
 * Order within each section: entries cited by a must-have first (by the index
 * of the first must-have citing them), then entries cited only by a
 * nice-to-have (same rule), then included uncited entries, then excluded ones;
 * ties keep the order of `items` (the profile's own order). `order` is then
 * renumbered 0..n-1 per section. Text starts as the profile's wording
 * (origin "profile", flagged []).
 */
export function buildDraftItems(
  items: CvSourceItem[],
  requirements: JobRequirement[] | null,
  postingText: string,
  locale: Locale,
): CvItem[] {
  const firstMust = new Map<string, number>();
  const firstNice = new Map<string, number>();
  (requirements ?? []).forEach((req, index) => {
    const target = req.importance === "must" ? firstMust : firstNice;
    for (const id of req.profileItemIds) if (!target.has(id)) target.set(id, index);
  });

  type Draft = { item: CvItem; rank: number; key: number; position: number };
  const drafts: Draft[] = items.map((source, position) => {
    const { title, text } = localizedText(source, locale);
    const cited = firstMust.has(source.id) || firstNice.has(source.id);
    let included = true;
    if (requirements) {
      if (source.type === "education" || source.type === "language") included = true;
      else if (source.type === "skill") {
        included =
          cited || namedIn(source.title, postingText) || (title !== source.title && namedIn(title, postingText));
      } else included = cited;
    }
    let rank: number;
    let key = 0;
    if (!included) rank = 3;
    else if (firstMust.has(source.id)) {
      rank = 0;
      key = firstMust.get(source.id)!;
    } else if (firstNice.has(source.id)) {
      rank = 1;
      key = firstNice.get(source.id)!;
    } else rank = 2;

    return {
      rank,
      key,
      position,
      item: {
        profileItemId: source.id,
        type: source.type,
        order: 0,
        included,
        title,
        organization: source.organization,
        startDate: source.startDate,
        endDate: source.endDate,
        isCurrent: source.isCurrent,
        level: source.level,
        skills: [...source.skills],
        text,
        sourceText: text,
        origin: "profile",
        flagged: [],
      },
    };
  });

  const out: CvItem[] = [];
  for (const section of CV_SECTIONS) {
    drafts
      .filter((d) => d.item.type === section)
      .sort((a, b) => a.rank - b.rank || a.key - b.key || a.position - b.position)
      .forEach((d, order) => out.push({ ...d.item, order }));
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Editing a draft (all pure: return a new list, never mutate)               */
/* -------------------------------------------------------------------------- */

export function setIncluded(items: CvItem[], profileItemId: string, included: boolean): CvItem[] {
  return items.map((i) => (i.profileItemId === profileItemId ? { ...i, included } : { ...i }));
}

/** Swaps the entry with its neighbour in the same section; a no-op at either end. */
export function moveItem(items: CvItem[], profileItemId: string, direction: "up" | "down"): CvItem[] {
  const copy = items.map((i) => ({ ...i }));
  const target = copy.find((i) => i.profileItemId === profileItemId);
  if (!target) return copy;
  const section = copy
    .filter((i) => i.type === target.type)
    .sort((a, b) => a.order - b.order);
  const at = section.indexOf(target);
  const neighbour = section[direction === "up" ? at - 1 : at + 1];
  if (!neighbour) return copy;
  const order = target.order;
  target.order = neighbour.order;
  neighbour.order = order;
  return copy;
}

/**
 * The user's own edit: `text` becomes theirs (origin "user", flagged []).
 * `null` resets to `sourceText` (origin "profile"). Whitespace-only lines are
 * dropped; longer than MAX_CV_TEXT_CHARS is the caller's validation error.
 */
export function editItemText(items: CvItem[], profileItemId: string, text: string | null): CvItem[] {
  return items.map((i) => {
    if (i.profileItemId !== profileItemId) return { ...i };
    if (text === null) return { ...i, text: i.sourceText, origin: "profile", flagged: [] };
    return { ...i, text: cleanLines(text), origin: "user", flagged: [] };
  });
}

/* -------------------------------------------------------------------------- */
/*  Model rewrites ("Reword for this job", and the Turkish translation)       */
/* -------------------------------------------------------------------------- */

export type RewriteRequest = {
  postingText: string;
  locale: Locale;
  /** Requirement texts, must-haves first. */
  requirements: string[];
  items: { profileItemId: string; type: ItemType; title: string; text: string; skills: string[] }[];
};

export type RewriteResult = { profileItemId: string; text: string }[];

/** Anything that can reword CV entries (a model, or the test fixture). */
export interface CvRewriter {
  readonly model: string;
  rewrite(request: RewriteRequest): Promise<RewriteResult>;
}

/**
 * Applies a rewrite to the draft, refusing anything unbacked:
 *  - only included entries with origin "profile" or "model" change (a user's
 *    own edit is never overwritten);
 *  - results for unknown ids, empty text or text over MAX_CV_TEXT_CHARS are ignored;
 *  - each new text is checked with findUngroundedClaims against
 *    itemSourceTexts(source) (+ the source's localized title/text). If it adds
 *    anything, the entry keeps `sourceText`, origin "profile", and `flagged`
 *    lists the invented details; otherwise text = rewrite, origin "model",
 *    except that a rewrite equal to `sourceText` (after trimming each line and
 *    dropping empty ones) changes nothing: origin "profile", flagged [].
 * `sources` are the CURRENT profile entries; an entry whose source no longer
 * exists is left as it is.
 */
export function applyRewrite(
  items: CvItem[],
  result: RewriteResult,
  sources: CvSourceItem[],
  locale: Locale,
): CvItem[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const rewrites = new Map<string, string>();
  for (const r of Array.isArray(result) ? result : []) {
    if (!r || typeof r.profileItemId !== "string" || typeof r.text !== "string") continue;
    if (!rewrites.has(r.profileItemId)) rewrites.set(r.profileItemId, r.text);
  }

  return items.map((item) => {
    const raw = rewrites.get(item.profileItemId);
    const source = byId.get(item.profileItemId);
    if (raw === undefined || !source) return { ...item };
    if (!item.included || item.origin === "user") return { ...item };

    const text = cleanLines(raw);
    if (!text || text.length > MAX_CV_TEXT_CHARS) return { ...item };

    const local = localizedText(source, locale);
    const ungrounded = findUngroundedClaims(text, [
      ...itemSourceTexts(source),
      local.title,
      local.text,
    ]);
    if (ungrounded.length > 0) {
      return { ...item, text: item.sourceText, origin: "profile", flagged: ungrounded };
    }
    // Nothing was reworded: it stays the profile's own text, not a "model" line.
    if (text === cleanLines(item.sourceText)) {
      return { ...item, text: item.sourceText, origin: "profile", flagged: [] };
    }
    return { ...item, text, origin: "model", flagged: [] };
  });
}

/* -------------------------------------------------------------------------- */
/*  Layout: the single text model behind the preview AND the PDF              */
/*  (so the PDF contains exactly the text the user approved)                  */
/* -------------------------------------------------------------------------- */

export type CvBlock =
  | { kind: "name"; text: string }
  /** Non-empty contact parts in fixed order: email, phone, location, linkedin, website, github. */
  | { kind: "contact"; parts: string[] }
  | { kind: "heading"; section: ItemType; text: string }
  | {
      kind: "entry";
      profileItemId: string;
      title: string;
      /** Organization, or null. */
      subtitle: string | null;
      /** e.g. "May 2024 – Present" / "May 2024 – Halen", or null. */
      dates: string | null;
      /** Non-empty body lines. */
      lines: string[];
      /** "Technologies: TypeScript, PostgreSQL", or null when no skills. */
      skills: string | null;
    }
  /** A skills or languages section: "TypeScript (Advanced), Docker" / "English (C1), Turkish (Ana dil)". */
  | { kind: "list"; section: ItemType; text: string };

const INTL_LOCALE: Record<Locale, string> = { en: "en-US", tr: "tr-TR" };

function formatMonthLong(date: string | null, locale: Locale): string | null {
  if (!date) return null;
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(INTL_LOCALE[locale], { month: "long", year: "numeric", timeZone: "UTC" });
}

/** "2024-05-01" -> "May 2024" (en) / "Mayıs 2024" (tr, Turkish month names). UTC, fixed locale. */
export function formatCvDateRange(
  item: Pick<CvItem, "startDate" | "endDate" | "isCurrent">,
  locale: Locale,
): string | null {
  const start = formatMonthLong(item.startDate, locale);
  if (!start) return null;
  if (item.isCurrent) return `${start} – ${CV_WORDS[locale].present}`;
  const end = formatMonthLong(item.endDate, locale);
  return end ? `${start} – ${end}` : start;
}

/** A contact URL as printed: no scheme, no trailing slash. */
function bareUrl(url: string | null): string | null {
  const v = (url ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return v || null;
}

/**
 * Included entries only, sections in CV_SECTIONS order (empty sections
 * skipped), entries by `order`. Name and contact first.
 */
export function layoutCv(doc: Pick<CvDocument, "locale" | "header" | "items">): CvBlock[] {
  const { locale, header } = doc;
  const blocks: CvBlock[] = [];

  const name = header.name.trim();
  if (name) blocks.push({ kind: "name", text: name });

  const parts = [
    header.email?.trim() || null,
    header.phone?.trim() || null,
    header.location?.trim() || null,
    bareUrl(header.linkedinUrl),
    bareUrl(header.websiteUrl),
    bareUrl(header.githubUrl),
  ].filter((p): p is string => !!p);
  if (parts.length > 0) blocks.push({ kind: "contact", parts });

  for (const section of CV_SECTIONS) {
    const entries = doc.items
      .filter((i) => i.type === section && i.included)
      .sort((a, b) => a.order - b.order);
    if (entries.length === 0) continue;

    blocks.push({ kind: "heading", section, text: CV_SECTION_LABELS[locale][section] });

    if (LIST_SECTIONS.includes(section)) {
      const text = entries
        .map((e) => {
          const level = e.level ? (CV_LEVEL_LABELS[locale][e.level] ?? e.level) : null;
          return level ? `${e.title} (${level})` : e.title;
        })
        .join(", ");
      blocks.push({ kind: "list", section, text });
      continue;
    }

    for (const e of entries) {
      blocks.push({
        kind: "entry",
        profileItemId: e.profileItemId,
        title: e.title,
        subtitle: e.organization?.trim() || null,
        dates: formatCvDateRange(e, locale),
        lines: e.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
        skills:
          e.skills.length > 0 ? `${CV_WORDS[locale].technologies}: ${e.skills.join(", ")}` : null,
      });
    }
  }
  return blocks;
}

/** Every visible string of the layout, in reading order (tests compare the PDF against it). */
export function cvPlainText(blocks: CvBlock[]): string {
  const lines: string[] = [];
  for (const b of blocks) {
    switch (b.kind) {
      case "name":
      case "heading":
      case "list":
        lines.push(b.text);
        break;
      case "contact":
        lines.push(b.parts.join(" | "));
        break;
      case "entry":
        lines.push(b.title);
        if (b.subtitle) lines.push(b.subtitle);
        if (b.dates) lines.push(b.dates);
        lines.push(...b.lines);
        if (b.skills) lines.push(b.skills);
        break;
    }
  }
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/*  Header                                                                    */
/* -------------------------------------------------------------------------- */

/** The contact block from the account and the profile's contact columns. Name falls back to the email's local part. */
export function buildCvHeader(
  user: { name: string | null; email: string | null } | null | undefined,
  profile:
    | {
        phone: string | null;
        location: string | null;
        linkedinUrl: string | null;
        websiteUrl: string | null;
        githubUrl: string | null;
      }
    | null
    | undefined,
): CvHeader {
  const email = user?.email?.trim() || null;
  const name = user?.name?.trim() || (email ? email.split("@")[0] : "") || "";
  return {
    name,
    email,
    phone: profile?.phone ?? null,
    location: profile?.location ?? null,
    linkedinUrl: profile?.linkedinUrl ?? null,
    websiteUrl: profile?.websiteUrl ?? null,
    githubUrl: profile?.githubUrl ?? null,
  };
}
