import { GithubError, MAX_REPOS, type GithubClient, type GithubErrorKind, type GithubRepoListing } from "./github";

/**
 * The real GitHub client: plain fetch against https://api.github.com with the
 * user's own OAuth token. No server-only import so it can be unit-tested with a
 * stubbed global fetch (tests never reach the network).
 *
 * Rules:
 *  - Only public data of the token's owner is read (visibility=public,
 *    affiliation=owner); no scope beyond the default sign-in scopes is needed.
 *  - The token is sent only to https://api.github.com (a pagination link that
 *    points anywhere else is refused) and is never logged. Error messages are
 *    fixed texts: response bodies are never read into them.
 *  - Every request has a timeout, and at most MAX_CONCURRENT run at once
 *    (shared by everything made through one client).
 */

// The error class lives in github.ts (pure, shared with collectGithubRepos); re-exported for callers.
export { GithubError, type GithubErrorKind };

const API = "https://api.github.com";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_CONCURRENT = 4;
/** Files larger than this are not read (a manifest is a few KB). */
export const MAX_FILE_BYTES = 200 * 1024;
/** Hard stop on listing pages (100 repos each), whatever the forks do to the count. */
const MAX_PAGES = 5;
const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function timeOf(d: Date): string {
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function rateLimitError(res: Response): GithubError {
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  const retryAfter = Number(res.headers.get("retry-after"));
  let resetAt: Date | null = null;
  if (Number.isFinite(retryAfter) && retryAfter > 0) resetAt = new Date(Date.now() + retryAfter * 1000);
  else if (Number.isFinite(reset) && reset > 0) resetAt = new Date(reset * 1000);
  return new GithubError(
    "rate_limited",
    resetAt
      ? `GitHub's request limit was reached. Try again after ${timeOf(resetAt)}.`
      : "GitHub's request limit was reached. Try again in a little while.",
    resetAt,
  );
}

const isRateLimited = (res: Response) =>
  res.status === 429 ||
  res.headers.get("x-ratelimit-remaining") === "0" ||
  res.headers.get("retry-after") !== null;

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** A repo from GET /user/repos, checked field by field; null when it is not usable. */
function toListing(raw: unknown): (GithubRepoListing & { private: boolean }) | null {
  if (!isRecord(raw)) return null;
  const { id, name, full_name, description, html_url, topics, created_at, pushed_at, archived, fork } = raw;
  if (typeof id !== "number" && typeof id !== "string") return null;
  if (typeof name !== "string" || typeof full_name !== "string" || !FULL_NAME.test(full_name)) return null;
  if (typeof html_url !== "string" || html_url.toLowerCase() !== `https://github.com/${full_name}`.toLowerCase()) return null;
  if (typeof created_at !== "string") return null;
  return {
    id: String(id),
    name,
    fullName: full_name,
    description: typeof description === "string" ? description : null,
    htmlUrl: html_url,
    topics: Array.isArray(topics) ? topics.filter((t): t is string => typeof t === "string") : [],
    createdAt: created_at,
    pushedAt: typeof pushed_at === "string" ? pushed_at : null,
    archived: archived === true,
    fork: fork === true,
    private: raw.private === true,
  };
}

/** Next page URL from a Link header, or null. */
function nextLink(res: Response): string | null {
  const header = res.headers.get("link");
  if (!header) return null;
  for (const part of header.split(",")) {
    const m = /<([^>]+)>\s*;\s*rel="next"/.exec(part);
    if (m) return m[1];
  }
  return null;
}

export function createGithubClient(token: string): GithubClient {
  let active = 0;
  const waiting: (() => void)[] = [];
  async function slot<T>(fn: () => Promise<T>): Promise<T> {
    // A slot is handed straight to the next waiter (active is not decremented), so the
    // limit holds even when a new request arrives between a release and the wake-up.
    if (active < MAX_CONCURRENT) active++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await fn();
    } finally {
      const nextWaiter = waiting.shift();
      if (nextWaiter) nextWaiter();
      else active--;
    }
  }

  /** One authenticated GET. Throws GithubError for 401, 5xx, rate limits and network failures; returns other statuses. */
  async function get(urlOrPath: string, signal?: AbortSignal): Promise<Response> {
    const url = urlOrPath.startsWith("https://") ? urlOrPath : `${API}${urlOrPath}`;
    if (!url.startsWith(`${API}/`)) throw new GithubError("unexpected", "GitHub returned an unexpected link.");
    let res: Response;
    try {
      res = await slot(() => {
        // Queued requests give up here once the caller has cancelled.
        if (signal?.aborted) throw new GithubError("aborted", "The request was cancelled.");
        return fetch(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Patheo",
          },
          cache: "no-store",
          redirect: "manual", // never follow: the token must not leave api.github.com
          signal: signal
            ? AbortSignal.any([AbortSignal.timeout(REQUEST_TIMEOUT_MS), signal])
            : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      });
    } catch (e) {
      if (e instanceof GithubError) throw e;
      if (signal?.aborted) throw new GithubError("aborted", "The request was cancelled.");
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new GithubError(
        "network",
        timedOut ? "GitHub took too long to answer. Try again." : "Could not reach GitHub. Try again in a moment.",
      );
    }
    if (res.status === 401) {
      throw new GithubError("unauthorized", "GitHub no longer accepts the saved connection. Disconnect GitHub and connect it again.");
    }
    if ((res.status === 403 || res.status === 429) && isRateLimited(res)) throw rateLimitError(res);
    if (res.status >= 500) throw new GithubError("unexpected", "GitHub is having trouble right now. Try again later.");
    return res;
  }

  async function json(res: Response): Promise<unknown> {
    try {
      return await res.json();
    } catch {
      throw new GithubError("unexpected", "GitHub sent an answer Patheo could not read.");
    }
  }

  function checkedName(fullName: string): string {
    if (!FULL_NAME.test(fullName) || fullName.split("/").some((part) => part === "." || part === "..")) throw new GithubError("unexpected", "Not a valid repository name.");
    return fullName;
  }

  return {
    async login(signal) {
      const res = await get("/user", signal);
      if (res.status !== 200) throw new GithubError("unexpected", "GitHub did not return your account.");
      const body = await json(res);
      if (!isRecord(body) || typeof body.login !== "string" || !body.login) {
        throw new GithubError("unexpected", "GitHub did not return your account.");
      }
      return body.login;
    },

    /**
     * Pages are followed until MAX_REPOS non-fork repositories are collected (forks are
     * returned too, the caller drops them) or MAX_PAGES pages were read. Sorted by last push,
     * so the cap keeps the most recently active repositories.
     */
    async listOwnPublicRepos(signal) {
      const out: GithubRepoListing[] = [];
      let nonForks = 0;
      let url: string | null = "/user/repos?visibility=public&affiliation=owner&sort=pushed&direction=desc&per_page=100";
      for (let page = 0; url && page < MAX_PAGES && nonForks < MAX_REPOS; page++) {
        const res = await get(url, signal);
        if (res.status !== 200) throw new GithubError("unexpected", "GitHub did not return your repositories.");
        const body = await json(res);
        if (!Array.isArray(body)) throw new GithubError("unexpected", "GitHub did not return your repositories.");
        for (const raw of body) {
          const repo = toListing(raw);
          if (!repo || repo.private) continue;
          const { private: _private, ...listing } = repo;
          void _private;
          out.push(listing);
          if (!listing.fork) nonForks++;
        }
        url = nextLink(res);
      }
      return out;
    },

    /** A repo that disappeared, moved or is blocked (404/403/451/3xx) counts as having no language data. */
    async languages(fullName, signal) {
      const res = await get(`/repos/${checkedName(fullName)}/languages`, signal);
      if (res.status === 404 || res.status === 403 || res.status === 451 || (res.status >= 300 && res.status < 400)) return {};
      if (res.status !== 200) throw new GithubError("unexpected", "GitHub did not return a repository's languages.");
      const body = await json(res);
      if (!isRecord(body)) return {};
      const out: Record<string, number> = {};
      for (const [lang, bytes] of Object.entries(body)) {
        if (typeof bytes === "number" && Number.isFinite(bytes) && bytes > 0) out[lang] = bytes;
      }
      return out;
    },

    /** File names in the root; null for an empty or missing repository, or a moved/blocked one. One request. */
    async listRootFiles(fullName, signal) {
      const res = await get(`/repos/${checkedName(fullName)}/contents/`, signal);
      if (res.status === 404 || res.status === 403 || res.status === 451 || (res.status >= 300 && res.status < 400)) return null;
      if (res.status !== 200) throw new GithubError("unexpected", "GitHub did not return a file list.");
      const body = await json(res);
      if (!Array.isArray(body)) return null;
      return body
        .filter((e): e is Record<string, unknown> => isRecord(e) && e.type === "file" && typeof e.name === "string")
        .map((e) => e.name as string);
    },

    /** null for a missing file, a directory, a file over MAX_FILE_BYTES, or a moved/blocked repo. */
    async readFile(fullName, path, signal) {
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      const res = await get(`/repos/${checkedName(fullName)}/contents/${encoded}`, signal);
      if (res.status === 404 || res.status === 403 || res.status === 451 || (res.status >= 300 && res.status < 400)) return null;
      if (res.status !== 200) throw new GithubError("unexpected", "GitHub did not return a file.");
      const body = await json(res);
      if (!isRecord(body) || body.type !== "file") return null;
      if (typeof body.size === "number" && body.size > MAX_FILE_BYTES) return null;
      if (body.encoding !== "base64" || typeof body.content !== "string") return null;
      const bytes = Buffer.from(body.content.replace(/\s/g, ""), "base64");
      if (bytes.length > MAX_FILE_BYTES) return null;
      return bytes.toString("utf8");
    },
  };
}
