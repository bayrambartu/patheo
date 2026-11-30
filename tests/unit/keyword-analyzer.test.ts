import assert from "node:assert/strict";
import {
  KEYWORD_ANALYZER_MODEL, MIN_KEYWORD_REQUIREMENTS, TECH_DICTIONARY_SIZE, analysisIsCurrent, keywordAnalyzer, keywordGateError,
} from "../../src/lib/keyword-analyzer";
import { MAX_ITEMS_PER_MATCH, MAX_REQUIREMENTS, normalizeExtracted, normalizeMatches, type MatchableItem } from "../../src/lib/analysis";

let n = 0;
const t = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("  PASS ", name); };

const extract = (text: string) => keywordAnalyzer.extractRequirements(text);
const names = async (text: string, importance?: "must" | "nice") =>
  (await extract(text)).filter((r) => !importance || r.importance === importance).map((r) => r.text);

let seq = 0;
const item = (o: Partial<MatchableItem> & { title: string }): MatchableItem => ({
  id: `id-${++seq}`, type: "project", organization: null, startDate: null, endDate: null, isCurrent: false,
  description: null, skills: [], level: null, ...o,
});
const matchOne = async (tech: string, items: MatchableItem[]) =>
  (await keywordAnalyzer.matchRequirements([{ text: tech, importance: "must" }], items))[0];

async function main() {
  console.log("== extraction: importance");
  await t("English headings: must vs nice", async () => {
    const r = await extract("Requirements: 3+ years with Go and PostgreSQL. Experience with Docker, Kubernetes. Nice to have: RabbitMQ, React.");
    assert.deepEqual(r, [
      { text: "Go", importance: "must" }, { text: "PostgreSQL", importance: "must" },
      { text: "Docker", importance: "must" }, { text: "Kubernetes", importance: "must" },
      { text: "RabbitMQ", importance: "nice" }, { text: "React", importance: "nice" },
    ]);
  });
  await t("Turkish posting, suffixes and inline 'Tercihen'", async () => {
    const r = await extract("Aranan nitelikler: Golang veya Python ile deneyim, PostgreSQL'e hakimiyet, Docker'ı aktif kullanmış. Tercihen Kafka bilgisi.");
    assert.deepEqual(r, [
      { text: "Go", importance: "must" }, { text: "Python", importance: "must" },
      { text: "PostgreSQL", importance: "must" }, { text: "Docker", importance: "must" },
      { text: "Kafka", importance: "nice" },
    ]);
  });
  await t("headings on their own lines apply to the lines below them", async () => {
    const r = await extract("About the role\nWe build things.\n\nRequirements\n- Go\n- Docker\n\nNice to have\n- Kafka\n- Redis\n\nBenefits:\nFree coffee");
    assert.deepEqual(r, [
      { text: "Go", importance: "must" }, { text: "Docker", importance: "must" },
      { text: "Kafka", importance: "nice" }, { text: "Redis", importance: "nice" },
    ]);
  });
  await t("a later heading ends the nice section", async () => {
    const r = await extract("Nice to have\n- Kafka\nResponsibilities:\n- Maintain Redis\n");
    assert.deepEqual(r, [{ text: "Kafka", importance: "nice" }, { text: "Redis", importance: "must" }]);
  });
  await t("Turkish headings: Gereksinimler / Tercih sebebi / Olursa güzel olur", async () => {
    const r = await extract("Gereksinimler:\n- Java\n- Spring Boot\nTercih sebebi:\n- Kubernetes\nOlursa güzel olur:\n- Terraform");
    assert.deepEqual(r, [
      { text: "Java", importance: "must" }, { text: "Spring Boot", importance: "must" },
      { text: "Kubernetes", importance: "nice" }, { text: "Terraform", importance: "nice" },
    ]);
  });
  await t("inline hints mark only their own sentence as nice", async () => {
    const en = await extract("You know Python well. Experience with Docker is a plus. Bonus: Terraform; Preferred: Ansible");
    assert.deepEqual(en, [
      { text: "Python", importance: "must" }, { text: "Docker", importance: "nice" },
      { text: "Terraform", importance: "nice" }, { text: "Ansible", importance: "nice" },
    ]);
    const tr = await extract("Python bilmelisiniz.\nRedis bilgisi artı olur.\nMongoDB tercih sebebidir.");
    assert.deepEqual(tr, [
      { text: "Python", importance: "must" }, { text: "Redis", importance: "nice" }, { text: "MongoDB", importance: "nice" },
    ]);
  });
  await t("'artık' (anymore) is not the Turkish 'artı' hint", async () => {
    assert.deepEqual(await extract("Artık Docker kullanıyoruz."), [{ text: "Docker", importance: "must" }]);
  });
  await t("no headings: everything is must", async () => {
    const r = await extract("We use Go, Redis and Kafka every day.");
    assert.ok(r.length === 3 && r.every((x) => x.importance === "must"));
  });
  await t("named both as must and as nice: must wins", async () => {
    const r = await extract("Nice to have: Docker, Redis.\nRequirements:\n- Docker");
    assert.deepEqual(r, [{ text: "Docker", importance: "must" }, { text: "Redis", importance: "nice" }]);
    const r2 = await extract("Requirements:\n- Docker\nNice to have: Docker, Redis.");
    assert.deepEqual(r2, [{ text: "Docker", importance: "must" }, { text: "Redis", importance: "nice" }]);
  });

  console.log("== extraction: real Turkish postings");
  await t("real .NET posting: must-haves", async () => {
    const r = await extract("Aranan Nitelikler:\nEn az üç yıl C#, ASP.NET ve MVC ile uygulama geliştirme deneyimine sahip,\nEn az üç yıl MS-SQL veri tabanı deneyimi bulunan,\nWeb Servis, Windows Servis, WPF kullanarak uygulamalar geliştirmiş,\nMVVM ve Entity Framework konularında tecrübesi olan,\nJQuery, Ajax, Javascript, Css, HTML ve HTML5 deneyimi olan,");
    assert.deepEqual(r, [
      "C#", "ASP.NET", "MVC", "SQL Server", "WPF", "MVVM", "Entity Framework", "jQuery", "Ajax", "JavaScript", "CSS", "HTML",
    ].map((text) => ({ text, importance: "must" })));
  });
  await t("real .NET posting: nice-to-haves under 'Artı olarak değerlendirilir'", async () => {
    const r = await extract("Artı olarak değerlendirilir: \nEntity Framework Core, LINQ, async/await konularında deneyim\nxUnit/NUnit ile birim test yazma alışkanlığı\nDependency Injection, SOLID ve temel tasarım desenleri bilgisi\nBlazor, React veya Angular gibi bir ön yüz teknolojisine aşinalık");
    assert.deepEqual(r, [
      "Entity Framework", "LINQ", "xUnit", "NUnit", "Dependency Injection", "SOLID", "Design Patterns", "Blazor", "React", "Angular",
    ].map((text) => ({ text, importance: "nice" })));
  });
  await t("SQL Server spellings, .NET ecosystem names, DI is never an alias", async () => {
    for (const s of ["MS-SQL", "MS SQL Server", "MSSQL Server", "ms-sql server", "MS SQL"]) assert.deepEqual(await names(s), ["SQL Server"], s);
    assert.deepEqual(await names("ASP.NET MVC and ASP.NET Web API, WinForms, Windows Forms"), ["ASP.NET", "MVC", "Web API", "Windows Forms"]);
    assert.deepEqual(await names("We use DI and the mvc pattern in the Ajax era"), ["Ajax"]);
    assert.deepEqual(await names("JUnit, Mockito, pytest, Jest, Selenium, Postman, Jira"), ["JUnit", "Mockito", "Pytest", "Jest", "Selenium", "Postman", "Jira"]);
    assert.deepEqual(await names("an agile team using jira"), []);
  });

  console.log("== extraction: ambiguous names never fire on ordinary words");
  await t("the brief's false-positive sentence yields zero requirements", async () => {
    const r = await extract("We need someone who can go to market fast, a go-to person, on the go; C-level stakeholders; grade C; swift delivery; reactive mindset; spring cleaning; express interest");
    assert.deepEqual(r, []);
  });
  await t("capitalised ordinary-word phrases are guarded too", async () => {
    assert.deepEqual(await extract("Go to market. Go-to person. Be on the Go. Go ahead. Go beyond. Swift delivery. Spring cleaning. React quickly. Express interest. Excel at teamwork."), []);
  });
  await t("Go: capital 'Go' and 'Golang' count; GO, go, Gorilla, Gopher, Google do not", async () => {
    assert.deepEqual(await names("Experience with Go for backend services"), ["Go"]);
    assert.deepEqual(await names("We write (Go) and golang and Golang."), ["Go"]);
    assert.deepEqual(await names("GO go Gorilla Gopher Google gone"), []);
  });
  await t("whole-token boundaries: no partial words", async () => {
    assert.deepEqual(await names("Javascripting Reactive Gorilla Pythonic Dockerfile Typescripts Redisson Sqlite3x"), []);
  });
  await t("punctuation and Turkish suffixes do not break a match", async () => {
    assert.deepEqual(await names("PostgreSQL'e, Docker'ı, React, (Go) ve Kubernetes’te"), ["PostgreSQL", "Docker", "React", "Go", "Kubernetes"]);
  });
  await t("C: only in a technical context, never C-level / Grade C / Vitamin C", async () => {
    assert.deepEqual(await names("C-level stakeholders; Grade C; Vitamin C, iron; plan C and plan D; (C)"), []);
    assert.deepEqual(await names("Strong C programming skills"), ["C"]);
    assert.deepEqual(await names("Experience with C, Python or Rust"), ["C", "Python", "Rust"]);
    assert.deepEqual(await names("Python and C"), ["Python", "C"]);
    assert.deepEqual(await names("C/C++ and Linux"), ["C", "C++", "Linux"]);
  });
  await t("R is not in the dictionary", async () => {
    assert.deepEqual(await names("Experience with R and R programming, R, Python"), ["Python"]);
  });
  await t("Swift, Spring, React, Express: capital rules", async () => {
    assert.deepEqual(await names("Build iOS apps in Swift"), ["iOS", "Swift"]);
    assert.deepEqual(await names("swift delivery of spring features, react to incidents"), []);
    assert.deepEqual(await names("Spring and Spring Boot"), ["Spring", "Spring Boot"]);
    assert.deepEqual(await names("Experience with Node and Express."), ["Node.js", "Express.js"]);
    assert.deepEqual(await names("Express.js, ExpressJS"), ["Express.js"]);
    assert.deepEqual(await names("Express yourself in a team"), []);
  });
  await t("REST is only the exact capital word or RESTful", async () => {
    assert.deepEqual(await names("The rest of the team. Rest assured."), []);
    assert.deepEqual(await names("Design REST APIs, RESTful services"), ["REST"]);
  });

  console.log("== extraction: aliases and symbols");
  await t("aliases collapse to one canonical requirement each", async () => {
    assert.deepEqual(await names("JS, javascript and JavaScript"), ["JavaScript"]);
    assert.deepEqual(await names("k8s and Kubernetes"), ["Kubernetes"]);
    assert.deepEqual(await names("Postgres/PostgreSQL"), ["PostgreSQL"]);
    assert.deepEqual(await names("TS or TypeScript; Node, nodejs, Node.js; ReactJS react.js React"), ["TypeScript", "Node.js", "React"]);
  });
  await t("C#, C++, .NET, Node.js, CI/CD are recognised and distinct from C", async () => {
    const r = await names("We use C#, C++, .NET, Node.js and CI/CD pipelines.");
    assert.deepEqual(r, ["C#", "C++", ".NET", "Node.js", "CI/CD"]);
    assert.ok(!r.includes("C"));
  });
  await t("dotted and compound names win over their parts", async () => {
    assert.deepEqual(await names("ASP.NET Core, Vue.js, Next.js and MS SQL"), ["ASP.NET", "Vue.js", "Next.js", "SQL Server"]);
    assert.deepEqual(await names("PL/SQL and SQL"), ["PL/SQL", "SQL"]);
    assert.deepEqual(await names("Spring Boot"), ["Spring Boot"]);
  });
  await t("first-appearance order, one per technology, capped", async () => {
    assert.deepEqual(await names("Redis, Docker, redis, DOCKER, Go, Redis"), ["Redis", "Docker", "Go"]);
    const many = (await extract("Python Java Kotlin Rust Scala PHP Perl Linux Redis Docker Git Kafka ".repeat(3))).length;
    assert.ok(many <= MAX_REQUIREMENTS);
  });
  await t("Turkish capitals fold: 'KUBERNETES', 'İ' text does not break indices", async () => {
    assert.deepEqual(await names("İstanbul ofisi: KUBERNETES ve DOCKER"), ["Kubernetes", "Docker"]);
  });
  await t("empty or technology-free text gives nothing, without throwing", async () => {
    assert.deepEqual(await extract(""), []);
    assert.deepEqual(await extract("We are a friendly team that likes coffee."), []);
  });
  await t("dictionary is large enough", () => assert.ok(TECH_DICTIONARY_SIZE >= 150, `got ${TECH_DICTIONARY_SIZE}`));

  console.log("== extraction: headings and hints (review round 3)");
  const imp = async (text: string) => Object.fromEntries((await extract(text)).map((r) => [r.text, r.importance]));
  await t("a bullet or phrase line with 'preferred' / 'plus' / 'bonus' is NOT a heading", async () => {
    assert.deepEqual(await imp("Requirements\n- Java\n- Bachelor's degree preferred\n- Docker\n- Kafka"), { Java: "must", Docker: "must", Kafka: "must" });
    assert.deepEqual(await imp("Requirements:\n- Java\n- Fluent English, German is a plus\n- Docker\n- Kubernetes"), { Java: "must", Docker: "must", Kubernetes: "must" });
    assert.deepEqual(await imp("Requirements\nEnglish required, German a plus\n- Java\n- Spring Boot\n- Docker"), { Java: "must", "Spring Boot": "must", Docker: "must" });
    assert.deepEqual(await imp("Requirements:\n- Java\nAnnual bonus\n- Docker\n- Kafka"), { Java: "must", Docker: "must", Kafka: "must" });
    assert.deepEqual(await imp("Requirements:\n- Java\nPlus points for teamwork\n- Docker"), { Java: "must", Docker: "must" });
  });
  await t("a bare line that IS a heading phrase still works (with a modifier / noun)", async () => {
    assert.deepEqual(await imp("Minimum Qualifications\n- Java\nPreferred Qualifications\n- Docker\nBonus points\n- Kafka"), { Java: "must", Docker: "nice", Kafka: "nice" });
    assert.deepEqual(await imp("Required skills\n- Java\nNice to have\n- Docker"), { Java: "must", Docker: "nice" });
  });
  await t("a bullet that is a heading phrase with nothing else is still not a heading", async () => {
    assert.deepEqual(await imp("- Nice to have\n- Docker\n- Kafka\n- Java"), { Docker: "must", Kafka: "must", Java: "must" });
  });
  await t("TR 'olursa güzel olur' inline hint", async () => {
    assert.deepEqual(await imp("Python bilgisi olursa güzel olur."), { Python: "nice" });
  });
  await t("a must cue and a nice cue in one sentence: nice only for the clause with the hint", async () => {
    assert.deepEqual(await imp("Java, Spring Boot and Docker required, Kotlin preferred."), { Java: "must", "Spring Boot": "must", Docker: "must", Kotlin: "nice" });
    assert.deepEqual(await imp("Python zorunlu, Go tercihen."), { Python: "must", Go: "nice" });
    // without a must cue the whole sentence is still nice
    assert.deepEqual(await imp("Docker, Kafka and Redis are a plus."), { Docker: "nice", Kafka: "nice", Redis: "nice" });
  });
  await t("an unrecognised heading ends a nice section", async () => {
    assert.deepEqual(await imp("Nice to have\n- Kafka\nWhat we expect\n- Java\n- Docker"), { Kafka: "nice", Java: "must", Docker: "must" });
    for (const h of ["Beklentiler", "Your profile", "About you", "Who you are", "Profile", "Our expectations:"]) {
      assert.deepEqual(await imp(`Nice to have\n- Kafka\n${h}\n- Java`), { Kafka: "nice", Java: "must" }, h);
    }
  });
  await t("more section titles (and plurals) end a nice section or start one", async () => {
    for (const h of ["Skills", "Your skills", "Tech stack", "What you bring", "Genel nitelikler", "Teknik beklentiler", "İş tanımı", "Must-haves", "Must haves", "Requirements & skills", "Requirements and Qualifications", "Gereksinimler ve beklentiler"]) {
      assert.deepEqual(await imp(`Nice to have\n- Kafka\n${h}\n- Java\n- Docker`), { Kafka: "nice", Java: "must", Docker: "must" }, h);
    }
    for (const h of ["Nice-to-haves", "Nice to haves", "Nice to haves:", "Good to haves", "Bonus & nice to have"]) {
      assert.deepEqual(await imp(`Requirements\n- Java\n${h}\n- Docker`), { Java: "must", Docker: "nice" }, h);
    }
    // not whole-line heading phrases
    assert.deepEqual(await imp("Nice to have\n- Kafka\nSalary and skills growth\n- Java"), { Kafka: "nice", Java: "nice" });
  });
  await t("guards do not look across profile fields (title / tags / description are separate lines)", async () => {
    const app = item({ type: "project", title: "Express delivery app", skills: ["Node.js"] });
    assert.equal((await matchOne("Express.js", [app])).match, "missing");
    assert.equal((await matchOne("Node.js", [app])).match, "met");
    const real = item({ type: "project", title: "Shop", description: "Used Express with Node for the API." });
    assert.equal((await matchOne("Express.js", [real])).match, "met");
    const go = item({ type: "project", title: "Svc", description: "Go\nBack-end services" });
    assert.equal((await matchOne("Go", [go])).match, "met");
    // the same on a posting: a line break ends the guard's reach
    assert.deepEqual(await names("Express\nNode.js"), ["Node.js"]);
    assert.deepEqual(await names("Go\nthrough the code. Python. Docker"), ["Go", "Python", "Docker"]);
  });
  await t("sentence-initial capitalised ordinary words do not count", async () => {
    assert.deepEqual(await extract("Go through the codebase. Spring 2027 start. Rust belt. Unity of the team. Go home. Go for it."), []);
    assert.deepEqual(await names("Experience with Go for backend work. Go is our main language. Spring intake in March."), ["Go"]);
  });
  await t("the same guards apply to profile prose", async () => {
    const p = item({ title: "Hackathon", description: "Organised the Spring 2024 hackathon. Went through the Rust belt. Unity of purpose." });
    for (const tech of ["Spring", "Rust", "Unity", "Go"]) assert.equal((await matchOne(tech, [p])).match, "missing", tech);
    assert.equal((await matchOne("Spring", [item({ title: "API", description: "Built it with Spring and Docker." })])).match, "met");
  });

  console.log("== performance on maximum-size, adversarial input");
  const within = async (label: string, budgetMs: number, fn: () => Promise<unknown>) => {
    const t0 = performance.now();
    await fn();
    const ms = performance.now() - t0;
    console.log(`         ${label}: ${ms.toFixed(0)} ms`);
    assert.ok(ms < budgetMs, `${label} took ${ms.toFixed(0)} ms (budget ${budgetMs})`);
  };
  // Generous on purpose: a browser suite may share the machine. The old quadratic code took 1-11 s.
  const BUDGET = 1000;
  await t("posting side: 20,000 characters of C / short-name / whitespace / punctuation traps", async () => {
    const traps: Record<string, string> = {
      "ts C ": "ts C ".repeat(4000),
      "Go C ": "Go C ".repeat(4000),
      "Go. sentences": "Go. ".repeat(5000),
      "C, lists": "C, ".repeat(6000) + "Python",
      "whitespace run": "sql" + " ".repeat(10000) + "x C",
      "star run": "*".repeat(20000) + "x",
      "required + preferred, one sentence": "Docker required, Kafka preferred, ".repeat(600),
      "newlines": "- Go\n".repeat(4000),
    };
    for (const [label, text] of Object.entries(traps)) await within(label, BUDGET, () => extract(text.slice(0, 20000)));
  });
  await t("matching side: 40 requirements x 200 items x 2000-char descriptions x 30 tags of 40 chars", async () => {
    const techs = ["Python", "Java", "Go", "Rust", "Kotlin", "C#", "C++", "PHP", "Docker", "Kubernetes", "Redis", "Kafka", "PostgreSQL", "MySQL", "MongoDB", "React", "Angular", "Vue.js", "Node.js", "Linux",
      "Git", "AWS", "Azure", "GCP", "Terraform", "Ansible", "Jenkins", "GraphQL", "gRPC", "RabbitMQ", "Elasticsearch", "TypeScript", "JavaScript", "SQL", "HTML", "CSS", "Scala", "Ruby", "Swift", "Flutter"];
    const reqs = techs.map((text) => ({ text, importance: "must" as const }));
    const tagFor = (i: number, j: number) => `tag${i}-${j}-`.padEnd(30, "x") + "Go, C, k8s" .slice(0, 10);
    const items = Array.from({ length: 200 }, (_, i) => item({
      type: (["skill", "project", "experience", "course"] as const)[i % 4],
      title: `Entry ${i}`,
      description: `Built services with Go, C, ${techs[i % 40]} and Docker. `.repeat(60).slice(0, 2000),
      skills: Array.from({ length: 30 }, (_, j) => (tagFor(i, j) + " ".repeat(40)).slice(0, 40)),
    }));
    await keywordAnalyzer.matchRequirements(reqs, items.slice(0, 5)); // warm-up: the budget is for the work, not for JIT start-up
    let out: Awaited<ReturnType<typeof keywordAnalyzer.matchRequirements>> = [];
    await within("40 x 200 x 2000 x 30", BUDGET, async () => { out = await keywordAnalyzer.matchRequirements(reqs, items); });
    assert.equal(out.length, 40);
    assert.ok(out.every((m) => m.profileItemIds.length <= MAX_ITEMS_PER_MATCH));
    assert.equal(out[techs.indexOf("Docker")].match, "met");
  });

  console.log("== matching against the profile");
  await t("a skill item named like the technology: met, with its id", async () => {
    const s = item({ type: "skill", title: "Go" });
    const m = await matchOne("Go", [s, item({ title: "Unrelated" })]);
    assert.deepEqual(m, { index: 0, match: "met", profileItemIds: [s.id] });
  });
  await t("a description naming the technology backs it", async () => {
    const p = item({ type: "project", title: "Shop", description: "Built with Go, React, PostgreSQL" });
    assert.equal((await matchOne("PostgreSQL", [p])).match, "met");
    assert.deepEqual((await matchOne("PostgreSQL", [p])).profileItemIds, [p.id]);
  });
  await t("a skills tag backs it, aliases included (golang -> Go, k8s -> Kubernetes)", async () => {
    const p = item({ type: "experience", title: "Backend developer", skills: ["golang", "k8s"] });
    assert.equal((await matchOne("Go", [p])).match, "met");
    assert.equal((await matchOne("Kubernetes", [p])).match, "met");
  });
  await t("a lowercase skill title still backs the technology", async () => {
    assert.equal((await matchOne("React", [item({ type: "skill", title: "react" })])).match, "met");
    assert.equal((await matchOne("C", [item({ type: "skill", title: "C" })])).match, "met");
  });
  await t("a title with extra words is read like prose", async () => {
    assert.equal((await matchOne("Python", [item({ type: "course", title: "Python for Everybody" })])).match, "met");
  });
  await t("only a beginner skill: partial", async () => {
    const s = item({ type: "skill", title: "C#", level: "beginner" });
    assert.deepEqual(await matchOne("C#", [s]), { index: 0, match: "partial", profileItemIds: [s.id] });
  });
  await t("beginner skill AND a project mentioning it: met, both ids, project after the skill", async () => {
    const s = item({ type: "skill", title: "C#", level: "beginner" });
    const p = item({ type: "project", title: "Game", description: "Written in C# with Unity" });
    const m = await matchOne("C#", [p, s]);
    assert.equal(m.match, "met");
    assert.deepEqual(m.profileItemIds, [s.id, p.id]);
  });
  await t("a beginner non-skill entry is not a beginner skill: still met", async () => {
    const p = item({ type: "project", title: "x", skills: ["C#"], level: "beginner" });
    assert.equal((await matchOne("C#", [p])).match, "met");
  });
  await t("nothing in the profile: missing, no ids", async () => {
    const m = await matchOne("Kafka", [item({ type: "skill", title: "Python" }), item({ title: "Blog", description: "I wrote about Docker." })]);
    assert.deepEqual(m, { index: 0, match: "missing", profileItemIds: [] });
  });
  await t("a related technology is not evidence (SQL is not PostgreSQL; Java is not JavaScript)", async () => {
    assert.equal((await matchOne("PostgreSQL", [item({ type: "skill", title: "SQL" })])).match, "missing");
    assert.equal((await matchOne("Java", [item({ type: "skill", title: "JavaScript" })])).match, "missing");
    assert.equal((await matchOne("Go", [item({ title: "Notes", description: "Gorilla toolkit, go to market, on the go" })])).match, "missing");
  });
  await t("a spoken language entry never backs a technology", async () => {
    assert.equal((await matchOne("Go", [item({ type: "language", title: "Go", level: "B2" })])).match, "missing");
  });
  await t("ids come only from the given items, capped, skills first then work then projects", async () => {
    const items = [
      item({ type: "project", title: "p1", description: "Docker" }),
      item({ type: "experience", title: "e1", description: "Docker" }),
      item({ type: "education", title: "ed", description: "Docker" }),
      item({ type: "skill", title: "Docker", level: "advanced" }),
      item({ type: "project", title: "p2", description: "Docker" }),
      item({ type: "internship", title: "i1", description: "Docker" }),
      item({ type: "project", title: "p3", description: "Docker" }),
    ];
    const m = await matchOne("Docker", items);
    assert.equal(m.profileItemIds.length, MAX_ITEMS_PER_MATCH);
    assert.deepEqual(m.profileItemIds, [items[3].id, items[1].id, items[5].id, items[0].id, items[4].id]);
    const valid = new Set(items.map((i) => i.id));
    assert.ok(m.profileItemIds.every((id) => valid.has(id)));
  });
  await t("one result per requirement, by index", async () => {
    const s = item({ type: "skill", title: "Docker" });
    const reqs = [{ text: "Kafka", importance: "must" as const }, { text: "Docker", importance: "nice" as const }];
    const out = await keywordAnalyzer.matchRequirements(reqs, [s]);
    assert.deepEqual(out.map((m) => [m.index, m.match]), [[0, "missing"], [1, "met"]]);
  });
  await t("end to end through the shared normalisers: extract, match, normalise", async () => {
    const reqs = normalizeExtracted(await extract("Requirements: Go, Docker, Kafka. Nice to have: React."));
    const s = item({ type: "skill", title: "Go", level: "intermediate" });
    const p = item({ type: "project", title: "App", description: "React front end, Docker compose" });
    const final = normalizeMatches(reqs, await keywordAnalyzer.matchRequirements(reqs, [s, p]), new Set([s.id, p.id]));
    assert.deepEqual(final.map((r) => [r.text, r.importance, r.match]), [
      ["Go", "must", "met"], ["Docker", "must", "met"], ["Kafka", "must", "missing"], ["React", "nice", "met"],
    ]);
  });

  console.log("== analyser wiring (pure parts of analyzer.ts)");
  await t("the keyword analyser is free and has its own model name", () => {
    assert.equal(keywordAnalyzer.paid, false);
    assert.equal(keywordAnalyzer.model, KEYWORD_ANALYZER_MODEL);
  });
  await t("gate: fewer than 3 requirements gives the exact error with the real count", () => {
    assert.equal(MIN_KEYWORD_REQUIREMENTS, 3);
    for (const found of [0, 1, 2]) {
      assert.equal(
        keywordGateError(KEYWORD_ANALYZER_MODEL, found),
        `Not enough technical requirements in this posting to score it (found ${found}). Keyword matching only recognises named technologies.`,
      );
    }
    assert.equal(keywordGateError(KEYWORD_ANALYZER_MODEL, 3), null);
    assert.equal(keywordGateError(KEYWORD_ANALYZER_MODEL, 20), null);
  });
  await t("gate applies only to the keyword analyser", () => {
    assert.equal(keywordGateError("fixture", 1), null);
    assert.equal(keywordGateError("claude-whatever", 0), null);
  });
  await t("cache: same inputs and same analyser skip; another analyser or other inputs re-run", () => {
    const existing = { inputsHash: "h1", model: KEYWORD_ANALYZER_MODEL };
    assert.equal(analysisIsCurrent(existing, "h1", KEYWORD_ANALYZER_MODEL), true);
    assert.equal(analysisIsCurrent(existing, "h1", "claude-x"), false);
    assert.equal(analysisIsCurrent(existing, "h2", KEYWORD_ANALYZER_MODEL), false);
    assert.equal(analysisIsCurrent(null, "h1", KEYWORD_ANALYZER_MODEL), false);
    assert.equal(analysisIsCurrent(undefined, "h1", undefined), false);
    // no analyser available: an existing result for the same inputs is still shown
    assert.equal(analysisIsCurrent(existing, "h1", undefined), true);
    assert.equal(analysisIsCurrent(existing, "h2", undefined), false);
  });

  console.log(`\n${n} passed`);
}

main().catch((e) => { console.error(e); process.exit(1); });
