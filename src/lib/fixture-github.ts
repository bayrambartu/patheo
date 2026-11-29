import type { GithubClient, GithubRepoListing } from "./github";

/**
 * A deterministic stand-in for GitHub: a fixed login, six repositories (one
 * fork, one archived, one without a description) and a few manifest files. It
 * never touches the network and never reads the clock: every date is a
 * constant. It only runs when GITHUB_FIXTURE=1 is set AND the user has a linked
 * GitHub account row (tests insert one); setting it on a real deployment would
 * show users repositories that are not theirs, so it is for local development
 * and tests only.
 *
 * Note: whether a project counts as "current" depends on the real clock at
 * import time (pushed within 90 days), so tests must not assert it for the
 * fixture's dated repos.
 */

export const FIXTURE_LOGIN = "fixture-user";

type FixtureRepo = {
  listing: GithubRepoListing;
  languages: Record<string, number>;
  files: Record<string, string>;
};

const repo = (
  id: number,
  name: string,
  over: Partial<GithubRepoListing>,
): GithubRepoListing => ({
  id: String(id),
  name,
  fullName: `${FIXTURE_LOGIN}/${name}`,
  description: null,
  htmlUrl: `https://github.com/${FIXTURE_LOGIN}/${name}`,
  topics: [],
  createdAt: "2024-01-15T09:00:00Z",
  pushedAt: "2026-11-20T09:00:00Z",
  archived: false,
  fork: false,
  ...over,
});

const REPOS: FixtureRepo[] = [
  {
    listing: repo(1001, "patheo-web", {
      description: "Job-search agenda and tailored CVs",
      topics: ["nextjs", "careers"],
      createdAt: "2024-02-10T10:00:00Z",
      pushedAt: "2026-11-20T09:00:00Z",
    }),
    languages: { TypeScript: 120000, CSS: 9000, JavaScript: 1500 },
    files: {
      "package.json": JSON.stringify({
        name: "patheo-web",
        dependencies: { react: "^19.0.0", next: "^16.0.0", "left-pad-ish": "1.0.0" },
        devDependencies: { typescript: "^5.6.0" },
      }),
    },
  },
  {
    listing: repo(1002, "go-url-shortener", {
      description: "A tiny URL shortener written in Go",
      createdAt: "2023-06-01T08:00:00Z",
      pushedAt: "2025-03-14T12:00:00Z",
    }),
    languages: { Go: 48000 },
    files: {
      "go.mod": "module github.com/fixture-user/go-url-shortener\n\ngo 1.22\n\nrequire github.com/gin-gonic/gin v1.10.0\n",
    },
  },
  {
    listing: repo(1003, "django-blog", {
      description: null,
      createdAt: "2022-09-05T07:30:00Z",
      pushedAt: "2024-08-02T16:00:00Z",
    }),
    languages: { Python: 30000, HTML: 8000, Dockerfile: 400 },
    files: {
      Dockerfile: "FROM python:3.12-slim\nWORKDIR /app\nCOPY . .\nRUN pip install -r requirements.txt\n",
      "requirements.txt": "Django>=4.2\ngunicorn==22.0.0\n# a comment\n",
    },
  },
  {
    listing: repo(1004, "old-experiments", {
      description: "Early experiments",
      createdAt: "2021-09-12T11:00:00Z",
      pushedAt: "2022-05-03T11:00:00Z",
      archived: true,
    }),
    languages: { Python: 2000, Shell: 500 },
    files: {},
  },
  {
    // A fork: the caller must skip it. Its huge byte count would distort the language shares if it leaked in.
    listing: repo(1005, "forked-library", {
      description: "Not my code",
      createdAt: "2025-01-02T10:00:00Z",
      pushedAt: "2025-01-02T10:00:00Z",
      fork: true,
    }),
    languages: { JavaScript: 5000000 },
    files: { "package.json": JSON.stringify({ dependencies: { express: "^4.0.0" } }) },
  },
  {
    listing: repo(1006, "dotfiles", {
      description: "My shell and editor setup",
      createdAt: "2020-04-20T10:00:00Z",
      pushedAt: "2026-02-01T10:00:00Z",
    }),
    languages: { Shell: 6000, Lua: 3000 },
    files: {},
  },
];

/** Fresh copies on every call, so a caller cannot change the fixture for the next one. */
export function fixtureGithubClient(): GithubClient {
  const find = (fullName: string) => REPOS.find((r) => r.listing.fullName === fullName);
  return {
    async login() {
      return FIXTURE_LOGIN;
    },
    async listOwnPublicRepos() {
      return REPOS.map((r) => ({ ...r.listing, topics: [...r.listing.topics] }));
    },
    async languages(fullName) {
      return { ...(find(fullName)?.languages ?? {}) };
    },
    /** Files only; a repo with no manifest files lists just a README, like a real one. */
    async listRootFiles(fullName) {
      const r = find(fullName);
      return r ? ["README.md", ...Object.keys(r.files)] : null;
    },
    async readFile(fullName, path) {
      return find(fullName)?.files[path] ?? null;
    },
  };
}
