/**
 * Shared by the profile server actions (validation) and the profile UI (labels,
 * which fields each kind of item shows). No server-only imports here.
 */

import { foldCase } from "./analysis";

export const ITEM_TYPES = [
  "experience",
  "internship",
  "education",
  "project",
  "course",
  "certificate",
  "skill",
  "language",
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const SKILL_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export const LANGUAGE_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2", "native"] as const;
export const SENIORITIES = ["intern", "junior", "mid", "senior", "lead"] as const;
export const LOCALES = ["en", "tr"] as const;
export type Locale = (typeof LOCALES)[number];

export const LOCALE_LABELS: Record<Locale, string> = {
  en: "English",
  tr: "Türkçe",
};

export const SENIORITY_LABELS: Record<(typeof SENIORITIES)[number], string> = {
  intern: "Intern / student",
  junior: "Junior",
  mid: "Mid-level",
  senior: "Senior",
  lead: "Lead / Staff",
};

export const MAX_ITEMS_PER_USER = 200;

type ItemMeta = {
  /** Section heading. */
  label: string;
  singular: string;
  titleLabel: string;
  titlePlaceholder: string;
  organizationLabel?: string;
  organizationPlaceholder?: string;
  dates?: "range" | "single";
  singleDateLabel?: string;
  currentLabel?: string;
  description?: boolean;
  descriptionPlaceholder?: string;
  skillsLabel?: string;
  level?: "skill" | "language";
  urlLabel?: string;
  emptyHint: string;
};

export const ITEM_META: Record<ItemType, ItemMeta> = {
  experience: {
    label: "Experience",
    singular: "experience",
    titleLabel: "Job title",
    titlePlaceholder: "Backend Engineer",
    organizationLabel: "Company",
    organizationPlaceholder: "Acme Inc.",
    dates: "range",
    currentLabel: "I currently work here",
    description: true,
    descriptionPlaceholder:
      "What you built or owned. Real numbers and outcomes only, nothing you can't back up.",
    skillsLabel: "Technologies and skills used",
    urlLabel: "Link (optional)",
    emptyHint: "Full-time, part-time or freelance work.",
  },
  internship: {
    label: "Internships",
    singular: "internship",
    titleLabel: "Role",
    titlePlaceholder: "Software Engineering Intern",
    organizationLabel: "Company",
    organizationPlaceholder: "Acme Inc.",
    dates: "range",
    currentLabel: "I'm currently interning here",
    description: true,
    descriptionPlaceholder: "What you worked on and what you learned or delivered.",
    skillsLabel: "Technologies and skills used",
    emptyHint: "Internships and co-op programs.",
  },
  education: {
    label: "Education",
    singular: "education entry",
    titleLabel: "Degree / program",
    titlePlaceholder: "BSc Computer Engineering",
    organizationLabel: "School",
    organizationPlaceholder: "Middle East Technical University",
    dates: "range",
    currentLabel: "I'm currently studying here",
    description: true,
    descriptionPlaceholder: "Relevant coursework, thesis, GPA if you want it shown.",
    emptyHint: "Degrees, bootcamps and formal programs.",
  },
  project: {
    label: "Projects",
    singular: "project",
    titleLabel: "Project name",
    titlePlaceholder: "Patheo",
    organizationLabel: "Context (optional)",
    organizationPlaceholder: "Personal project, hackathon, open source…",
    dates: "range",
    currentLabel: "Still working on it",
    description: true,
    descriptionPlaceholder: "What it does and what you personally built.",
    skillsLabel: "Technologies used",
    urlLabel: "Repository or demo link",
    emptyHint: "Side projects, open source, hackathons.",
  },
  course: {
    label: "Courses",
    singular: "course",
    titleLabel: "Course name",
    titlePlaceholder: "Distributed Systems",
    organizationLabel: "Provider",
    organizationPlaceholder: "Coursera, Udemy, a university…",
    dates: "range",
    currentLabel: "I'm currently taking it",
    description: true,
    descriptionPlaceholder: "What you covered.",
    skillsLabel: "Skills covered",
    urlLabel: "Certificate or course link",
    emptyHint: "Online courses and trainings, including language courses.",
  },
  certificate: {
    label: "Certificates",
    singular: "certificate",
    titleLabel: "Certificate name",
    titlePlaceholder: "AWS Certified Developer",
    organizationLabel: "Issuer",
    organizationPlaceholder: "Amazon Web Services",
    dates: "single",
    singleDateLabel: "Issued",
    urlLabel: "Credential link",
    emptyHint: "Professional certifications.",
  },
  skill: {
    label: "Skills",
    singular: "skill",
    titleLabel: "Skill",
    titlePlaceholder: "TypeScript",
    level: "skill",
    emptyHint: "Languages, frameworks, tools and soft skills.",
  },
  language: {
    label: "Languages",
    singular: "language",
    titleLabel: "Language",
    titlePlaceholder: "English",
    level: "language",
    emptyHint: "Spoken languages with your level (CEFR: A1 to C2).",
  },
};

export type ItemView = {
  id: string;
  type: ItemType;
  title: string;
  organization: string | null;
  startDate: string | null;
  endDate: string | null;
  isCurrent: boolean;
  description: string | null;
  locale: Locale;
  skills: string[];
  level: string | null;
  source: "github" | "cv" | "manual";
  evidenceUrl: string | null;
};

export type ItemValues = {
  type: ItemType;
  title: string;
  organization: string | null;
  startDate: string | null;
  endDate: string | null;
  isCurrent: boolean;
  description: string | null;
  locale: Locale;
  skills: string[];
  level: string | null;
  evidenceUrl: string | null;
};

type ParseResult = { ok: true; data: ItemValues } | { ok: false; error: string };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const fail = (error: string): ParseResult => ({ ok: false, error });

/** Validates and normalises the item form. Fields a type doesn't use are dropped. */
export function parseItemForm(fd: FormData): ParseResult {
  const get = (key: string) => String(fd.get(key) ?? "").trim();

  const type = get("type");
  if (!(ITEM_TYPES as readonly string[]).includes(type)) {
    return fail("Unknown item type.");
  }
  const t = type as ItemType;
  const meta = ITEM_META[t];

  const title = get("title");
  if (!title) return fail(`${meta.titleLabel} is required.`);
  if (title.length > 120) return fail(`${meta.titleLabel} is too long (max 120).`);

  let organization: string | null = null;
  if (meta.organizationLabel) {
    const v = get("organization");
    if (v.length > 120) return fail("Organization is too long (max 120).");
    organization = v || null;
  }

  let startDate: string | null = null;
  let endDate: string | null = null;
  let isCurrent = false;
  if (meta.dates) {
    const start = get("startDate");
    const end = get("endDate");
    if (start && !MONTH.test(start)) return fail("Start date is not valid.");
    if (end && !MONTH.test(end)) return fail("End date is not valid.");

    if (meta.dates === "range") {
      isCurrent = fd.get("isCurrent") === "on";
      if (isCurrent && !start) return fail("Please add a start date.");
      if (!isCurrent && start && end && end < start) {
        return fail("End date can't be before the start date.");
      }
      endDate = isCurrent || !end ? null : `${end}-01`;
    }
    startDate = start ? `${start}-01` : null;
  }

  let description: string | null = null;
  if (meta.description) {
    const v = get("description");
    if (v.length > 2000) return fail("Description is too long (max 2000 characters).");
    description = v || null;
  }

  const skills: string[] = [];
  if (meta.skillsLabel) {
    const seen = new Set<string>();
    for (const part of get("skills").split(/[,\n]/)) {
      const s = part.trim();
      if (!s) continue;
      if (s.length > 40) return fail(`"${s.slice(0, 20)}…" is too long for a skill (max 40).`);
      const key = s.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        skills.push(s);
      }
    }
    if (skills.length > 30) return fail("Too many skills (max 30).");
  }

  let level: string | null = null;
  if (meta.level) {
    const v = get("level");
    const allowed: readonly string[] =
      meta.level === "skill" ? SKILL_LEVELS : LANGUAGE_LEVELS;
    if (!allowed.includes(v)) return fail("Please choose a level.");
    level = v;
  }

  let evidenceUrl: string | null = null;
  if (meta.urlLabel) {
    const v = get("evidenceUrl");
    if (v) {
      if (v.length > 500) return fail("Link is too long.");
      try {
        const u = new URL(v);
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
      } catch {
        return fail("Link must start with http:// or https://");
      }
      evidenceUrl = v;
    }
  }

  const locale = get("locale") || "en";
  if (!(LOCALES as readonly string[]).includes(locale)) return fail("Unknown language.");

  return {
    ok: true,
    data: {
      type: t,
      title,
      organization,
      startDate,
      endDate,
      isCurrent,
      description,
      locale: locale as Locale,
      skills,
      level,
      evidenceUrl,
    },
  };
}

/** "2024-05-01" -> "May 2024". Fixed locale and UTC so server and client agree. */
export function formatMonth(date: string | null): string | null {
  if (!date) return null;
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatDateRange(item: Pick<ItemView, "startDate" | "endDate" | "isCurrent">) {
  const start = formatMonth(item.startDate);
  if (!start) return null;
  if (item.isCurrent) return `${start} – Present`;
  const end = formatMonth(item.endDate);
  return end ? `${start} – ${end}` : start;
}

/* -------------------------------------------------------------------------- */
/*  Duplicate detection                                                       */
/* -------------------------------------------------------------------------- */

/** Case/Turkish-folded, trimmed, whitespace collapsed. */
function foldKey(text: string | null): string {
  return foldCase(text ?? "").trim().replace(/\s+/g, " ");
}

/** The part of an entry that makes it "the same entry": folded title, plus organisation unless skill/language. */
function identityKey(e: { type: ItemType; title: string; organization: string | null }): string {
  const titleOnly = e.type === "skill" || e.type === "language";
  return `${foldKey(e.title)}\u0000${titleOnly ? "" : foldKey(e.organization)}`;
}

/**
 * Should saving run the duplicate check? Always for a new entry. For an edit
 * only when the folded title (or, except for skill and language, the folded
 * organisation) changed, so editing a level or description of an entry that
 * already has a twin never warns.
 */
export function duplicateCheckNeeded(
  stored: { type: ItemType; title: string; organization: string | null } | undefined,
  candidate: { type: ItemType; title: string; organization: string | null },
): boolean {
  if (!stored) return true;
  return stored.type !== candidate.type || identityKey(stored) !== identityKey(candidate);
}

/**
 * An existing entry that the candidate would repeat, or null. Same type and
 * same folded title; for every type except skill and language the organisation
 * must match too (both empty counts as equal), so the same job title at two
 * companies is not a duplicate. `excludeId` skips the entry being edited.
 */
export function findDuplicateItem(
  candidate: { type: ItemType; title: string; organization: string | null },
  existing: { id: string; type: ItemType; title: string; organization: string | null }[],
  excludeId?: string,
): { id: string; title: string } | null {
  const title = foldKey(candidate.title);
  const titleOnly = candidate.type === "skill" || candidate.type === "language";
  const org = foldKey(candidate.organization);
  for (const e of existing) {
    if (e.id === excludeId || e.type !== candidate.type) continue;
    if (foldKey(e.title) !== title) continue;
    if (!titleOnly && foldKey(e.organization) !== org) continue;
    return { id: e.id, title: e.title };
  }
  return null;
}
