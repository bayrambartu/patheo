import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AdapterAccountType } from "next-auth/adapters";
// Relative on purpose: drizzle-kit does not resolve the "@/" alias.
import type { JobRequirement } from "../lib/analysis";
import type { CvHeader, CvItem } from "../lib/cv";
import type { GithubRepoSnapshot } from "../lib/github";
import { APPLICATION_STATUSES, EVENT_TYPES } from "../lib/tracker";

/* -------------------------------------------------------------------------- */
/*  Enums                                                                     */
/* -------------------------------------------------------------------------- */

export const localeEnum = pgEnum("locale", ["en", "tr"]);

export const profileItemTypeEnum = pgEnum("profile_item_type", [
  "experience",
  "internship",
  "education",
  "course",
  "certificate",
  "project",
  "skill",
  "language",
]);

/** Where a profile item came from. Drives the "evidence" label in the UI. */
export const profileItemSourceEnum = pgEnum("profile_item_source", [
  "github",
  "cv",
  "manual",
]);

// The value lists live in lib/tracker.ts so the UI and the database never drift.
export const applicationStatusEnum = pgEnum(
  "application_status",
  APPLICATION_STATUSES,
);

export const applicationEventTypeEnum = pgEnum(
  "application_event_type",
  EVENT_TYPES,
);

export const cvStatusEnum = pgEnum("cv_status", ["draft", "approved"]);

/* -------------------------------------------------------------------------- */
/*  Auth (Auth.js / Drizzle adapter shape)                                    */
/*  Users and sign-in methods are separate so GitHub can be linked later.     */
/* -------------------------------------------------------------------------- */

export const users = pgTable("user", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("email_verified", { mode: "date" }),
  image: text("image"),
  /** Null for users who only ever signed in with GitHub. */
  passwordHash: text("password_hash"),
  /**
   * Copied into the session token at sign-in and compared on every request:
   * bumping it (password change) signs out every existing session.
   */
  sessionVersion: integer("session_version").notNull().default(0),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

export const accounts = pgTable(
  "account",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })],
);

/* -------------------------------------------------------------------------- */
/*  Profile: the single source of truth every CV is assembled from            */
/* -------------------------------------------------------------------------- */

export const profiles = pgTable("profile", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  targetRole: text("target_role"),
  seniority: text("seniority"),
  yearsOfExperience: integer("years_of_experience"),
  defaultCvLocale: localeEnum("default_cv_locale").notNull().default("en"),
  /** remote/hybrid, location, etc. */
  preferences: jsonb("preferences")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  onboardingCompletedAt: timestamp("onboarding_completed_at", { mode: "date" }),
  /* Optional contact details printed at the top of every CV. */
  phone: text("phone"),
  location: text("location"),
  linkedinUrl: text("linkedin_url"),
  websiteUrl: text("website_url"),
  githubUrl: text("github_url"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
});

export type ProfileItemTranslations = Partial<
  Record<"en" | "tr", { title?: string; description?: string }>
>;

export const profileItems = pgTable(
  "profile_item",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: profileItemTypeEnum("type").notNull(),
    title: text("title").notNull(),
    organization: text("organization"),
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    isCurrent: boolean("is_current").notNull().default(false),
    description: text("description"),
    /** Language the user wrote this item in. */
    locale: localeEnum("locale").notNull().default("en"),
    skills: text("skills").array().notNull().default([]),
    /** Only for `skill` (beginner|intermediate|advanced) and `language` (A1-C2|native). */
    level: text("level"),
    source: profileItemSourceEnum("source").notNull().default("manual"),
    evidenceUrl: text("evidence_url"),
    /** Cached, user-editable translations. Never regenerate silently. */
    translations: jsonb("translations")
      .$type<ProfileItemTranslations>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("profile_item_user_idx").on(t.userId)],
);

export const githubSnapshots = pgTable("github_snapshot", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  username: text("username").notNull(),
  /** { "TypeScript": { repos: 8, commits: 412, lastActive: "2026-10-01" } } */
  languages: jsonb("languages")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  /** Frameworks/tools parsed from package.json, go.mod, Dockerfile, ... */
  technologies: jsonb("technologies")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  repoCount: integer("repo_count").notNull().default(0),
  /** The user's own public, non-fork repositories as last fetched. */
  repos: jsonb("repos").$type<GithubRepoSnapshot[]>().notNull().default([]),
  fetchedAt: timestamp("fetched_at", { mode: "date" }).notNull().defaultNow(),
});

/* -------------------------------------------------------------------------- */
/*  Applications (the job-search agenda)                                      */
/* -------------------------------------------------------------------------- */

export const applications = pgTable(
  "application",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    company: text("company").notNull(),
    role: text("role").notNull(),
    jobUrl: text("job_url"),
    postingText: text("posting_text"),
    status: applicationStatusEnum("status").notNull().default("saved"),
    /** 0-100, computed in code from job_analysis. Null until analysed. */
    fitScore: integer("fit_score"),
    favorite: boolean("favorite").notNull().default(false),
    appliedAt: date("applied_at", { mode: "string" }),
    source: text("source").notNull().default("manual"),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("application_user_status_idx").on(t.userId, t.status)],
);

export const applicationEvents = pgTable(
  "application_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    type: applicationEventTypeEnum("type").notNull(),
    fromStatus: applicationStatusEnum("from_status"),
    toStatus: applicationStatusEnum("to_status"),
    note: text("note"),
    occurredAt: timestamp("occurred_at", { mode: "date" })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("application_event_app_idx").on(t.applicationId)],
);

export const jobAnalyses = pgTable("job_analysis", {
  id: uuid("id").primaryKey().defaultRandom(),
  applicationId: uuid("application_id")
    .notNull()
    .unique()
    .references(() => applications.id, { onDelete: "cascade" }),
  requirements: jsonb("requirements").$type<JobRequirement[]>().notNull(),
  score: integer("score").notNull(),
  model: text("model").notNull(),
  /**
   * Hash of the posting and the profile entries this analysis was made from.
   * Same hash means the cached result is still right; a different one means
   * the posting or the profile changed since.
   */
  inputsHash: text("inputs_hash").notNull(),
  /** When it was (last) analysed. Re-analysing overwrites the row. */
  createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
});

/** One row per billable AI call, so monthly limits survive re-analysis. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"analysis" | "cv_rewrite">().notNull(),
    applicationId: uuid("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("ai_usage_user_created_idx").on(t.userId, t.createdAt)],
);

/** One CV per application and language. Items and header are snapshots (see lib/cv.ts). */
export const cvVersions = pgTable(
  "cv_version",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    locale: localeEnum("locale").notNull().default("en"),
    items: jsonb("items").$type<CvItem[]>().notNull().default([]),
    header: jsonb("header").$type<CvHeader>().notNull(),
    status: cvStatusEnum("status").notNull().default("draft"),
    /** hashCvInputs() when the draft was made; a different current value means "out of date". */
    inputsHash: text("inputs_hash").notNull(),
    approvedAt: timestamp("approved_at", { mode: "date" }),
    pdfUrl: text("pdf_url"),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cv_version_app_locale_idx").on(t.applicationId, t.locale)],
);

export const reminders = pgTable(
  "reminder",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    applicationId: uuid("application_id").references(() => applications.id, {
      onDelete: "cascade",
    }),
    dueAt: timestamp("due_at", { mode: "date" }).notNull(),
    note: text("note"),
    doneAt: timestamp("done_at", { mode: "date" }),
    createdAt: timestamp("created_at", { mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("reminder_user_due_idx").on(t.userId, t.dueAt)],
);

/**
 * Fixed-window attempt counters for sign-in and sign-up (plan-v1 A2). One row
 * per (key, window start); `key` is e.g. "signin:email:<sha256>" or
 * "signin:ip:<sha256>" (hashed, so no raw emails or IPs are stored).
 */
export const rateLimits = pgTable(
  "rate_limit",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { mode: "date" }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] }), index("rate_limit_window_idx").on(t.windowStart)],
);
