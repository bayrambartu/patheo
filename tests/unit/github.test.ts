import assert from "node:assert/strict";
import {
  MAX_REPOS,
  aggregateSnapshot,
  buildProposals,
  REFRESH_COOLDOWN_MS,
  REFRESH_DEADLINE_MS,
  REFRESH_LEASE_TTL_MS,
  REPO_CONCURRENCY,
  maxSkippedFiles,
  refreshDecision,
  collectGithubRepos,
  detectTechnologies,
  refreshWaitMinutes,
  type GithubClient,
  type GithubProposal,
  type GithubRepoSnapshot,
} from "../../src/lib/github";
import { GithubError, createGithubClient } from "../../src/lib/github-client";
import { fixtureGithubClient } from "../../src/lib/fixture-github";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };
// Async checks run one after another after the synchronous ones (tsx compiles this file as CommonJS: no top-level await).
const queue: (() => Promise<void>)[] = [];
const ta = (name: string, fn: () => Promise<void>) => { queue.push(async () => { await fn(); n++; console.log("  PASS ", name); }); };

/* -------------------------------------------------------------------------- */
console.log("== detectTechnologies");

t("package.json: React, Next.js, TypeScript from dependencies and devDependencies, sorted", () => {
  const pkg = JSON.stringify({ dependencies: { react: "1", next: "1", zod: "3" }, devDependencies: { typescript: "5" } });
  assert.deepEqual(detectTechnologies({ "package.json": pkg }), ["Next.js", "React", "TypeScript"]);
});
t("package.json: unknown dependencies are ignored and never echoed", () => {
  const out = detectTechnologies({ "package.json": JSON.stringify({ dependencies: { "my-secret-internal-lib": "1", lodash: "4" } }) });
  assert.deepEqual(out, []);
});
t("package.json: invalid JSON, arrays and non-objects contribute nothing", () => {
  assert.deepEqual(detectTechnologies({ "package.json": "{ not json" }), []);
  assert.deepEqual(detectTechnologies({ "package.json": "[]" }), []);
  assert.deepEqual(detectTechnologies({ "package.json": JSON.stringify({ dependencies: ["react"] }) }), []);
  assert.deepEqual(detectTechnologies({ "package.json": "" }), []);
});
t("package.json: react and react-dom are one React; dependency names are matched case-insensitively once", () => {
  const out = detectTechnologies({ "package.json": JSON.stringify({ dependencies: { react: "1", "react-dom": "1" }, peerDependencies: { react: "1" } }) });
  assert.deepEqual(out, ["React"]);
});
t("inherited Object.prototype names are not technologies and do not crash (package.json, Cargo.toml, requirements, pyproject)", () => {
  const names = ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"];
  const pkg = `{"dependencies":{${names.map((n) => `"${n}":"1"`).join(",")}},"devDependencies":{"react":"1"}}`;
  assert.deepEqual(detectTechnologies({ "package.json": pkg }), ["React"]);
  assert.deepEqual(detectTechnologies({ "Cargo.toml": `[dependencies]\n${names.filter((n) => n !== "__proto__").map((n) => `${n} = "1"`).join("\n")}\n[dependencies.constructor]\nversion = "1"\n` }), ["Rust"]);
  assert.deepEqual(detectTechnologies({ "requirements.txt": `${names.join("\n")}\nflask\n` }), ["Flask"]);
  assert.deepEqual(detectTechnologies({ "pyproject.toml": `[project]\ndependencies = ["constructor", "toString>=1", "django"]\n[tool.poetry.dependencies]\nconstructor = "1"\n` }), ["Django"]);
});
t("go.mod: Go plus known modules, unknown modules ignored", () => {
  const gomod = "module example.com/x\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0\n\tgorm.io/gorm v1.25.0 // indirect\n\texample.com/private/lib v1.0.0\n)\n";
  assert.deepEqual(detectTechnologies({ "go.mod": gomod }), ["GORM", "Gin", "Go"].sort((a, b) => a.localeCompare(b, "en")));
});
t("go.mod without a module line is not Go", () => {
  assert.deepEqual(detectTechnologies({ "go.mod": "hello" }), []);
});
t("requirements.txt: Django, Flask, pandas with versions, extras, comments, options", () => {
  const txt = "# deps\n-r other.txt\nDjango>=4.2\nflask[async]==3.0\nPandas ; python_version>'3'\nrequests\ngit+https://example.com/x.git\n";
  assert.deepEqual(detectTechnologies({ "requirements.txt": txt }), ["Django", "Flask", "pandas"]);
});
t("requirements.txt: scikit_learn and scikit-learn.x spellings normalise", () => {
  assert.deepEqual(detectTechnologies({ "requirements.txt": "scikit_learn==1.5\nFastAPI\n" }), ["FastAPI", "scikit-learn"]);
});
t("pyproject.toml: PEP 621 array and Poetry table, but not prose that mentions a name", () => {
  const toml = [
    "[project]",
    'name = "django"',
    'description = "a flask thing"',
    "dependencies = [",
    '  "fastapi>=0.110",',
    '  "uvicorn[standard]",',
    "]",
    "",
    "[tool.poetry.dependencies]",
    'python = "^3.11"',
    'pandas = "^2.0"',
    "",
    "[tool.other]",
    'django = "x"',
  ].join("\n");
  assert.deepEqual(detectTechnologies({ "pyproject.toml": toml }), ["FastAPI", "pandas"]);
});
t("pyproject.toml: one-line dependencies array", () => {
  assert.deepEqual(detectTechnologies({ "pyproject.toml": '[project]\ndependencies = ["flask>=3", "x"]\n' }), ["Flask"]);
});
t("Cargo.toml: Rust and known crates, from both table styles", () => {
  const toml = '[package]\nname = "x"\n\n[dependencies]\ntokio = { version = "1" }\nserde = "1"\n\n[dependencies.axum]\nversion = "0.7"\n';
  assert.deepEqual(detectTechnologies({ "Cargo.toml": toml }), ["Axum", "Rust", "Tokio"]);
  assert.deepEqual(detectTechnologies({ "Cargo.toml": "nonsense" }), []);
});
t("pom.xml: Java, and Spring when a Spring artifact is used", () => {
  assert.deepEqual(detectTechnologies({ "pom.xml": "<project><dependencies></dependencies></project>" }), ["Java"]);
  assert.deepEqual(
    detectTechnologies({ "pom.xml": "<project><groupId>org.springframework.boot</groupId></project>" }),
    ["Java", "Spring"],
  );
  assert.deepEqual(detectTechnologies({ "pom.xml": "garbage" }), []);
});
t("build.gradle: Java only when it is a java build; Spring from artifacts", () => {
  assert.deepEqual(detectTechnologies({ "build.gradle": "plugins { id 'java' }\ndependencies { implementation 'org.springframework.boot:spring-boot-starter' }" }), ["Java", "Spring"]);
  assert.deepEqual(detectTechnologies({ "build.gradle": "plugins { id 'org.jetbrains.kotlin.jvm' }" }), []);
});
t("Gemfile: Ruby, Rails", () => {
  assert.deepEqual(detectTechnologies({ Gemfile: "source 'https://rubygems.org'\ngem 'rails', '~> 7.1'\n" }), ["Rails", "Ruby"]);
  assert.deepEqual(detectTechnologies({ Gemfile: "hello" }), []);
});
t("composer.json: PHP, Laravel, Symfony; invalid JSON ignored", () => {
  const json = JSON.stringify({ require: { "laravel/framework": "^11", "symfony/console": "^7", "acme/x": "1" } });
  assert.deepEqual(detectTechnologies({ "composer.json": json }), ["Laravel", "PHP", "Symfony"]);
  assert.deepEqual(detectTechnologies({ "composer.json": "{" }), []);
});
t("Dockerfile: Docker only with a FROM line", () => {
  assert.deepEqual(detectTechnologies({ Dockerfile: "FROM node:22\nRUN npm ci\n" }), ["Docker"]);
  assert.deepEqual(detectTechnologies({ Dockerfile: "just text" }), []);
});
t("several manifests are merged, deduplicated and sorted", () => {
  const out = detectTechnologies({
    "package.json": JSON.stringify({ dependencies: { vue: "3" } }),
    Dockerfile: "FROM node\n",
    "requirements.txt": "django\n",
  });
  assert.deepEqual(out, ["Django", "Docker", "Vue"]);
});
t("no files, empty and whitespace-only files give no technologies", () => {
  assert.deepEqual(detectTechnologies({}), []);
  assert.deepEqual(detectTechnologies({ "package.json": "  \n", Dockerfile: "" }), []);
});

/* -------------------------------------------------------------------------- */
console.log("== buildProposals");

const NOW = new Date("2026-11-29T12:00:00Z");
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString();

const repo = (over: Partial<GithubRepoSnapshot> = {}): GithubRepoSnapshot => ({
  id: "1",
  name: "app",
  fullName: "me/app",
  description: "Does things",
  htmlUrl: "https://github.com/me/app",
  languages: { TypeScript: 1000 },
  technologies: [],
  topics: [],
  createdAt: "2024-03-15T10:00:00Z",
  pushedAt: iso(new Date(NOW.getTime() - 10 * DAY)),
  archived: false,
  ...over,
});
const projects = (ps: GithubProposal[]) => ps.filter((p): p is Extract<GithubProposal, { kind: "project" }> => p.kind === "project");
const skillsOf = (ps: GithubProposal[]) => ps.filter((p): p is Extract<GithubProposal, { kind: "skill" }> => p.kind === "skill");

t("a project carries only snapshot data; description is verbatim, null stays null", () => {
  const verbatim = "  Weird   spacing & ÇÖ,  trailing ";
  const [a, b] = projects(buildProposals([repo({ id: "1", description: verbatim }), repo({ id: "2", name: "b", htmlUrl: "https://github.com/me/b", description: null, pushedAt: "2020-01-01T00:00:00Z" })], [], NOW));
  assert.equal(a.description, verbatim);
  assert.equal(b.description, null);
  assert.equal(a.title, "app");
  assert.equal(a.key, "repo:1");
  assert.equal(a.evidenceUrl, "https://github.com/me/app");
  assert.deepEqual(Object.keys(a).sort(), ["alreadyInProfile", "description", "endDate", "evidenceUrl", "isCurrent", "key", "kind", "skills", "startDate", "title"]);
});
t("dates: startDate is createdAt's month (UTC), endDate is pushedAt's month when not current", () => {
  const [p] = projects(buildProposals([repo({ createdAt: "2024-03-31T23:30:00Z", pushedAt: "2025-01-15T00:00:00Z" })], [], NOW));
  assert.equal(p.startDate, "2024-03-01");
  assert.equal(p.endDate, "2025-01-01");
  assert.equal(p.isCurrent, false);
});
t("a UTC month boundary is not shifted by the local time zone", () => {
  const [p] = projects(buildProposals([repo({ createdAt: "2024-12-31T23:59:59Z", pushedAt: "2025-02-01T00:00:00Z" })], [], NOW));
  assert.equal(p.startDate, "2024-12-01");
  assert.equal(p.endDate, "2025-02-01");
});
t("90-day boundary: exactly 90 days is current, 90 days and a second is not", () => {
  const at = (ms: number) => projects(buildProposals([repo({ pushedAt: iso(new Date(NOW.getTime() - ms)) })], [], NOW))[0];
  const inside = at(90 * DAY);
  assert.equal(inside.isCurrent, true);
  assert.equal(inside.endDate, null);
  const outside = at(90 * DAY + 1000);
  assert.equal(outside.isCurrent, false);
  assert.notEqual(outside.endDate, null);
});
t("an archived repo is never current, even if pushed yesterday", () => {
  const [p] = projects(buildProposals([repo({ archived: true, pushedAt: iso(new Date(NOW.getTime() - DAY)) })], [], NOW));
  assert.equal(p.isCurrent, false);
  assert.ok(p.endDate);
});
t("a repo with no pushedAt is not current and has no end date", () => {
  const [p] = projects(buildProposals([repo({ pushedAt: null })], [], NOW));
  assert.equal(p.isCurrent, false);
  assert.equal(p.endDate, null);
});
t("an end date before the start date is dropped, a bad createdAt gives no dates and never 'current'", () => {
  const [a] = projects(buildProposals([repo({ createdAt: "2025-06-01T00:00:00Z", pushedAt: "2024-01-01T00:00:00Z" })], [], NOW));
  assert.equal(a.endDate, null);
  const [b] = projects(buildProposals([repo({ createdAt: "garbage" })], [], NOW));
  assert.equal(b.startDate, null);
  assert.equal(b.isCurrent, false);
});
t("project skills: languages with >= 10% of the repo's bytes (max 5, by bytes) then technologies, deduped case-insensitively", () => {
  const languages = { A: 1000, B: 900, C: 800, D: 700, E: 600, F: 500, G: 400, Tiny: 5 };
  const [p] = projects(buildProposals([repo({ languages, technologies: ["a", "Docker", "docker", "React"] })], [], NOW));
  assert.deepEqual(p.skills, ["A", "B", "C", "D", "E", "Docker", "React"]);
});
t("project skills: the 10% threshold is inclusive and Tiny is out", () => {
  const [p] = projects(buildProposals([repo({ languages: { Big: 900, Edge: 100, Small: 99 } })], [], NOW));
  // 100 of 1099 bytes is 9.1%: below the threshold.
  assert.deepEqual(p.skills, ["Big"]);
  const [q] = projects(buildProposals([repo({ languages: { Big: 900, Edge: 100 } })], [], NOW));
  assert.deepEqual(q.skills, ["Big", "Edge"]);
});
t("project skills: no languages, no skills; over-long names are dropped", () => {
  const [p] = projects(buildProposals([repo({ languages: {}, technologies: ["x".repeat(41), "Go"] })], [], NOW));
  assert.deepEqual(p.skills, ["Go"]);
});
t("projects come most recently pushed first, then skills by share", () => {
  const ps = buildProposals(
    [
      repo({ id: "1", name: "old", pushedAt: "2020-01-01T00:00:00Z", languages: { Go: 100 } }),
      repo({ id: "2", name: "new", pushedAt: "2026-11-01T00:00:00Z", languages: { Go: 100, Rust: 900 } }),
    ],
    [],
    NOW,
  );
  assert.deepEqual(ps.map((p) => p.key), ["repo:2", "repo:1", "skill:rust", "skill:go"]);
});
t("skill proposals: >= 5% of all bytes across repos, share is 0-1", () => {
  const ps = skillsOf(buildProposals([
    repo({ id: "1", languages: { TypeScript: 900, Shell: 50 } }),
    repo({ id: "2", name: "b", htmlUrl: "https://github.com/me/b", languages: { TypeScript: 50 } }),
    repo({ id: "3", name: "c", htmlUrl: "https://github.com/me/c", languages: { Lua: 40 } }),
  ], [], NOW));
  // total 1040: TypeScript 950, Shell 50 (4.8%: out), Lua 40 (3.8%: out)
  assert.deepEqual(ps.map((s) => s.title), ["TypeScript"]);
  assert.ok(Math.abs(ps[0].share - 950 / 1040) < 1e-9);
  const edge = skillsOf(buildProposals([repo({ languages: { A: 95, B: 5 } })], [], NOW));
  assert.deepEqual(edge.map((s) => s.title), ["A", "B"]);
});
t("skill key uses the folded name; case variants of one language are one skill", () => {
  const ps = skillsOf(buildProposals([repo({ languages: { Java: 500 } }), repo({ id: "2", name: "b", htmlUrl: "https://github.com/me/b", languages: { JAVA: 500 } })], [], NOW));
  assert.equal(ps.length, 1);
  assert.equal(ps[0].key, "skill:java");
  assert.equal(ps[0].title, "Java");
});
t("no repos, or repos without languages, give no skill proposals and no crash", () => {
  assert.deepEqual(buildProposals([], [], NOW), []);
  assert.deepEqual(skillsOf(buildProposals([repo({ languages: {} })], [], NOW)), []);
});
t("alreadyInProfile (project): same evidence url from ANY source/type (case-insensitive) or a project with the same folded title", () => {
  const r = repo();
  const flag = (existing: Parameters<typeof buildProposals>[1]) => projects(buildProposals([r], existing, NOW))[0].alreadyInProfile;
  assert.equal(flag([]), false);
  assert.equal(flag([{ type: "project", title: "x", source: "github", evidenceUrl: r.htmlUrl }]), true);
  assert.equal(flag([{ type: "project", title: "x", source: "github", evidenceUrl: `${r.htmlUrl}/` }]), true);
  assert.equal(flag([{ type: "project", title: "x", source: "github", evidenceUrl: r.htmlUrl.toUpperCase() }]), true);
  assert.equal(flag([{ type: "project", title: "x", source: "manual", evidenceUrl: r.htmlUrl }]), true, "a manual entry with the same link counts");
  assert.equal(flag([{ type: "experience", title: "x", source: "cv", evidenceUrl: r.htmlUrl }]), true);
  assert.equal(flag([{ type: "project", title: "x", source: "github", evidenceUrl: "https://github.com/me/other" }]), false);
  assert.equal(flag([{ type: "project", title: "x", source: "github", evidenceUrl: null }]), false);
  // same title
  assert.equal(flag([{ type: "project", title: "APP", source: "manual", evidenceUrl: null }]), true);
  assert.equal(flag([{ type: "skill", title: "app", source: "manual", evidenceUrl: null }]), false, "only projects match by title");
  const turkish = repo({ id: "9", name: "Işık", htmlUrl: "https://github.com/me/isik" });
  assert.equal(projects(buildProposals([turkish], [{ type: "project", title: "IŞIK", source: "manual", evidenceUrl: null }], NOW))[0].alreadyInProfile, true);
});
t("alreadyInProfile (skill): same folded title, Turkish i/İ included, skills only", () => {
  const r = repo({ languages: { "Işık": 500, Go: 500 } });
  const has = (title: string, type = "skill") =>
    skillsOf(buildProposals([r], [{ type, title, source: "manual", evidenceUrl: null }], NOW)).find((s) => s.title === "Işık")!.alreadyInProfile;
  assert.equal(has("IŞIK"), true);
  assert.equal(has("işık"), true);
  assert.equal(has("Go"), false);
  assert.equal(has("Işık", "project"), false);
});
t("buildProposals does not mutate its input and is pure for a fixed now", () => {
  const repos = [repo({ technologies: ["Docker"] })];
  const before = JSON.stringify(repos);
  const a = buildProposals(repos, [], NOW);
  const b = buildProposals(repos, [], NOW);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(repos), before);
});

console.log("== refresh cooldown");
t("refreshWaitMinutes: allowed with no snapshot or after the cooldown, otherwise whole minutes rounded up", () => {
  const at = new Date("2026-11-29T12:00:00Z");
  const ago = (ms: number) => new Date(at.getTime() - ms);
  assert.equal(refreshWaitMinutes(null, at), 0);
  assert.equal(refreshWaitMinutes(ago(5 * 60_000), at), 0, "exactly 5 minutes ago is allowed");
  assert.equal(refreshWaitMinutes(ago(5 * 60_000 - 1), at), 1);
  assert.equal(refreshWaitMinutes(ago(0), at), 5);
  assert.equal(refreshWaitMinutes(ago(60_000), at), 4);
  assert.equal(refreshWaitMinutes(ago(10_000), at), 5);
  assert.equal(refreshWaitMinutes(ago(10_000), at, 0), 0, "a zero cooldown never waits");
  assert.equal(refreshWaitMinutes(new Date(at.getTime() + 60_000), at), 5, "a fetchedAt in the future still waits, never negative");
});

t("refreshDecision: a live lease wins, an expired one is ignored, then the cooldown, else allowed", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const d = (leaseStartedAt: Date | null, fetchedAt: Date | null) => refreshDecision({ leaseStartedAt, fetchedAt, now });
  assert.deepEqual(d(null, null), { allowed: true });
  assert.deepEqual(d(ago(1000), null), { allowed: false, reason: "running" });
  assert.deepEqual(d(ago(REFRESH_LEASE_TTL_MS - 1), ago(10 * 60_000)), { allowed: false, reason: "running" });
  assert.deepEqual(d(ago(REFRESH_LEASE_TTL_MS), ago(10 * 60_000)), { allowed: true }, "a lease exactly at the TTL is expired");
  assert.deepEqual(d(ago(10 * 60 * 60_000), null), { allowed: true }, "an old, dead lease never blocks");
  assert.deepEqual(d(null, ago(60_000)), { allowed: false, reason: "cooldown", minutes: 4 });
  assert.deepEqual(d(ago(1000), ago(60_000)), { allowed: false, reason: "running" }, "running is reported before the cooldown");
  assert.deepEqual(d(null, ago(REFRESH_COOLDOWN_MS)), { allowed: true });
  assert.deepEqual(d(new Date(now.getTime() + 5000), null), { allowed: false, reason: "running" }, "a lease from the near future (clock skew) counts as live");
  assert.deepEqual(d(new Date(now.getTime() + 10 * REFRESH_LEASE_TTL_MS), null), { allowed: true }, "but a far-future one cannot block forever");
});
t("the crawl deadline is shorter than the lease, so a live crawl always holds its lease", () => {
  assert.ok(REFRESH_DEADLINE_MS < REFRESH_LEASE_TTL_MS);
});
t("maxSkippedFiles: at least 10, otherwise 20% of the repos rounded up", () => {
  assert.equal(maxSkippedFiles(0), 10);
  assert.equal(maxSkippedFiles(50), 10);
  assert.equal(maxSkippedFiles(51), 11);
  assert.equal(maxSkippedFiles(100), 20);
});

/* -------------------------------------------------------------------------- */
console.log("== fixture");

const countingClient = (): { client: GithubClient; calls: string[] } => {
  const inner = fixtureGithubClient();
  const calls: string[] = [];
  return {
    calls,
    client: {
      login: () => (calls.push("login"), inner.login()),
      listOwnPublicRepos: () => (calls.push("list"), inner.listOwnPublicRepos()),
      languages: (f) => (calls.push(`languages ${f}`), inner.languages(f)),
      listRootFiles: (f) => (calls.push(`root ${f}`), inner.listRootFiles(f)),
      readFile: (f, p) => (calls.push(`file ${f} ${p}`), inner.readFile(f, p)),
    },
  };
};

ta("the fixture is deterministic: same output twice, with Date.now frozen too", async () => {
  const realNow = Date.now;
  const a = await collectGithubRepos(fixtureGithubClient());
  Date.now = () => 0;
  let b;
  try {
    b = await collectGithubRepos(fixtureGithubClient());
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(a, b);
  assert.deepEqual(buildProposals(a.repos, [], NOW), buildProposals(b.repos, [], NOW));
});
ta("collectGithubRepos: login, forks skipped, technologies detected, null description kept", async () => {
  const { login, repos } = await collectGithubRepos(fixtureGithubClient());
  assert.equal(login, "fixture-user");
  assert.equal(repos.length, 5);
  assert.ok(!repos.some((r) => r.name === "forked-library"));
  assert.ok(!repos.some((r) => "fork" in r));
  const by = (name: string) => repos.find((r) => r.name === name)!;
  assert.deepEqual(by("patheo-web").technologies, ["Next.js", "React", "TypeScript"]);
  assert.deepEqual(by("go-url-shortener").technologies, ["Gin", "Go"]);
  assert.deepEqual(by("django-blog").technologies, ["Django", "Docker"]);
  assert.equal(by("django-blog").description, null);
  assert.equal(by("old-experiments").archived, true);
});
ta("the fixture's fork never contributes bytes to the skills", async () => {
  const { repos } = await collectGithubRepos(fixtureGithubClient());
  const titles = skillsOf(buildProposals(repos, [], NOW)).map((s) => s.title);
  assert.ok(titles.includes("TypeScript"));
  assert.ok(!titles.includes("JavaScript"), "JavaScript is 0.9% of the user's own code; the fork's 5 MB must not count");
});
ta("the fixture returns fresh copies: mutating a result does not change the next", async () => {
  const c = fixtureGithubClient();
  (await c.listOwnPublicRepos())[0].name = "changed";
  (await c.languages("fixture-user/patheo-web")).TypeScript = 1;
  const again = await c.listOwnPublicRepos();
  assert.equal(again[0].name, "patheo-web");
  assert.equal((await c.languages("fixture-user/patheo-web")).TypeScript, 120000);
  assert.equal(await c.readFile("fixture-user/nope", "package.json"), null);
});
ta("collectGithubRepos lists each root once and reads only the manifests that exist; nothing for the fork", async () => {
  const { client, calls } = countingClient();
  const { skippedFiles } = await collectGithubRepos(client);
  assert.equal(skippedFiles, 0);
  assert.ok(calls.includes("file fixture-user/patheo-web package.json"));
  assert.ok(!calls.includes("file fixture-user/patheo-web Dockerfile"), "patheo-web has no Dockerfile: not requested");
  assert.ok(calls.includes("file fixture-user/django-blog Dockerfile"));
  assert.ok(calls.includes("file fixture-user/django-blog requirements.txt"));
  assert.equal(calls.filter((c) => c.startsWith("root ")).length, 5);
  assert.equal(calls.filter((c) => c.startsWith("file ")).length, 4, "package.json, go.mod, Dockerfile, requirements.txt");
  assert.ok(!calls.some((c) => c.includes("forked-library")));
});
ta("collectGithubRepos caps at MAX_REPOS and a client failure writes nothing (it throws)", async () => {
  const many: GithubClient = {
    login: async () => "u",
    listOwnPublicRepos: async () =>
      Array.from({ length: MAX_REPOS + 20 }, (_, i) => ({ ...repo({ id: String(i), name: `r${i}`, fullName: `u/r${i}`, htmlUrl: `https://github.com/u/r${i}` }), fork: false, languages: undefined as never, technologies: undefined as never })),
    languages: async () => ({}),
    listRootFiles: async () => null,
    readFile: async () => null,
  };
  assert.equal((await collectGithubRepos(many)).repos.length, MAX_REPOS);
  const failing: GithubClient = { ...many, languages: async () => { throw new GithubError("unauthorized", "x"); } };
  await assert.rejects(collectGithubRepos(failing), (e: unknown) => e instanceof GithubError && e.kind === "unauthorized");
});
ta("aggregateSnapshot totals bytes and repos per language and repos per technology", async () => {
  const { repos } = await collectGithubRepos(fixtureGithubClient());
  const agg = aggregateSnapshot(repos);
  assert.deepEqual(agg.languages["Python"], { bytes: 32000, repos: 2 });
  assert.deepEqual(agg.technologies["Docker"], { repos: 1 });
  assert.equal(agg.languages["JavaScript"].bytes, 1500);
});

/* -------------------------------------------------------------------------- */
console.log("== real client (stubbed fetch)");

type Call = { url: string; headers: Record<string, string>; signal: AbortSignal | null | undefined };
const realFetch = globalThis.fetch;
const realLog = { log: console.log, error: console.error, warn: console.warn };
const TOKEN = "gho_SECRET_TOKEN_VALUE";

async function withFetch<T>(handler: (url: string, call: Call) => Response | Promise<Response>, fn: (calls: Call[]) => Promise<T>): Promise<T> {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const call: Call = { url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)), signal: init?.signal };
    calls.push(call);
    return handler(url, call);
  }) as typeof fetch;
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = realFetch;
  }
}
const jsonRes = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init, headers: { "content-type": "application/json", ...(init.headers as Record<string, string>) } });
const rawRepo = (i: number, fork = false) => ({
  id: 5000 + i, name: `r${i}`, full_name: `me/r${i}`, description: i % 2 ? null : `d${i}`,
  html_url: `https://github.com/me/r${i}`, topics: ["x"], created_at: "2024-01-01T00:00:00Z",
  pushed_at: "2025-01-01T00:00:00Z", archived: false, fork, private: false,
});

ta("requests carry the documented headers, a timeout signal, and go only to api.github.com", async () => {
  await withFetch(() => jsonRes({ login: "octo" }), async (calls) => {
    const login = await createGithubClient(TOKEN).login();
    assert.equal(login, "octo");
    assert.equal(calls[0].url, "https://api.github.com/user");
    assert.equal(calls[0].headers["Authorization"], `Bearer ${TOKEN}`);
    assert.equal(calls[0].headers["Accept"], "application/vnd.github+json");
    assert.equal(calls[0].headers["X-GitHub-Api-Version"], "2022-11-28");
    assert.equal(calls[0].headers["User-Agent"], "Patheo");
    assert.ok(calls[0].signal instanceof AbortSignal);
  });
});
ta("listing: the right query, pagination via Link, forks included, private/malformed items dropped", async () => {
  await withFetch(
    (url) => {
      if (url.includes("page=2")) return jsonRes([rawRepo(3), { not: "a repo" }, { ...rawRepo(4), private: true }]);
      return jsonRes([rawRepo(1), rawRepo(2, true)], { headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next", <https://api.github.com/user/repos?page=9>; rel="last"' } });
    },
    async (calls) => {
      const list = await createGithubClient(TOKEN).listOwnPublicRepos();
      assert.deepEqual(list.map((r) => r.id), ["5001", "5002", "5003"]);
      assert.equal(list[1].fork, true);
      assert.equal(list[0].description, null);
      assert.equal(list[1].description, "d2");
      assert.ok(!("private" in list[0]));
      const first = new URL(calls[0].url);
      assert.equal(first.pathname, "/user/repos");
      assert.equal(first.searchParams.get("visibility"), "public");
      assert.equal(first.searchParams.get("affiliation"), "owner");
      assert.equal(first.searchParams.get("per_page"), "100");
      assert.equal(calls.length, 2);
    },
  );
});
ta("listing: stops following pages once MAX_REPOS non-forks are collected", async () => {
  await withFetch(
    (url) => {
      const page = Number(new URL(url).searchParams.get("page") ?? "1");
      const body = Array.from({ length: 60 }, (_, i) => rawRepo(page * 100 + i));
      return jsonRes(body, { headers: { link: `<https://api.github.com/user/repos?page=${page + 1}>; rel="next"` } });
    },
    async (calls) => {
      const list = await createGithubClient(TOKEN).listOwnPublicRepos();
      assert.equal(calls.length, 2, "two pages of 60 reach 100 non-forks");
      assert.equal(list.length, 120);
    },
  );
});
ta("listing: forks do not count towards the cap, and a hard page limit ends an endless Link chain", async () => {
  await withFetch(
    (url) => {
      const page = Number(new URL(url).searchParams.get("page") ?? "1");
      return jsonRes([rawRepo(page, true)], { headers: { link: `<https://api.github.com/user/repos?page=${page + 1}>; rel="next"` } });
    },
    async (calls) => {
      await createGithubClient(TOKEN).listOwnPublicRepos();
      assert.equal(calls.length, 5);
    },
  );
});
ta("a pagination link to another host is refused and the token is not sent there", async () => {
  await withFetch(
    () => jsonRes([rawRepo(1)], { headers: { link: '<https://evil.example/steal>; rel="next"' } }),
    async (calls) => {
      await assert.rejects(createGithubClient(TOKEN).listOwnPublicRepos(), (e: unknown) => e instanceof GithubError && e.kind === "unexpected");
      assert.ok(calls.every((c) => c.url.startsWith("https://api.github.com/")));
    },
  );
});
ta("401 -> unauthorized with a reconnect message", async () => {
  await withFetch(() => new Response("{}", { status: 401 }), async () => {
    await assert.rejects(createGithubClient(TOKEN).login(), (e: unknown) => {
      assert.ok(e instanceof GithubError);
      assert.equal(e.kind, "unauthorized");
      assert.match(e.message, /connect/i);
      assert.ok(!e.message.includes(TOKEN));
      return true;
    });
  });
});
ta("403 with rate-limit headers -> rate_limited with the reset time; 429 too; plain 403 on a file -> null", async () => {
  const reset = Math.floor(Date.UTC(2026, 10, 29, 15, 30) / 1000);
  await withFetch(() => new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } }), async () => {
    await assert.rejects(createGithubClient(TOKEN).listOwnPublicRepos(), (e: unknown) => {
      assert.ok(e instanceof GithubError);
      assert.equal(e.kind, "rate_limited");
      assert.equal(e.resetAt?.toISOString(), "2026-11-29T15:30:00.000Z");
      assert.match(e.message, /2026-11-29 15:30 UTC/);
      return true;
    });
  });
  await withFetch(() => new Response("{}", { status: 429, headers: { "retry-after": "60" } }), async () => {
    await assert.rejects(createGithubClient(TOKEN).login(), (e: unknown) => e instanceof GithubError && e.kind === "rate_limited" && e.resetAt !== null);
  });
  await withFetch(() => new Response("{}", { status: 403 }), async () => {
    assert.equal(await createGithubClient(TOKEN).readFile("me/r1", "package.json"), null);
    assert.deepEqual(await createGithubClient(TOKEN).languages("me/r1"), {});
  });
});
ta("5xx and a network failure become typed errors without echoing details", async () => {
  await withFetch(() => new Response("boom secret-body", { status: 502 }), async () => {
    await assert.rejects(createGithubClient(TOKEN).login(), (e: unknown) => e instanceof GithubError && e.kind === "unexpected" && !e.message.includes("secret-body"));
  });
  await withFetch(() => { throw new TypeError(`fetch failed for ${TOKEN}`); }, async () => {
    await assert.rejects(createGithubClient(TOKEN).login(), (e: unknown) => e instanceof GithubError && e.kind === "network" && !e.message.includes(TOKEN));
  });
  await withFetch(() => { const e = new Error("t"); e.name = "TimeoutError"; throw e; }, async () => {
    await assert.rejects(createGithubClient(TOKEN).login(), (e: unknown) => e instanceof GithubError && e.kind === "network" && /too long/.test(e.message));
  });
});
ta("readFile: base64 (with newlines) is decoded as UTF-8, path segments are encoded, 404 -> null", async () => {
  const text = '{"name":"çalışma","dependencies":{"react":"1"}}';
  const b64 = Buffer.from(text).toString("base64").replace(/(.{20})/g, "$1\n");
  await withFetch(
    (url) => url.endsWith("/package.json") ? jsonRes({ type: "file", encoding: "base64", size: text.length, content: b64 }) : new Response("{}", { status: 404 }),
    async (calls) => {
      const c = createGithubClient(TOKEN);
      assert.equal(await c.readFile("me/app", "package.json"), text);
      assert.equal(calls[0].url, "https://api.github.com/repos/me/app/contents/package.json");
      assert.equal(await c.readFile("me/app", "go.mod"), null);
      await c.readFile("me/app", "a b/c?d.txt");
      assert.equal(calls[2].url, "https://api.github.com/repos/me/app/contents/a%20b/c%3Fd.txt");
    },
  );
});
ta("readFile: directories, big files (by reported size and by real size) and non-base64 content give null", async () => {
  const big = "x".repeat(200 * 1024 + 1);
  const answers: unknown[] = [
    [{ type: "file" }],
    { type: "file", encoding: "base64", size: 200 * 1024 + 1, content: "" },
    { type: "file", encoding: "base64", size: 10, content: Buffer.from(big).toString("base64") },
    { type: "file", encoding: "none", size: 10, content: "" },
    { type: "dir" },
  ];
  let i = 0;
  await withFetch(() => jsonRes(answers[i++]), async () => {
    const c = createGithubClient(TOKEN);
    for (let k = 0; k < answers.length; k++) assert.equal(await c.readFile("me/app", "package.json"), null);
  });
});
ta("readFile and languages refuse a repository name that is not owner/name", async () => {
  await withFetch(() => jsonRes({}), async (calls) => {
    const c = createGithubClient(TOKEN);
    await assert.rejects(c.readFile("me/app/../../user", "x"), GithubError);
    await assert.rejects(c.languages("../x"), GithubError);
    assert.equal(calls.length, 0);
  });
});
ta("languages: keeps positive numbers only", async () => {
  await withFetch(() => jsonRes({ Go: 10, Bad: "x", Zero: 0, Neg: -1 }), async () => {
    assert.deepEqual(await createGithubClient(TOKEN).languages("me/app"), { Go: 10 });
  });
});
ta("at most 4 requests are in flight at once", async () => {
  let active = 0;
  let peak = 0;
  await withFetch(
    async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return jsonRes({ Go: 1 });
    },
    async (calls) => {
      const c = createGithubClient(TOKEN);
      await Promise.all(Array.from({ length: 20 }, () => c.languages("me/app")));
      assert.equal(calls.length, 20);
      assert.equal(peak, 4);
    },
  );
});
ta("the token is never written to the console", async () => {
  const lines: string[] = [];
  console.log = console.error = console.warn = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  try {
    await withFetch(() => new Response("{}", { status: 401 }), async () => {
      await createGithubClient(TOKEN).login().catch(() => undefined);
    });
    await withFetch(() => jsonRes({ login: "octo" }), async () => { await createGithubClient(TOKEN).login(); });
  } finally {
    Object.assign(console, realLog);
  }
  assert.deepEqual(lines.filter((l) => l.includes(TOKEN)), []);
});


console.log("== collectGithubRepos: failures, ownership, skipped files");

const listing = (owner: string, name: string, over: Record<string, unknown> = {}) => ({
  ...repo({ id: `${owner}-${name}`, name, fullName: `${owner}/${name}`, htmlUrl: `https://github.com/${owner}/${name}` }),
  fork: false,
  languages: undefined as never,
  technologies: undefined as never,
  ...over,
});
const stubClient = (over: Partial<GithubClient> & { repos?: ReturnType<typeof listing>[] }): GithubClient => ({
  login: async () => "me",
  listOwnPublicRepos: async () => (over.repos ?? []) as never,
  languages: async () => ({ Go: 1 }),
  listRootFiles: async () => ["package.json"],
  readFile: async () => '{"dependencies":{"react":"1"}}',
  ...over,
});

ta("one failing repo stops the crawl: far fewer calls than a full refresh, and the first error is thrown", async () => {
  const total = 100;
  let calls = 0;
  const client = stubClient({
    repos: Array.from({ length: total }, (_, i) => listing("me", `r${i}`)),
    // Deliberately ignores the signal: the workers themselves must stop taking repos.
    languages: async (full) => {
      calls++;
      await new Promise((r) => setTimeout(r, 2));
      if (full === "me/r3") throw new GithubError("unexpected", "boom");
      return { Go: 1 };
    },
    listRootFiles: async () => { calls++; return ["package.json"]; },
    readFile: async () => { calls++; return "{}"; },
  });
  await assert.rejects(collectGithubRepos(client), (e: unknown) => e instanceof GithubError && e.kind === "unexpected" && e.message === "boom");
  const fullCost = total * 3;
  assert.ok(calls <= REPO_CONCURRENCY * 3 * 2, `made ${calls} calls, a full refresh would make ${fullCost}`);
});
ta("a failure passes an aborted signal to the client's in-flight work", async () => {
  let sawAbort = false;
  const client = stubClient({
    repos: [listing("me", "a"), listing("me", "b")],
    languages: async (full, signal) => {
      if (full === "me/a") throw new GithubError("unauthorized", "revoked");
      await new Promise((r) => setTimeout(r, 20));
      sawAbort = signal?.aborted === true;
      return {};
    },
  });
  await assert.rejects(collectGithubRepos(client), (e: unknown) => e instanceof GithubError && e.kind === "unauthorized");
  // The refresh now ends at the first failure without waiting for in-flight work.
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(sawAbort, true);
});
ta("a 5xx/network failure on a root listing or a manifest is skipped and counted; 401 on a manifest still fails", async () => {
  const client = stubClient({
    repos: [listing("me", "a"), listing("me", "b"), listing("me", "c")],
    listRootFiles: async (full) => {
      if (full === "me/b") throw new GithubError("network", "down");
      return ["package.json", "go.mod"];
    },
    readFile: async (full, path) => {
      if (full === "me/c" && path === "go.mod") throw new GithubError("unexpected", "502");
      return path === "package.json" ? '{"dependencies":{"react":"1"}}' : "module x\n";
    },
  });
  const { repos, skippedFiles } = await collectGithubRepos(client);
  assert.equal(skippedFiles, 2);
  const by = (n: string) => repos.find((r) => r.name === n)!;
  assert.deepEqual(by("a").technologies, ["Go", "React"]);
  assert.deepEqual(by("b").technologies, [], "a failed listing adds no technology, invents none");
  assert.deepEqual(by("c").technologies, ["React"]);
  const revoked = stubClient({
    repos: [listing("me", "a")],
    readFile: async () => { throw new GithubError("unauthorized", "revoked"); },
  });
  await assert.rejects(collectGithubRepos(revoked), (e: unknown) => e instanceof GithubError && e.kind === "unauthorized");
});
ta("failing /user, the listing or languages fails the whole refresh", async () => {
  await assert.rejects(collectGithubRepos(stubClient({ login: async () => { throw new GithubError("network", "x"); } })), GithubError);
  await assert.rejects(collectGithubRepos(stubClient({ listOwnPublicRepos: async () => { throw new GithubError("unexpected", "x"); } })), GithubError);
  await assert.rejects(collectGithubRepos(stubClient({ repos: [listing("me", "a")], languages: async () => { throw new GithubError("unexpected", "x"); } })), GithubError);
});
ta("repositories of another owner, or whose url does not match full_name, are dropped; owner compare ignores case", async () => {
  const { repos } = await collectGithubRepos(stubClient({
    login: async () => "Me",
    repos: [
      listing("me", "mine"),
      listing("someone-else", "theirs"),
      listing("me", "weird", { htmlUrl: "https://github.com/someone-else/weird" }),
      listing("ME", "caps", { htmlUrl: "https://github.com/me/CAPS" }),
    ],
  }));
  assert.deepEqual(repos.map((r) => r.name).sort(), ["caps", "mine"]);
});

ta("too many unreadable files fails the refresh with the 'previous data was kept' message", async () => {
  const repos = Array.from({ length: 40 }, (_, i) => listing("me", `r${i}`));
  let failures = 0;
  const client = stubClient({
    repos,
    listRootFiles: async () => { failures++; throw new GithubError("network", "down"); },
  });
  // 40 repos: cap is max(10, 8) = 10 skipped; the 11th fails the refresh.
  await assert.rejects(collectGithubRepos(client), (e: unknown) => e instanceof GithubError && e.kind === "unexpected" && /previous data was kept/.test(e.message));
  assert.ok(failures <= 10 + REPO_CONCURRENCY, `${failures} root listings were attempted`);
});
ta("exactly the cap of unreadable files still succeeds", async () => {
  const client = stubClient({
    repos: Array.from({ length: 40 }, (_, i) => listing("me", `r${i}`)),
    listRootFiles: async (full) => {
      if (Number(full.slice(4)) < 10) throw new GithubError("network", "down");
      return [];
    },
  });
  const res = await collectGithubRepos(client);
  assert.equal(res.skippedFiles, 10);
  assert.equal(res.repos.length, 40);
});
ta("the overall deadline cancels a crawl that never answers, with a timeout error", async () => {
  let sawAbort = false;
  const client = stubClient({
    repos: [listing("me", "a")],
    languages: (_f, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => { sawAbort = true; reject(new GithubError("aborted", "cancelled")); });
      }),
  });
  const started = Date.now();
  await assert.rejects(collectGithubRepos(client, { deadlineMs: 30 }), (e: unknown) => e instanceof GithubError && e.kind === "network" && /too long/.test(e.message));
  assert.ok(Date.now() - started < 2000);
  assert.equal(sawAbort, true);
});
ta("a deadline during the listing step also ends the crawl", async () => {
  const client = stubClient({
    listOwnPublicRepos: (signal) =>
      new Promise((_resolve, reject) => { signal?.addEventListener("abort", () => reject(new GithubError("aborted", "cancelled"))); }),
  });
  await assert.rejects(collectGithubRepos(client, { deadlineMs: 20 }), (e: unknown) => e instanceof GithubError && e.kind === "network");
});
ta("an outside signal cancels the crawl", async () => {
  const outside = new AbortController();
  const client = stubClient({
    repos: [listing("me", "a")],
    languages: (_f, signal) => new Promise((_r, reject) => { signal?.addEventListener("abort", () => reject(new GithubError("aborted", "c"))); }),
  });
  const run = collectGithubRepos(client, { signal: outside.signal });
  setTimeout(() => outside.abort(), 10);
  await assert.rejects(run, (e: unknown) => e instanceof GithubError && e.kind === "aborted");
});

ta("a client that ignores the signal and never settles still ends at the deadline (workers, then listing, then login)", async () => {
  const never = () => new Promise<never>(() => {});
  const margin = async (client: GithubClient) => {
    const started = Date.now();
    await assert.rejects(collectGithubRepos(client, { deadlineMs: 100 }), (e: unknown) => e instanceof GithubError && e.kind === "network" && /too long/.test(e.message));
    const took = Date.now() - started;
    assert.ok(took >= 90 && took < 1000, `rejected after ${took} ms`);
  };
  await margin(stubClient({ repos: [listing("me", "a")], listRootFiles: never }));
  await margin(stubClient({ repos: [listing("me", "a")], languages: never }));
  await margin(stubClient({ repos: [listing("me", "a")], readFile: never }));
  await margin(stubClient({ listOwnPublicRepos: never }));
  await margin(stubClient({ login: never }));
});
ta("an outside signal ends a never-settling client too", async () => {
  const outside = new AbortController();
  const run = collectGithubRepos(stubClient({ repos: [listing("me", "a")], languages: () => new Promise<never>(() => {}) }), { signal: outside.signal });
  setTimeout(() => outside.abort(), 20);
  await assert.rejects(run, (e: unknown) => e instanceof GithubError && e.kind === "aborted");
});

console.log("== real client: root listing, ownership, cancel");

ta("listRootFiles: names of files only (directories dropped), one request, encoded path; 404 -> null", async () => {
  await withFetch(
    (url) => url.includes("/me/empty/") ? new Response("{}", { status: 404 }) : jsonRes([{ type: "file", name: "package.json" }, { type: "dir", name: "src" }, { type: "file", name: "Dockerfile" }, { type: "symlink", name: "x" }, { bad: 1 }]),
    async (calls) => {
      const c = createGithubClient(TOKEN);
      assert.deepEqual(await c.listRootFiles("me/app"), ["package.json", "Dockerfile"]);
      assert.equal(calls[0].url, "https://api.github.com/repos/me/app/contents/");
      assert.equal(await c.listRootFiles("me/empty"), null);
      assert.equal(calls.length, 2);
    },
  );
});
ta("the listing drops a repo whose html_url does not match its full_name", async () => {
  await withFetch(
    () => jsonRes([rawRepo(1), { ...rawRepo(2), html_url: "https://github.com/someone-else/r2" }, { ...rawRepo(3), html_url: "https://evil.example/me/r3" }]),
    async () => {
      assert.deepEqual((await createGithubClient(TOKEN).listOwnPublicRepos()).map((r) => r.name), ["r1"]);
    },
  );
});
ta("an aborted signal cancels in-flight fetches and queued requests never reach fetch", async () => {
  const controller = new AbortController();
  let started = 0;
  await withFetch(
    (_url, call) => {
      started++;
      return new Promise<Response>((_resolve, reject) => {
        call.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      });
    },
    async () => {
      const c = createGithubClient(TOKEN);
      const all = Array.from({ length: 10 }, () => c.languages("me/app", controller.signal).then(() => "ok", (e: unknown) => e));
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(started, 4, "only 4 reached fetch");
      controller.abort();
      const results = await Promise.all(all);
      assert.ok(results.every((e) => e instanceof GithubError && e.kind === "aborted"));
      assert.equal(started, 4, "the queued 6 gave up without calling fetch");
      await assert.rejects(c.languages("me/app", controller.signal), (e: unknown) => e instanceof GithubError && e.kind === "aborted");
      assert.equal(started, 4);
    },
  );
});

(async () => {
  // AbortSignal.timeout timers are unref'd: keep the process alive while a test waits on a deadline.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    for (const run of queue) await run();
  } finally {
    clearInterval(keepAlive);
  }
  console.log(`\n${n} github checks passed`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
