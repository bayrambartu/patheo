/**
 * GitHub import: types shared by the schema, the import logic and the UI.
 * Pure module (no server-only imports).
 *
 * CONTRACT (orchestrator, plan-v1 C1/C2); bodies by the backend (G1).
 */

import { foldCase } from "./analysis";

/** One of the user's own public, non-fork repositories, as GitHub reported it. */
export type GithubRepoSnapshot = {
  /** GitHub's numeric repo id, as a string (stable across renames). */
  id: string;
  name: string;
  /** "owner/name". */
  fullName: string;
  /** GitHub's own description, verbatim, or null. Never rewritten. */
  description: string | null;
  htmlUrl: string;
  /** Bytes per language, from GET /repos/{owner}/{repo}/languages. */
  languages: Record<string, number>;
  /** Technologies detected from manifest files (package.json, go.mod, …). */
  technologies: string[];
  topics: string[];
  /** ISO timestamps from GitHub. */
  createdAt: string;
  pushedAt: string | null;
  archived: boolean;
};

/* -------------------------------------------------------------------------- */
/*  CONTRACT (orchestrator, plan-v1 C2); bodies by the backend (G1).           */
/* -------------------------------------------------------------------------- */

/** A repository as the client lists it (before languages/manifests are read). */
export type GithubRepoListing = Omit<GithubRepoSnapshot, "languages" | "technologies"> & {
  fork: boolean;
};

/**
 * Reads ONLY the linked user's own public data. The real client uses the
 * stored OAuth token; the fixture (GITHUB_FIXTURE=1, tests only) returns a
 * fixed set of repos and never touches the network.
 */
export interface GithubClient {
  /** The authenticated user's login. */
  login(signal?: AbortSignal): Promise<string>;
  /** The user's own public repositories (affiliation=owner, visibility=public), forks included (the caller skips them). */
  listOwnPublicRepos(signal?: AbortSignal): Promise<GithubRepoListing[]>;
  /** Bytes per language. */
  languages(fullName: string, signal?: AbortSignal): Promise<Record<string, number>>;
  /** Names of the FILES in the repository's root (default branch); null when there are none to list (empty or missing repo). */
  listRootFiles(fullName: string, signal?: AbortSignal): Promise<string[] | null>;
  /** A file's text from the default branch, or null if it does not exist. */
  readFile(fullName: string, path: string, signal?: AbortSignal): Promise<string | null>;
}

/** Manifest files read to detect technologies, in this order. */
export const MANIFEST_FILES = [
  "package.json",
  "go.mod",
  "requirements.txt",
  "pyproject.toml",
  "Cargo.toml",
  "pom.xml",
  "build.gradle",
  "Gemfile",
  "composer.json",
  "Dockerfile",
] as const;

/** Limits that keep one refresh bounded (requests and time). */
export const MAX_REPOS = 100;

/* -------------------------------------------------------------------------- */
/*  Errors                                                                    */
/* -------------------------------------------------------------------------- */

export type GithubErrorKind =
  /** 401: the token was revoked or expired. The user must reconnect. */
  | "unauthorized"
  /** 403/429 with rate-limit headers. `resetAt` is set when GitHub said when. */
  | "rate_limited"
  /** Any other 403/451. */
  | "forbidden"
  /** Timeout, DNS, connection reset. */
  | "network"
  /** Anything else (5xx, a body that is not what GitHub documents). */
  | "unexpected"
  /** The caller cancelled (another part of the refresh failed). */
  | "aborted";

/** Every message is a fixed, human text: never a response body, never the token. */
export class GithubError extends Error {
  readonly kind: GithubErrorKind;
  readonly resetAt: Date | null;
  constructor(kind: GithubErrorKind, message: string, resetAt: Date | null = null) {
    super(message);
    this.name = "GithubError";
    this.kind = kind;
    this.resetAt = resetAt;
  }
}

/* -------------------------------------------------------------------------- */
/*  Technology detection                                                      */
/* -------------------------------------------------------------------------- */

type ManifestFiles = Partial<Record<(typeof MANIFEST_FILES)[number], string>>;

/** package.json dependency name (lower case) -> technology. */
const NPM_PACKAGES: Record<string, string> = {
  react: "React",
  "react-dom": "React",
  "react-native": "React Native",
  next: "Next.js",
  vue: "Vue",
  nuxt: "Nuxt",
  svelte: "Svelte",
  "@sveltejs/kit": "SvelteKit",
  "@angular/core": "Angular",
  express: "Express",
  fastify: "Fastify",
  koa: "Koa",
  "@nestjs/core": "NestJS",
  typescript: "TypeScript",
  tailwindcss: "Tailwind CSS",
  vite: "Vite",
  webpack: "Webpack",
  redux: "Redux",
  "@reduxjs/toolkit": "Redux",
  graphql: "GraphQL",
  "apollo-server": "GraphQL",
  "@apollo/client": "GraphQL",
  prisma: "Prisma",
  "@prisma/client": "Prisma",
  "drizzle-orm": "Drizzle",
  mongoose: "MongoDB",
  mongodb: "MongoDB",
  pg: "PostgreSQL",
  mysql2: "MySQL",
  redis: "Redis",
  ioredis: "Redis",
  "socket.io": "Socket.IO",
  electron: "Electron",
  jest: "Jest",
  vitest: "Vitest",
  playwright: "Playwright",
  "@playwright/test": "Playwright",
  cypress: "Cypress",
  three: "Three.js",
  "d3": "D3",
};

/** go.mod module path prefix -> technology. */
const GO_MODULES: [string, string][] = [
  ["github.com/gin-gonic/gin", "Gin"],
  ["github.com/labstack/echo", "Echo"],
  ["github.com/gofiber/fiber", "Fiber"],
  ["github.com/gorilla/mux", "Gorilla Mux"],
  ["gorm.io/gorm", "GORM"],
  ["google.golang.org/grpc", "gRPC"],
  ["github.com/spf13/cobra", "Cobra"],
];

/** Python distribution name (lower case, "_" and "." as "-") -> technology. */
const PY_PACKAGES: Record<string, string> = {
  django: "Django",
  flask: "Flask",
  fastapi: "FastAPI",
  pandas: "pandas",
  numpy: "NumPy",
  "scikit-learn": "scikit-learn",
  tensorflow: "TensorFlow",
  torch: "PyTorch",
  celery: "Celery",
  sqlalchemy: "SQLAlchemy",
  pytest: "pytest",
  scrapy: "Scrapy",
};

/** Cargo crate -> technology. */
const CRATES: Record<string, string> = {
  tokio: "Tokio",
  "actix-web": "Actix",
  axum: "Axum",
  rocket: "Rocket",
  diesel: "Diesel",
};

const PACKAGE_NAME = /^[A-Za-z0-9@][A-Za-z0-9_.@/-]*$/;
const hasText = (s: string | undefined): s is string => typeof s === "string" && s.trim() !== "";

function jsonObject(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function keysOf(obj: unknown): string[] {
  return obj !== null && typeof obj === "object" && !Array.isArray(obj) ? Object.keys(obj) : [];
}

const pyName = (raw: string) => raw.toLowerCase().replace(/[_.]+/g, "-");

/** Names of the packages listed in a requirements.txt (comments, options and URLs ignored). */
function requirementNames(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.split("#")[0].trim();
    if (!l || l.startsWith("-") || l.includes("://")) continue;
    const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*(?:\[[^\]]*\])?\s*(?:[<>=!~;@(]|$)/.exec(l);
    if (m) names.push(pyName(m[1]));
  }
  return names;
}

/** Names of the dependencies in a pyproject.toml (PEP 621 arrays and Poetry tables). */
function pyprojectNames(text: string): string[] {
  const names: string[] = [];
  let section = "";
  let inArray = false;
  const quoted = /"([^"\\]*)"|'([^'\\]*)'/g;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[+\s*([^\]]+?)\s*\]+$/.exec(line);
    if (header) {
      section = header[1].toLowerCase();
      inArray = false;
      continue;
    }
    const depTable =
      /(^|\.)(dev-)?dependencies$/.test(section) ||
      section.startsWith("project.optional-dependencies") ||
      section === "dependency-groups";
    if (section === "project" && /^(dependencies|optional-dependencies\b.*)\s*=\s*\[/.test(line)) inArray = true;
    if (!inArray && !depTable) continue;
    if (depTable && !inArray) {
      const key = /^([A-Za-z0-9_.-]+)\s*=/.exec(line);
      if (key) names.push(pyName(key[1]));
    }
    if (inArray || (depTable && /=\s*\[/.test(line))) {
      for (const q of line.matchAll(quoted)) {
        const s = (q[1] ?? q[2] ?? "").trim();
        const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*(?:\[[^\]]*\])?\s*(?:[<>=!~;@(].*)?$/.exec(s);
        if (m) names.push(pyName(m[1]));
      }
    }
    if (inArray && line.replace(quoted, "").includes("]")) inArray = false;
  }
  return names;
}

function cargoNames(text: string): string[] {
  const names: string[] = [];
  let inDeps = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("#")[0].trim();
    const header = /^\[+\s*([^\]]+?)\s*\]+$/.exec(line);
    if (header) {
      const sec = header[1].toLowerCase();
      const sub = /(?:^|\.)dependencies\.([A-Za-z0-9_-]+)$/.exec(sec);
      if (sub) names.push(sub[1]);
      inDeps = /(?:^|\.)(dev-|build-)?dependencies$/.test(sec);
      continue;
    }
    if (!inDeps) continue;
    const key = /^([A-Za-z0-9_-]+)\s*=/.exec(line);
    if (key) names.push(key[1].toLowerCase());
  }
  return names;
}

/**
 * Technologies named in the given manifest files (path -> text), e.g. React and
 * Next.js from package.json dependencies, Go modules, Python packages, "Docker"
 * from a Dockerfile. Only from a fixed, documented mapping: an unknown
 * dependency is NOT turned into a technology. Sorted, deduplicated.
 *
 * Mapping (see the tables above): package.json -> frameworks and tools from
 * dependencies/devDependencies/peerDependencies; go.mod -> "Go" plus known
 * modules; requirements.txt / pyproject.toml -> known Python packages (not
 * "Python" itself: GitHub's language data already says that); Cargo.toml ->
 * "Rust" plus known crates; pom.xml -> "Java" (+ "Spring" for Spring
 * artifacts); build.gradle -> "Java" only when it applies the java plugin
 * (+ "Spring"); Gemfile -> "Ruby" (+ "Rails", "Sinatra"); composer.json ->
 * "PHP" (+ "Laravel", "Symfony"); Dockerfile -> "Docker". A file that cannot
 * be parsed contributes nothing. Unknown names are ignored and never echoed.
 */
export function detectTechnologies(files: ManifestFiles): string[] {
  const found = new Map<string, string>();
  const add = (tech: string) => {
    const k = tech.toLowerCase();
    if (!found.has(k)) found.set(k, tech);
  };

  const pkg = files["package.json"];
  if (hasText(pkg)) {
    const json = jsonObject(pkg);
    if (json) {
      for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
        for (const name of keysOf(json[field])) {
          const key = name.toLowerCase();
          if (Object.hasOwn(NPM_PACKAGES, key) && PACKAGE_NAME.test(name)) add(NPM_PACKAGES[key]);
        }
      }
    }
  }

  const gomod = files["go.mod"];
  if (hasText(gomod) && /^\s*module\s+\S+/m.test(gomod)) {
    add("Go");
    for (const line of gomod.split(/\r?\n/)) {
      const l = line.split("//")[0].trim().replace(/^require\s+/, "");
      for (const [prefix, tech] of GO_MODULES) {
        if (l === prefix || l.startsWith(`${prefix} `) || l.startsWith(`${prefix}/`)) add(tech);
      }
    }
  }

  const py = [
    ...(hasText(files["requirements.txt"]) ? requirementNames(files["requirements.txt"]) : []),
    ...(hasText(files["pyproject.toml"]) ? pyprojectNames(files["pyproject.toml"]) : []),
  ];
  for (const name of py) {
    if (Object.hasOwn(PY_PACKAGES, name)) add(PY_PACKAGES[name]);
  }

  const cargo = files["Cargo.toml"];
  if (hasText(cargo) && /^\s*\[(package|workspace|dependencies)/m.test(cargo)) {
    add("Rust");
    for (const name of cargoNames(cargo)) {
      if (Object.hasOwn(CRATES, name)) add(CRATES[name]);
    }
  }

  const pom = files["pom.xml"];
  if (hasText(pom) && /<project[\s>]/.test(pom)) {
    add("Java");
    if (pom.includes("org.springframework")) add("Spring");
  }

  const gradle = files["build.gradle"];
  if (hasText(gradle)) {
    if (/\bjava\b|sourceCompatibility|JavaVersion/i.test(gradle)) add("Java");
    if (gradle.includes("org.springframework")) add("Spring");
  }

  const gemfile = files["Gemfile"];
  if (hasText(gemfile) && /^\s*(source|gem)\s+['"]/m.test(gemfile)) {
    add("Ruby");
    if (/^\s*gem\s+['"]rails['"]/m.test(gemfile)) add("Rails");
    if (/^\s*gem\s+['"]sinatra['"]/m.test(gemfile)) add("Sinatra");
  }

  const composer = files["composer.json"];
  if (hasText(composer)) {
    const json = jsonObject(composer);
    if (json) {
      add("PHP");
      for (const field of ["require", "require-dev"]) {
        for (const name of keysOf(json[field])) {
          const n = name.toLowerCase();
          if (n === "laravel/framework") add("Laravel");
          if (n.startsWith("symfony/")) add("Symfony");
        }
      }
    }
  }

  const dockerfile = files["Dockerfile"];
  if (hasText(dockerfile) && /^\s*FROM\s+\S+/im.test(dockerfile)) add("Docker");

  return [...found.values()].sort((a, b) => a.localeCompare(b, "en"));
}

/* -------------------------------------------------------------------------- */
/*  Proposals                                                                 */
/* -------------------------------------------------------------------------- */

/** One thing the user may add to their profile from GitHub. Nothing is added without their selection. */
export type GithubProposal =
  | {
      kind: "project";
      /** Stable selection key: `repo:${repo.id}`. */
      key: string;
      title: string; // repo name, verbatim
      description: string | null; // GitHub's description, verbatim (never rewritten)
      skills: string[]; // top languages + detected technologies
      evidenceUrl: string; // repo htmlUrl
      startDate: string | null; // "YYYY-MM-01" from createdAt
      endDate: string | null; // from pushedAt unless the repo is still active (isCurrent)
      isCurrent: boolean; // pushed within the last 90 days and not archived
      /**
       * The profile already has this project: any entry (any source) with the same
       * evidence URL (case-insensitive), or a project with the same folded title.
       * Known gap: a repo renamed AND retitled by the user can still be proposed again.
       */
      alreadyInProfile: boolean;
    }
  | {
      kind: "skill";
      /** `skill:${folded language name}`. */
      key: string;
      title: string; // language name as GitHub reports it
      /** Share of the user's public code bytes, 0-1, for display only. */
      share: number;
      /** A skill entry with the same (folded) title already exists. */
      alreadyInProfile: boolean;
    };

/** A repo is "current" when it was pushed within this many days of `now`. */
export const CURRENT_WINDOW_DAYS = 90;
/** A language becomes a project skill at this share of that repo's bytes (percent), at most MAX_PROJECT_LANGUAGES. */
export const PROJECT_LANGUAGE_MIN_PERCENT = 10;
export const MAX_PROJECT_LANGUAGES = 5;
/** A language becomes a skill proposal at this share of all bytes (percent). */
export const SKILL_MIN_PERCENT = 5;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_SKILL_LENGTH = 40; // parseItemForm's limit for one skill
const MAX_SKILLS = 30; // parseItemForm's limit per entry

/** "YYYY-MM-01" (UTC) from an ISO timestamp, or null if it is not a date. */
function monthStart(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** Language -> bytes with junk entries removed; sorted by bytes, then name, so the output is stable. */
function cleanLanguages(languages: Record<string, number>): [string, number][] {
  return Object.entries(languages ?? {})
    .filter(([name, bytes]) => name.trim() !== "" && typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"));
}

function foldKey(text: string): string {
  return foldCase(text.trim());
}

/**
 * Proposals from a snapshot and the user's current profile entries: one
 * project per repo (archived ones too, but isCurrent=false), one skill per
 * language with at least 5% of the bytes across repos. Never invents a field:
 * everything comes from the snapshot. Projects come first (most recently
 * pushed first), then skills (largest share first). Pure; `now` is injectable.
 */
export function buildProposals(
  repos: GithubRepoSnapshot[],
  existing: { type: string; title: string; source: string; evidenceUrl: string | null }[],
  now: Date = new Date(),
): GithubProposal[] {
  const urlKey = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  const knownUrls = new Set(existing.filter((e) => e.evidenceUrl).map((e) => urlKey(e.evidenceUrl as string)));
  const projectTitles = new Set(existing.filter((e) => e.type === "project").map((e) => foldKey(e.title)));
  const existingSkills = new Set(existing.filter((e) => e.type === "skill").map((e) => foldKey(e.title)));

  const byPushed = [...repos].sort((a, b) => {
    const pa = a.pushedAt ? Date.parse(a.pushedAt) : -Infinity;
    const pb = b.pushedAt ? Date.parse(b.pushedAt) : -Infinity;
    return (Number.isNaN(pb) ? -Infinity : pb) - (Number.isNaN(pa) ? -Infinity : pa) || a.name.localeCompare(b.name, "en");
  });

  const projects: GithubProposal[] = byPushed.map((repo) => {
    const langs = cleanLanguages(repo.languages);
    const total = langs.reduce((sum, [, bytes]) => sum + bytes, 0);
    const topLanguages = langs
      .filter(([, bytes]) => bytes * 100 >= total * PROJECT_LANGUAGE_MIN_PERCENT)
      .slice(0, MAX_PROJECT_LANGUAGES)
      .map(([name]) => name);

    const seen = new Set<string>();
    const skills: string[] = [];
    for (const raw of [...topLanguages, ...(repo.technologies ?? [])]) {
      const s = raw.trim();
      const k = foldKey(s);
      if (!s || s.length > MAX_SKILL_LENGTH || seen.has(k)) continue;
      seen.add(k);
      skills.push(s);
      if (skills.length >= MAX_SKILLS) break;
    }

    const startDate = monthStart(repo.createdAt);
    const pushed = repo.pushedAt ? Date.parse(repo.pushedAt) : NaN;
    const isCurrent =
      !repo.archived && startDate !== null && !Number.isNaN(pushed) && now.getTime() - pushed <= CURRENT_WINDOW_DAYS * DAY_MS;
    let endDate: string | null = null;
    if (!isCurrent) {
      endDate = monthStart(repo.pushedAt);
      if (endDate && startDate && endDate < startDate) endDate = null;
    }

    return {
      kind: "project",
      key: `repo:${repo.id}`,
      title: repo.name,
      description: repo.description,
      skills,
      evidenceUrl: repo.htmlUrl,
      startDate,
      endDate,
      isCurrent,
      alreadyInProfile: knownUrls.has(urlKey(repo.htmlUrl)) || projectTitles.has(foldKey(repo.name)),
    };
  });

  // Skills: bytes per language across all repos (languages that differ only in case are one language).
  const totals = new Map<string, { name: string; bytes: number }>();
  for (const repo of byPushed) {
    for (const [name, bytes] of cleanLanguages(repo.languages)) {
      const k = foldKey(name);
      const cur = totals.get(k);
      if (cur) cur.bytes += bytes;
      else totals.set(k, { name: name.trim(), bytes });
    }
  }
  const allBytes = [...totals.values()].reduce((sum, l) => sum + l.bytes, 0);
  const skills: GithubProposal[] = [...totals.entries()]
    .filter(([, l]) => l.bytes * 100 >= allBytes * SKILL_MIN_PERCENT)
    .sort((a, b) => b[1].bytes - a[1].bytes || a[1].name.localeCompare(b[1].name, "en"))
    .map(([k, l]) => ({
      kind: "skill" as const,
      key: `skill:${k}`,
      title: l.name,
      share: l.bytes / allBytes,
      alreadyInProfile: existingSkills.has(k),
    }));

  return [...projects, ...skills];
}

/* -------------------------------------------------------------------------- */
/*  Reading a user's repositories through a client                            */
/* -------------------------------------------------------------------------- */

/** Repositories read at once during a refresh (requests are also limited inside the real client). */
export const REPO_CONCURRENCY = 8;

/** Minimum time between two refreshes of one user (each costs a few requests per repo). */
export const REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
/** A refresh claims the user for this long; a crashed process just lets the claim expire. Must exceed REFRESH_DEADLINE_MS. */
export const REFRESH_LEASE_TTL_MS = 120_000;
/** The whole crawl is cancelled after this long. */
export const REFRESH_DEADLINE_MS = 90_000;

/** Whole minutes (rounded up, at least 1) until a refresh is allowed again, or 0 when it is allowed now. */
export function refreshWaitMinutes(fetchedAt: Date | null, now: Date, cooldownMs: number = REFRESH_COOLDOWN_MS): number {
  if (!fetchedAt) return 0;
  // Capped at the cooldown, so a fetchedAt in the future (clock skew) cannot block for longer.
  const left = Math.min(cooldownMs, fetchedAt.getTime() + cooldownMs - now.getTime());
  return left > 0 ? Math.max(1, Math.ceil(left / 60_000)) : 0;
}

/**
 * May a refresh start? `leaseStartedAt` is the start of the user's current
 * refresh claim (null: none). A live claim (younger than the TTL) wins over the
 * cooldown; an expired one is ignored.
 */
export function refreshDecision(input: {
  leaseStartedAt: Date | null;
  fetchedAt: Date | null;
  now: Date;
  leaseTtlMs?: number;
  cooldownMs?: number;
}): { allowed: true } | { allowed: false; reason: "running" } | { allowed: false; reason: "cooldown"; minutes: number } {
  const ttl = input.leaseTtlMs ?? REFRESH_LEASE_TTL_MS;
  if (input.leaseStartedAt) {
    const age = input.now.getTime() - input.leaseStartedAt.getTime();
    // A claim dated in the future (clock skew) counts as just started, never as eternal.
    if (age < ttl && age > -ttl) return { allowed: false, reason: "running" };
  }
  const minutes = refreshWaitMinutes(input.fetchedAt, input.now, input.cooldownMs ?? REFRESH_COOLDOWN_MS);
  return minutes > 0 ? { allowed: false, reason: "cooldown", minutes } : { allowed: true };
}

/** A refresh with more unreadable files than this is thrown away, so a degraded crawl never replaces good data. */
export function maxSkippedFiles(repoCount: number): number {
  return Math.max(10, Math.ceil(repoCount * 0.2));
}

/** True for failures worth skipping a single file over (never for 401 / rate limits / our own abort). */
function isSkippable(e: unknown): boolean {
  return e instanceof GithubError && (e.kind === "network" || e.kind === "unexpected" || e.kind === "forbidden");
}

const lc = (s: string) => s.toLowerCase();

export type CollectResult = {
  login: string;
  repos: GithubRepoSnapshot[];
  /** Root listings or manifest files that could not be read (5xx or network). Their technologies are simply missing. */
  skippedFiles: number;
};

/**
 * Reads the user's own public, non-fork repositories (at most MAX_REPOS) with
 * their languages and the technologies found in their manifest files.
 *
 * Only repositories whose owner is the login (case-insensitive) and whose
 * html_url is exactly https://github.com/<full_name> are kept. Per repo: one
 * languages request, one root listing, and a read of each MANIFEST_FILES entry
 * that the listing shows (typically 3 to 4 requests in all).
 *
 * The first failure of /user, the listing or a languages request aborts the
 * whole refresh: a shared AbortController stops every worker from taking another
 * repo, and the signal passed to the client cancels queued and in-flight
 * requests; the first error is then thrown and nothing is returned. A failing
 * root listing or manifest file (5xx, network) only counts in `skippedFiles`
 * (a technology is missing, never invented), but more than
 * maxSkippedFiles(repos) of them fails the refresh too (the caller keeps the
 * old data); 401 and rate limits always abort. `deadlineMs` (default
 * REFRESH_DEADLINE_MS) bounds the whole crawl; `signal` lets the caller cancel.
 */
export async function collectGithubRepos(
  client: GithubClient,
  options: { deadlineMs?: number; signal?: AbortSignal } = {},
): Promise<CollectResult> {
  const controller = new AbortController();
  const { signal } = controller;
  const state: { failed: boolean; error?: unknown } = { failed: false };
  const fail = (error: unknown) => {
    if (!state.failed) {
      state.failed = true;
      state.error = error;
    }
    controller.abort();
  };
  AbortSignal.timeout(options.deadlineMs ?? REFRESH_DEADLINE_MS).addEventListener(
    "abort",
    () => fail(new GithubError("network", "GitHub took too long to answer. Try again later.")),
    { once: true },
  );
  options.signal?.addEventListener("abort", () => fail(new GithubError("aborted", "The refresh was cancelled.")), { once: true });
  if (options.signal?.aborted) fail(new GithubError("aborted", "The refresh was cancelled."));

  // Rejects with the first failure the moment the deadline or any abort fires, even when the
  // client ignores the signal and never settles (the pending work is then simply abandoned).
  const cancelled = new Promise<never>((_resolve, reject) => {
    const settle = () => reject(state.error);
    if (signal.aborted) settle();
    else signal.addEventListener("abort", settle, { once: true });
  });
  cancelled.catch(() => {});

  let login = "";
  let listing: Awaited<ReturnType<GithubClient["listOwnPublicRepos"]>> = [];
  try {
    await Promise.race([
      (async () => {
        login = await client.login(signal);
        listing = await client.listOwnPublicRepos(signal);
      })(),
      cancelled,
    ]);
  } catch (e) {
    fail(e);
    throw state.error;
  }
  const own = listing
    .filter((r) => !r.fork)
    .filter((r) => lc(r.fullName.split("/")[0] ?? "") === lc(login))
    .filter((r) => lc(r.htmlUrl) === lc(`https://github.com/${r.fullName}`))
    .slice(0, MAX_REPOS);

  const repos = new Array<GithubRepoSnapshot>(own.length);
  const skipCap = maxSkippedFiles(own.length);
  let skippedFiles = 0;
  let next = 0;

  const optional = async <T>(read: () => Promise<T | null>): Promise<T | null> => {
    try {
      return await read();
    } catch (e) {
      if (signal.aborted || !isSkippable(e)) throw e;
      skippedFiles++;
      if (skippedFiles > skipCap) {
        fail(new GithubError("unexpected", "GitHub didn't return enough of your files; your previous data was kept. Try again later."));
      }
      return null;
    }
  };

  const readRepo = async (r: (typeof own)[number]): Promise<GithubRepoSnapshot> => {
    const { fork, ...rest } = r;
    void fork;
    const languages = await client.languages(r.fullName, signal);
    const names = await optional(() => client.listRootFiles(r.fullName, signal));
    const wanted = MANIFEST_FILES.filter((path) => names?.includes(path));
    const texts = await Promise.all(wanted.map((path) => optional(() => client.readFile(r.fullName, path, signal))));
    const files: ManifestFiles = {};
    wanted.forEach((path, i) => {
      const text = texts[i];
      if (text !== null) files[path] = text;
    });
    return { ...rest, languages, technologies: detectTechnologies(files) };
  };

  const worker = async () => {
    while (!signal.aborted && next < own.length) {
      const i = next++;
      try {
        repos[i] = await readRepo(own[i]);
      } catch (e) {
        fail(e);
        return;
      }
    }
  };
  await Promise.race([
    Promise.all(Array.from({ length: Math.min(REPO_CONCURRENCY, own.length) }, worker)),
    cancelled,
  ]);
  if (state.failed) throw state.error;
  return { login, repos, skippedFiles };
}

/** Totals stored next to the repos: bytes and repo count per language, repo count per technology. */
export function aggregateSnapshot(repos: GithubRepoSnapshot[]): {
  languages: Record<string, { bytes: number; repos: number }>;
  technologies: Record<string, { repos: number }>;
} {
  const languages = new Map<string, { bytes: number; repos: number }>();
  const technologies = new Map<string, { repos: number }>();
  for (const repo of repos) {
    for (const [name, bytes] of cleanLanguages(repo.languages)) {
      const cur = languages.get(name) ?? { bytes: 0, repos: 0 };
      cur.bytes += bytes;
      cur.repos += 1;
      languages.set(name, cur);
    }
    for (const tech of new Set(repo.technologies)) {
      const cur = technologies.get(tech) ?? { repos: 0 };
      cur.repos += 1;
      technologies.set(tech, cur);
    }
  }
  return { languages: Object.fromEntries(languages), technologies: Object.fromEntries(technologies) };
}
