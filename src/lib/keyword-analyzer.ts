import {
  MAX_ITEMS_PER_MATCH,
  MAX_REQUIREMENTS,
  foldCase,
  type ExtractedRequirement,
  type Importance,
  type JobAnalyzer,
  type MatchableItem,
  type RawMatch,
} from "./analysis";
import { stripInvisible } from "./text";

/**
 * Key-free fit analysis by keyword matching.
 *
 * Pure: no database, no network, no React. It finds well-known technologies
 * named in a posting (a curated dictionary with aliases) and looks for each in
 * the user's own profile entries. It costs nothing, so it never reserves AI
 * usage (`paid: false`). The score is still computed by `computeFitScore`.
 *
 * No-fabrication: a requirement only counts as met when one of the user's own
 * entries (its title, skill tags or description) names that technology.
 */

/** Stored in `job_analysis.model`; the UI labels such results "Keyword match". */
export const KEYWORD_ANALYZER_MODEL = "keywords-v1";

/** Fewer recognised requirements than this and the posting is not scored. */
export const MIN_KEYWORD_REQUIREMENTS = 3;

/** The error shown when a posting names too few technologies; null when it is fine. */
export function keywordGateError(model: string, found: number): string | null {
  if (model !== KEYWORD_ANALYZER_MODEL || found >= MIN_KEYWORD_REQUIREMENTS) return null;
  return `Not enough technical requirements in this posting to score it (found ${found}). Keyword matching only recognises named technologies.`;
}

/**
 * Is the stored analysis still the right answer? Same inputs AND the same
 * analyser: a better analyser added later re-runs over keyword results. When no
 * analyser is available (`model` undefined) only the inputs are compared, so an
 * existing result is still shown.
 */
export function analysisIsCurrent(
  existing: { inputsHash: string; model: string } | undefined | null,
  inputsHash: string,
  model: string | undefined,
): boolean {
  if (!existing || existing.inputsHash !== inputsHash) return false;
  return model === undefined || existing.model === model;
}

/* -------------------------------------------------------------------------- */
/*  Dictionary                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Each entry: canonical display name, then its aliases.
 *
 * An alias is matched case-insensitively with Turkish folding, EXCEPT an alias
 * written with a leading "=": that one is matched exactly as spelled (case
 * sensitive). It is used for names that are also ordinary words or short
 * abbreviations ("=Go", "=Swift", "=React", "=REST"), so "go to market",
 * "swift delivery", "react quickly" and "the rest of the team" do not fire.
 * The canonical name itself is NOT implicitly an alias; list it.
 */
type Entry = readonly [canonical: string, ...aliases: string[]];

const DICTIONARY: readonly Entry[] = [
  // Languages
  ["JavaScript", "javascript", "js", "ecmascript"],
  ["TypeScript", "typescript", "ts"],
  ["Python", "python"],
  ["Java", "java"],
  ["Go", "=Go", "golang"],
  ["Rust", "=Rust"],
  ["Kotlin", "kotlin"],
  ["Swift", "=Swift"],
  ["SwiftUI", "swiftui"],
  ["C#", "c#", "csharp", "c sharp"],
  ["C++", "c++", "cpp"],
  ["C", "=C"], // context only, see `findCMentions`
  ["Objective-C", "objective-c", "objective c"],
  ["PHP", "php"],
  ["Ruby", "=Ruby"],
  ["Scala", "scala"],
  ["Dart", "=Dart"],
  ["Elixir", "elixir"],
  ["Haskell", "haskell"],
  ["Perl", "=Perl"],
  ["Lua", "=Lua"],
  ["Groovy", "=Groovy"],
  ["Clojure", "clojure"],
  ["Erlang", "erlang"],
  ["F#", "f#"],
  ["MATLAB", "matlab"],
  ["COBOL", "cobol"],
  ["Solidity", "solidity"],
  ["Bash", "bash"],
  ["PowerShell", "powershell"],
  ["Shell scripting", "shell scripting", "shell script", "shell scripts"],
  ["SQL", "sql"],
  ["PL/SQL", "pl/sql", "plsql"],
  ["T-SQL", "t-sql", "tsql"],
  ["HTML", "html", "html5"],
  ["CSS", "css", "css3"],
  ["Sass", "=Sass", "=SASS", "scss"],
  ["WebAssembly", "webassembly", "wasm"],
  // Front end
  ["React", "=React", "react.js", "reactjs"],
  ["React Native", "react native", "react-native"],
  ["Next.js", "next.js", "nextjs"],
  ["Vue.js", "vue.js", "vuejs", "vue"],
  ["Nuxt", "nuxt", "nuxt.js", "nuxtjs"],
  ["Angular", "angular", "angularjs", "angular.js"],
  ["Svelte", "svelte", "sveltekit"],
  ["Redux", "redux"],
  ["RxJS", "rxjs"],
  ["jQuery", "jquery"],
  ["Tailwind CSS", "tailwind css", "tailwindcss", "tailwind"],
  ["Bootstrap", "=Bootstrap"],
  ["Material UI", "material ui", "material-ui", "mui"],
  ["Webpack", "webpack"],
  ["Vite", "=Vite"],
  ["Storybook", "storybook"],
  ["Flutter", "flutter"],
  ["Electron", "=Electron"],
  ["Ionic", "=Ionic"],
  ["Three.js", "three.js", "threejs"],
  // Back end
  ["Node.js", "=Node", "node.js", "nodejs"],
  ["Express.js", "express.js", "expressjs", "=Express"],
  ["NestJS", "nestjs", "nest.js"],
  ["Spring", "=Spring", "spring framework"],
  ["Spring Boot", "spring boot", "springboot"],
  ["Hibernate", "=Hibernate"],
  ["Django", "django"],
  ["Flask", "=Flask"],
  ["FastAPI", "fastapi"],
  ["Laravel", "laravel"],
  ["Symfony", "symfony"],
  ["Ruby on Rails", "ruby on rails", "=Rails"],
  [".NET", ".net", "dotnet", "dot net", ".net core"],
  // "ASP.NET MVC" / "ASP.NET Web API" are deliberately NOT aliases: they read as two
  // technologies, ASP.NET plus MVC / Web API, so a profile naming either one backs it.
  ["ASP.NET", "asp.net", "asp.net core"],
  ["MVC", "=MVC"],
  ["Web API", "web api", "webapi", "web apis"],
  ["WPF", "wpf"],
  ["MVVM", "mvvm"],
  ["Windows Forms", "windows forms", "windows form", "winforms"],
  ["Blazor", "blazor"],
  ["LINQ", "linq"],
  ["Ajax", "ajax"],
  ["xUnit", "xunit"],
  ["NUnit", "nunit"],
  ["Mockito", "mockito"],
  ["Dependency Injection", "dependency injection", "bağımlılık enjeksiyonu"], // "DI" is too ambiguous: never an alias
  ["Entity Framework", "entity framework", "ef core"],
  ["GraphQL", "graphql"],
  ["REST", "=REST", "restful", "rest api", "rest apis", "restful api", "restful apis"],
  ["gRPC", "grpc"],
  ["WebSocket", "websocket", "websockets"],
  ["Microservices", "microservice", "microservices", "mikroservis", "mikroservisler"],
  ["OpenAPI", "openapi", "swagger"],
  ["OAuth", "oauth", "oauth2", "oauth 2.0"],
  ["JWT", "=JWT", "json web token", "json web tokens"],
  ["SSO", "=SSO", "single sign-on", "single sign on"],
  ["Protobuf", "protobuf", "protocol buffers"],
  ["MQTT", "=MQTT"],
  // Data stores and pipelines
  ["PostgreSQL", "postgresql", "postgres", "psql"],
  ["MySQL", "mysql"],
  ["MariaDB", "mariadb"],
  ["SQLite", "sqlite"],
  ["SQL Server", "sql server", "mssql", "ms sql", "ms-sql", "ms sql server", "ms-sql server", "mssql server", "microsoft sql server"],
  ["Oracle Database", "oracle database", "oracle db", "=Oracle"],
  ["MongoDB", "mongodb", "mongo"],
  ["Redis", "redis"],
  ["Elasticsearch", "elasticsearch", "elastic search"],
  ["OpenSearch", "opensearch"],
  ["Cassandra", "cassandra", "apache cassandra"],
  ["DynamoDB", "dynamodb"],
  ["NoSQL", "nosql"],
  ["Firebase", "firebase"],
  ["Supabase", "supabase"],
  ["Neo4j", "neo4j"],
  ["ClickHouse", "clickhouse"],
  ["CouchDB", "couchdb"],
  ["InfluxDB", "influxdb"],
  ["Snowflake", "=Snowflake"],
  ["BigQuery", "bigquery"],
  ["Redshift", "redshift"],
  ["Prisma", "=Prisma"],
  ["TypeORM", "typeorm"],
  ["SQLAlchemy", "sqlalchemy"],
  ["Hadoop", "hadoop"],
  ["Spark", "apache spark", "pyspark"],
  ["Airflow", "airflow", "apache airflow"],
  ["dbt", "=dbt"],
  ["ETL", "=ETL"],
  ["Kafka", "kafka", "apache kafka"],
  ["RabbitMQ", "rabbitmq", "rabbit mq"],
  ["ActiveMQ", "activemq"],
  ["NATS", "=NATS"],
  // Cloud and DevOps
  ["AWS", "aws", "amazon web services"],
  ["GCP", "gcp", "google cloud", "google cloud platform"],
  ["Azure", "azure", "microsoft azure"],
  ["AWS Lambda", "aws lambda"],
  ["Amazon S3", "amazon s3", "aws s3", "=S3"],
  ["EC2", "=EC2", "amazon ec2", "aws ec2"],
  ["Serverless", "serverless"],
  ["Docker", "docker"],
  ["Kubernetes", "kubernetes", "k8s"],
  ["OpenShift", "openshift"],
  ["Helm", "=Helm"],
  ["Istio", "istio"],
  ["Terraform", "terraform"],
  ["Pulumi", "pulumi"],
  ["CloudFormation", "cloudformation"],
  ["Ansible", "ansible"],
  ["Vagrant", "vagrant"],
  ["Jenkins", "jenkins"],
  ["GitHub Actions", "github actions"],
  ["GitLab CI", "gitlab ci", "gitlab ci/cd"],
  ["CircleCI", "circleci"],
  ["ArgoCD", "argocd", "argo cd"],
  ["CI/CD", "ci/cd", "cicd", "ci-cd", "ci cd"],
  ["DevOps", "devops"],
  ["Prometheus", "prometheus"],
  ["Grafana", "grafana"],
  ["Datadog", "datadog"],
  ["Nginx", "nginx"],
  ["Linux", "linux"],
  ["Unix", "=Unix", "=UNIX"],
  ["Windows Server", "windows server"],
  ["Git", "git"],
  ["GitHub", "github"],
  ["GitLab", "gitlab"],
  ["Bitbucket", "bitbucket"],
  ["Jira", "=Jira"],
  ["Confluence", "=Confluence"],
  ["Cloudflare", "cloudflare"],
  ["Vercel", "=Vercel"],
  ["Heroku", "=Heroku"],
  ["Maven", "=Maven"],
  ["Gradle", "gradle"],
  ["npm", "=npm"],
  ["Yarn", "=Yarn"],
  ["pnpm", "pnpm"],
  ["ESLint", "eslint"],
  // Testing
  ["Jest", "=Jest"],
  ["Cypress", "=Cypress"],
  ["Playwright", "=Playwright"],
  ["Selenium", "selenium"],
  ["JUnit", "junit"],
  ["Pytest", "pytest"],
  ["Postman", "=Postman"],
  ["TDD", "=TDD", "test driven development", "test-driven development"],
  // Data science and AI
  ["TensorFlow", "tensorflow"],
  ["PyTorch", "pytorch"],
  ["scikit-learn", "scikit-learn", "sklearn"],
  ["Pandas", "=Pandas"],
  ["NumPy", "numpy"],
  ["Jupyter", "jupyter"],
  ["Machine Learning", "machine learning", "makine öğrenmesi", "makine öğrenimi", "=ML"],
  ["Deep Learning", "deep learning", "derin öğrenme"],
  ["NLP", "=NLP", "natural language processing", "doğal dil işleme"],
  ["Computer Vision", "computer vision", "bilgisayarlı görü"],
  ["LLM", "=LLM", "=LLMs", "large language model", "large language models"],
  ["Hugging Face", "hugging face", "huggingface"],
  ["LangChain", "langchain"],
  ["Tableau", "tableau"],
  ["Power BI", "power bi", "powerbi"],
  ["Looker", "=Looker"],
  ["Excel", "=Excel"],
  // Mobile
  ["Android", "android"],
  ["iOS", "=iOS"],
  ["Jetpack Compose", "jetpack compose"],
  ["Xamarin", "xamarin"],
  // Practices, design and other tools
  // Agile: only the capital word or "agile methodology"; plain "agile team" is an adjective.
  ["Agile", "=Agile", "agile methodology", "agile methodologies", "agile development"],
  ["Scrum", "scrum"],
  ["Kanban", "kanban"],
  ["OOP", "=OOP", "object oriented programming", "object-oriented programming", "nesne yönelimli programlama"],
  ["SOLID", "=SOLID"],
  ["Domain-Driven Design", "=DDD", "domain driven design", "domain-driven design"],
  ["Clean Architecture", "clean architecture"],
  ["Design Patterns", "design patterns", "tasarım desenleri"],
  ["Figma", "figma"],
  ["Unity", "=Unity"],
  ["Unreal Engine", "unreal engine"],
  ["Stripe", "=Stripe"],
  ["WordPress", "wordpress"],
  ["Shopify", "shopify"],
  ["Salesforce", "salesforce"],
  ["SAP", "=SAP"],
  ["Photoshop", "photoshop"],
];

export const TECH_DICTIONARY_SIZE = DICTIONARY.length;

type Guard = (original: string, start: number, end: number) => boolean;

/** Reads `n` characters after / before a span, for the guards below. */
const after = (s: string, end: number, n = 24) => s.slice(end, end + n);
const before = (s: string, start: number, n = 12) => s.slice(Math.max(0, start - n), start);

/** True when the span starts a sentence or a list line (nothing but a bullet or end punctuation before it). */
const sentenceInitial = (s: string, start: number) => {
  const b = before(s, start, 8);
  return b === "" ? start === 0 : /(?:[.!?;\n]\s*|[-*•–—]\s+)$/.test(b);
};

/**
 * Extra rules for the ambiguous names. Guards never look across a line break
 * (profile fields are joined with "\n"). A guard returns false to reject a
 * match. They apply only to the exact alias they are keyed by. They run on
 * posting text and on profile prose alike, so "Organised the Spring 2024
 * hackathon" does not back Spring.
 *  - Go: only the capital "Go" (or "golang"). Not "Go to market", "Go-to",
 *    "Go ahead/beyond/live/getter" or "on the Go". At the start of a sentence
 *    also not "Go through/home/out/back/over/for/with ..." ("Experience with Go
 *    for backend work" is fine). ("GO" is not recognised.)
 *  - Swift: only the capital "Swift"; not "Swift delivery/response/action...".
 *  - Spring: only the capital "Spring"; not "Spring cleaning/break/season/
 *    intake/term/semester ..." nor "Spring 2027" (a year).
 *  - Express: only next to Node (within 40 characters); "Express interest" no.
 *    "Express.js" and "ExpressJS" are always fine.
 *  - React: only the capital "React"; not "React to/quickly/fast/promptly...".
 *    ("reactive", "reaction" never match: whole-token boundaries.)
 *  - Excel: only the capital "Excel"; not the verb ("Excel at/in/as...").
 *  - Unity: not "Unity of ..."; Rust: not "Rust belt".
 *  - R is not in the dictionary at all.
 *  - C: see `findCMentions`.
 * Known limit: profile prose is matched without negation handling ("never used
 * Docker" counts as naming Docker). It is still the user's own text.
 */
const GUARDS: Record<string, Guard> = {
  "=Go": (s, start, end) =>
    !/^[ \t-]+(?:to|ahead|beyond|above|live|getter|further|big)(?![\p{L}\p{N}])/iu.test(after(s, end)) &&
    !/\bon the[ \t]+$/i.test(before(s, start)) &&
    !(
      sentenceInitial(s, start) &&
      /^[ \t]+(?:through|home|out|back|over|for|with|on|off|forward)(?![\p{L}\p{N}])/iu.test(after(s, end))
    ),
  "=Swift": (s, _start, end) =>
    !/^[ \t]+(?:delivery|response|action|turnaround|resolution|growth|decisions?|movement|pace|execution)/i.test(after(s, end)),
  "=Spring": (s, _start, end) =>
    !/^[ \t]+(?:\d{4}|cleaning|break|season|time|semester|festival|equinox|term|intake|flowers?)/i.test(after(s, end)),
  "=Express": (s, start, end) => {
    // Node must be on the SAME line (fields of a profile entry are joined with "\n").
    const lineStart = s.lastIndexOf("\n", start - 1) + 1;
    const nl = s.indexOf("\n", end);
    const lineEnd = nl === -1 ? s.length : nl;
    return /node(?:\.?js)?/i.test(s.slice(Math.max(lineStart, start - 40), Math.min(lineEnd, end + 40)));
  },
  "=React": (s, _start, end) =>
    !/^[ \t]+(?:to|quickly|fast|promptly|well|appropriately|swiftly)(?![\p{L}])/iu.test(after(s, end)),
  "=Excel": (s, _start, end) => !/^[ \t]+(?:at|in|as|under|by|with)(?![\p{L}])/iu.test(after(s, end)),
  "=Unity": (s, _start, end) => !/^[ \t]+of(?![\p{L}])/iu.test(after(s, end)),
  "=Rust": (s, _start, end) => !/^[ \t]+belt(?![\p{L}])/iu.test(after(s, end)),
};

type Alias = { canon: string; key: string; cs: boolean; guard?: Guard };

/** Only matched through context, never as a plain alias. */
const CONTEXT_ONLY = new Set(["=C"]);

function buildAliases(): { aliases: Alias[]; byCanon: Map<string, Alias[]> } {
  const aliases: Alias[] = [];
  const byCanon = new Map<string, Alias[]>();
  for (const [canon, ...raw] of DICTIONARY) {
    const mine: Alias[] = [];
    for (const spec of raw) {
      const cs = spec.startsWith("=");
      const key = cs ? spec.slice(1) : foldCase(spec);
      mine.push({ canon, key, cs, guard: GUARDS[spec] });
      if (!CONTEXT_ONLY.has(spec)) aliases.push(mine[mine.length - 1]);
    }
    byCanon.set(canon, mine);
  }
  // Longest first, so "SQL Server" wins over "SQL" and "Spring Boot" over "Spring".
  aliases.sort((a, b) => b.key.length - a.key.length);
  return { aliases, byCanon };
}

const { aliases: ALIASES, byCanon: ALIASES_BY_CANON } = buildAliases();

/* -------------------------------------------------------------------------- */
/*  Finding technologies in text                                              */
/* -------------------------------------------------------------------------- */

type Mention = { canon: string; start: number; end: number };

const WORD = /[\p{L}\p{N}_]/u;
const ALNUM = /[\p{L}\p{N}]/u;

/**
 * Whole-token boundaries. A name must not touch a letter, digit or underscore
 * on either side ("Javascripting", "Reactive", "Gorilla" never match), must not
 * be the tail of a dotted name (the "js" in "Node.js", the ".NET" in
 * "ASP.NET") or the head of one (the "node" in "node.js"), and a short name
 * must not be the head of "C++" / "C#". Apostrophes and punctuation are fine:
 * "PostgreSQL'e", "Docker'ı", "React,", "(Go)".
 */
function boundaryOk(text: string, start: number, end: number, key: string): boolean {
  const prev = start > 0 ? text[start - 1] : "";
  const next = end < text.length ? text[end] : "";
  if (prev && WORD.test(prev)) return false;
  if (prev === "." && start >= 2 && WORD.test(text[start - 2])) return false;
  if (key.length <= 3 && prev === "-") return false;
  if (next && WORD.test(next)) return false;
  if (next === "." && end + 1 < text.length && ALNUM.test(text[end + 1])) return false;
  if (key.length <= 2 && (next === "+" || next === "#")) return false;
  return true;
}

/** NFC + invisible characters removed, plus a folded copy with the SAME length (index for index). */
function prepare(text: string): { norm: string; folded: string } {
  const norm = stripInvisible(text).normalize("NFC");
  // Fast path: folding the whole text keeps every index when no character changes length.
  const whole = foldCase(norm);
  if (whole.length === norm.length) return { norm, folded: whole };
  let folded = "";
  for (const ch of norm) {
    const f = foldCase(ch);
    folded += f.length === ch.length ? f : ch;
  }
  return { norm, folded };
}

/** C is too short to trust alone, so it needs a technical context (see below). */
const C_WORD_BEFORE = /(?:grade|vitamin|class|plan|type|level|section|option|tier|group|hepatitis|category|tip|part)[ \t]+$/i;
const C_CONTEXT_AFTER = /^[ \t]+(?:programming|language|development|developers?|programlama)(?![\p{L}])/iu;
const LIST_SEPARATOR = /^\s*(?:[,/&]|and|or|ve|veya|ile)?\s*$/i;
/** Longest stretch between two names that still counts as "next to each other in a list". */
const MAX_LIST_GAP = 8;

/** Is the text between two positions a list separator ("," "/" "&" "and" "or" "ve" "veya" "ile")? Length-capped first, so it is cheap. */
function separatedBy(norm: string, from: number, to: number): boolean {
  if (to <= from || to - from > MAX_LIST_GAP) return false;
  const between = norm.slice(from, to);
  return between.trim() !== "" && LIST_SEPARATOR.test(between);
}

/**
 * "C": an exact capital "C" standing alone, and only in a technical context:
 * followed by "programming" / "language" / "development", or right next to
 * another recognised technology in a list ("C, C++, Python", "C/C++", "Python
 * and C"). Never "C-level", "Grade C", "Vitamin C", "(C)", "C." in a name.
 * `others` must be sorted by start; only the two nearest neighbours are looked at.
 */
function findCMentions(norm: string, others: Mention[]): Mention[] {
  const found: Mention[] = [];
  const re = /(?<![\p{L}\p{N}_#+.\-])C(?![\p{L}\p{N}_+#-]|\.[\p{L}\p{N}])/gu;
  for (const m of norm.matchAll(re)) {
    const start = m.index ?? 0;
    const end = start + 1;
    if (C_WORD_BEFORE.test(before(norm, start, 14))) continue;
    let ok = C_CONTEXT_AFTER.test(after(norm, end));
    if (!ok) {
      let lo = 0;
      let hi = others.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (others[mid].start < end) lo = mid + 1;
        else hi = mid;
      }
      const prev = lo > 0 ? others[lo - 1] : undefined;
      const next = others[lo];
      ok =
        (prev !== undefined && separatedBy(norm, prev.end, start)) ||
        (next !== undefined && separatedBy(norm, end, next.start));
    }
    if (ok) found.push({ canon: "C", start, end });
  }
  return found;
}

/** Every dictionary technology named in `text`, in order of appearance. */
function findMentions(norm: string, folded: string): Mention[] {
  const spans: Mention[] = [];
  const taken = new Uint8Array(norm.length); // positions already claimed by a longer alias
  for (const alias of ALIASES) {
    const hay = alias.cs ? norm : folded;
    const key = alias.key;
    let from = 0;
    for (;;) {
      const at = hay.indexOf(key, from);
      if (at === -1) break;
      from = at + 1;
      const end = at + key.length;
      if (!boundaryOk(hay, at, end, key)) continue;
      let busy = false;
      for (let i = at; i < end; i++) {
        if (taken[i]) {
          busy = true;
          break;
        }
      }
      if (busy) continue;
      if (alias.guard && !alias.guard(norm, at, end)) continue;
      spans.push({ canon: alias.canon, start: at, end });
      taken.fill(1, at, end);
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return [...spans, ...findCMentions(norm, spans)].sort((a, b) => a.start - b.start);
}

/* -------------------------------------------------------------------------- */
/*  Importance: headings and inline hints (English and Turkish)               */
/* -------------------------------------------------------------------------- */

const NOT_WORD = String.raw`(?<![\p{L}\p{N}])`;
const NOT_WORD_AFTER = String.raw`(?![\p{L}\p{N}])`;
const phrases = (list: string[]) => list.map((p) => foldCase(p).replace(/ /g, String.raw`[\s-]+`)).join("|");

const NICE_PHRASES = [
  "nice to have", "nice to haves", "good to have", "good to haves", "preferred", "preferably", "bonus", "plus", "pluses", "a plus",
  "desirable", "tercihen", "artı", "olursa güzel olur",
];
const MUST_PHRASES = [
  "requirements", "requirement", "required", "qualifications", "qualification", "must have", "must haves",
  "what you['’]ll need", "what you need", "aranan nitelikler", "aranan özellikler", "gereksinimler",
  "şartlar", "olmazsa olmaz", "beklentilerimiz", "beklentiler",
];
/** Turkish words that take suffixes: matched as a prefix. */
const NICE_PREFIXES = String.raw`tercih[\s-]+(?:sebebi|nedeni)\p{L}*|avantaj\p{L}*`;
const MUST_PREFIXES = String.raw`gereksinim\p{L}*|şart\p{L}*`;

/** Heading words, found anywhere in a short "Heading: text" prefix. Nice is tested first: "Preferred qualifications" is nice. */
const NICE_HEADING = new RegExp(`${NOT_WORD}(?:(?:${phrases(NICE_PHRASES)})${NOT_WORD_AFTER}|${NICE_PREFIXES})`, "u");
const MUST_HEADING = new RegExp(`${NOT_WORD}(?:(?:${phrases(MUST_PHRASES)})${NOT_WORD_AFTER}|${MUST_PREFIXES})`, "u");

/**
 * Other well-known section titles: they end a nice-to-have section (and reset
 * to must). Includes "what we expect", "your profile", "about you".
 */
const OTHER_PHRASES = [
  "skills", "your skills", "tech stack", "what you bring", "genel nitelikler", "teknik beklentiler",
  "responsibilities", "benefits", "about", "we offer", "what we offer", "what you['’]ll do", "what we expect",
  "we expect", "your profile", "profile", "about you", "who you are", "who we are", "the role", "ideal candidate",
  "sorumluluklar", "sunduklarımız", "hakkımızda", "yapacaklarınız", "iş tanımı", "job description", "aday profili",
].map((p) => p.replace(/ /g, String.raw`\s+`));
// Folded like the text they are tested on (Turkish İ / ı), so "İş tanımı" matches.
const OTHER_FOLDED = OTHER_PHRASES.map(foldCase);
const OTHER_HEADING = new RegExp(`^(?:${OTHER_FOLDED.join("|")})(?![\\p{L}])`, "u");
const OTHER_BARE = new RegExp(`^(?:${OTHER_FOLDED.join("|")})(?:\\s+[\\p{L}\\p{N}'’]+){0,3}$`, "u");

/**
 * A line with NO colon is a heading only when the WHOLE line is a heading
 * phrase, with at most one modifier before and one noun after ("Minimum
 * qualifications", "Required skills", "Bonus points"). "Annual bonus",
 * "Bachelor's degree preferred" and "English required, German a plus" are not.
 */
const BARE_MODS = "minimum|basic|key|essential|mandatory|additional|technical|desired|other|bonus|preferred|required|extra";
const HEAD_WORD =
  `(?:(?:${BARE_MODS})\\s+)?(?:(?:${phrases([...NICE_PHRASES, ...MUST_PHRASES])})|${NICE_PREFIXES}|${MUST_PREFIXES}|${OTHER_FOLDED.join("|")})` +
  `(?:\\s+(?:skills|qualifications|requirements|experience|technologies|points|items|section|nitelikler|özellikler))?`;
/** One heading phrase, or two joined by "&" / "and" / "ve" ("Requirements & skills"). */
const BARE_KNOWN = new RegExp(`^${HEAD_WORD}(?:\\s*(?:&|and|ve)\\s*${HEAD_WORD})?$`, "u");

/**
 * Hints inside one sentence that mark its technologies as nice-to-have:
 * "nice to have", "preferred", "bonus", "is a plus", "tercihen", "tercih
 * sebebidir", "artı", "avantaj", "olursa güzel olur". Tested on folded text.
 */
const INLINE_NICE = new RegExp(
  `${NOT_WORD}(?:nice[\\s-]+to[\\s-]+have|good[\\s-]+to[\\s-]+have|preferred|preferably|bonus|desirable|tercihen|` +
    `tercih\\s+(?:sebebi|nedeni)\\p{L}*|avantaj\\p{L}*|olursa\\s+g[uü]zel\\s+olur|arti(?:dir|si|lar)?${NOT_WORD_AFTER}|` +
    `(?:(?:is|are|be|as|being)\\s+)?(?:an?\\s+)(?:(?:big|huge|real|definite|major)\\s+)?(?:plus|advantage)${NOT_WORD_AFTER})`,
  "u",
);
/** A cue that something is required. With a nice cue in the same sentence, the nice cue only reaches its own comma-clause. */
const MUST_CUE = new RegExp(`${NOT_WORD}(?:required|must|mandatory|essential|zorunlu\\p{L}*|gerekli\\p{L}*|şart\\p{L}*)${NOT_WORD_AFTER}`, "u");

type Segment = { start: number; end: number };

/** Splits into sentences (and lines): ". ", "! ", "? ", "; " and newlines end one. "Node.js" and "3.5" do not. */
function segments(norm: string): { seg: Segment; newLine: boolean }[] {
  const out: { seg: Segment; newLine: boolean }[] = [];
  let start = 0;
  let newLine = true;
  const push = (end: number) => {
    for (let i = start; i < end; i++) {
      if (!/\s/.test(norm[i])) {
        out.push({ seg: { start, end }, newLine });
        newLine = false;
        return;
      }
    }
  };
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (ch === "\n") {
      push(i);
      start = i + 1;
      newLine = true;
    } else if (".!?;".includes(ch) && (i + 1 === norm.length || /\s/.test(norm[i + 1]))) {
      push(i + 1);
      start = i + 1;
    }
  }
  push(norm.length);
  return out;
}

function classifyHeading(prefix: string): Importance | "other" | null {
  const folded = foldCase(prefix);
  if (NICE_HEADING.test(folded)) return "nice";
  if (MUST_HEADING.test(folded)) return "must";
  if (OTHER_HEADING.test(folded.trim())) return "other";
  return null;
}

const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const BULLET = /^\s*(?:[-*•–—]|\d{1,2}[.)])\s+/;
const LEADING_MARK = /[\s#*>\-•–—]/;
const TRAILING_MARK = /[\s*_]/;

/**
 * Importance of every mention. Default is must; a heading changes it for what
 * follows (heading alone on its line: until the next heading; heading with
 * text after the colon: for the rest of that line). A bullet line is never a
 * bare heading. A sentence carrying an inline hint is nice whatever the
 * heading says; when it also says "required"/"must", only the comma-clause
 * that holds the hint is nice.
 */
function importanceByMention(norm: string, folded: string, mentions: Mention[]): Importance[] {
  const result: Importance[] = mentions.map(() => "must");
  let persistent: Importance = "must";
  let lineOverride: Importance | null = null;
  let mi = 0; // mentions are sorted and segments come in order, so one forward pass

  for (const { seg, newLine } of segments(norm)) {
    if (newLine) lineOverride = null;
    while (mi < mentions.length && mentions[mi].start < seg.start) mi++;
    const first = mi;
    while (mi < mentions.length && mentions[mi].start < seg.end) mi++;
    const hasTech = mi > first;

    // Strip bullets and markdown before looking for a heading.
    const text = norm.slice(seg.start, seg.end);
    const isBullet = newLine && BULLET.test(text);
    let lead = 0;
    while (lead < text.length && LEADING_MARK.test(text[lead])) lead++;
    let tail = text.length;
    while (tail > lead && TRAILING_MARK.test(text[tail - 1])) tail--;
    const body = text.slice(lead, tail);

    const colon = body.indexOf(":");
    let headingKind: Importance | "other" | null = null;
    let hasContent = true;
    if (colon > 0 && colon <= 70 && wordCount(body.slice(0, colon)) <= 7) {
      hasContent = body.slice(colon + 1).trim() !== "";
      headingKind = classifyHeading(body.slice(0, colon));
      // "Some other title:" alone on its line ends a nice section; a bullet never does.
      if (!hasContent && (isBullet || hasTech)) headingKind = null;
      else if (!hasContent && headingKind === null) headingKind = "other";
    } else if (colon === -1 && !isBullet && !hasTech && body.length <= 80 && wordCount(body) <= 6) {
      // A bare heading line: the WHOLE line must be a heading phrase.
      hasContent = false;
      if (BARE_KNOWN.test(foldCase(body))) headingKind = classifyHeading(body);
      else if (OTHER_BARE.test(foldCase(body))) headingKind = "other";
    }

    let kind: Importance = lineOverride ?? persistent;
    if (headingKind) {
      const importance: Importance = headingKind === "other" ? "must" : headingKind;
      if (hasContent) lineOverride = importance;
      else {
        persistent = importance;
        lineOverride = null;
      }
      kind = importance;
    }

    if (!hasTech) continue;
    const segFolded = folded.slice(seg.start, seg.end);
    if (!INLINE_NICE.test(segFolded)) {
      for (let i = first; i < mi; i++) result[i] = kind;
    } else if (!MUST_CUE.test(segFolded)) {
      for (let i = first; i < mi; i++) result[i] = "nice";
    } else {
      // Mixed: "Java and Docker required, Kotlin preferred." Only the clause with the hint is nice.
      const clauses: { end: number; nice: boolean }[] = [];
      let from = seg.start;
      for (;;) {
        const comma = folded.indexOf(",", from);
        const end = comma === -1 || comma >= seg.end ? seg.end : comma;
        clauses.push({ end, nice: INLINE_NICE.test(folded.slice(from, end)) });
        if (end >= seg.end) break;
        from = end + 1;
      }
      let k = 0;
      for (let i = first; i < mi; i++) {
        while (k < clauses.length - 1 && mentions[i].start >= clauses[k].end) k++;
        result[i] = clauses[k].nice ? "nice" : kind;
      }
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*  Extraction                                                                */
/* -------------------------------------------------------------------------- */

function extract(postingText: string): ExtractedRequirement[] {
  const { norm, folded } = prepare(postingText);
  const mentions = findMentions(norm, folded);
  const importance = importanceByMention(norm, folded, mentions);

  const order: string[] = [];
  const best = new Map<string, Importance>();
  mentions.forEach((m, i) => {
    const seen = best.get(m.canon);
    if (seen === undefined) {
      order.push(m.canon);
      best.set(m.canon, importance[i]);
    } else if (importance[i] === "must") {
      best.set(m.canon, "must"); // named as must anywhere: must
    }
  });
  return order.slice(0, MAX_REQUIREMENTS).map((text) => ({ text, importance: best.get(text) ?? "must" }));
}

/* -------------------------------------------------------------------------- */
/*  Matching against the profile                                              */
/* -------------------------------------------------------------------------- */

/** Folded alias -> canonical names, for values that ARE the technology: "golang", "K8S", "c". */
const CANON_BY_EXACT_KEY = new Map<string, string[]>();
for (const [canon, aliases] of ALIASES_BY_CANON) {
  for (const a of aliases) {
    const key = foldCase(a.key);
    const list = CANON_BY_EXACT_KEY.get(key) ?? [];
    if (!list.includes(canon)) list.push(canon);
    CANON_BY_EXACT_KEY.set(key, list);
  }
}

/**
 * What one profile entry names, computed ONCE per analysis (one scan over its
 * title, tags and description together, never one per requirement). A title or
 * a skill tag that is exactly the technology counts in any case; everything
 * else is read as prose under the strict rules above.
 */
function itemEvidence(item: MatchableItem): { techs: Set<string>; folded: string } {
  const techs = new Set<string>();
  if (item.type === "language") return { techs, folded: "" }; // a spoken language is never a technology
  const exact = (value: string) => {
    for (const canon of CANON_BY_EXACT_KEY.get(foldCase(value.normalize("NFC").trim())) ?? []) techs.add(canon);
  };
  exact(item.title);
  for (const tag of item.skills) exact(tag);
  // "\n" between the fields: no name or list context can span two fields.
  const { norm, folded } = prepare([item.title, ...item.skills, item.description ?? ""].join("\n"));
  for (const m of findMentions(norm, folded)) techs.add(m.canon);
  return { techs, folded };
}

/** Not a dictionary name (cannot happen from our own extractor): whole-token containment. */
function containsToken(folded: string, name: string): boolean {
  const key = foldCase(name);
  if (!key) return false;
  let from = 0;
  for (;;) {
    const at = folded.indexOf(key, from);
    if (at === -1) return false;
    if (boundaryOk(folded, at, at + key.length, key)) return true;
    from = at + 1;
  }
}

const TYPE_RANK: Record<string, number> = { skill: 0, experience: 1, internship: 1, project: 2 };
const LEVEL_RANK: Record<string, number> = { advanced: 0, intermediate: 1, beginner: 3 };

/** Skills first (stronger levels first), then work, then projects, then the rest. */
const evidenceRank = (item: MatchableItem) =>
  (TYPE_RANK[item.type] ?? 3) * 10 + (item.type === "skill" ? (LEVEL_RANK[item.level ?? ""] ?? 2) : 0);

const isBeginnerSkill = (item: MatchableItem) => item.type === "skill" && item.level === "beginner";

function match(requirements: ExtractedRequirement[], items: MatchableItem[]): RawMatch[] {
  const evidenceOf = items.map((item, order) => ({ item, order, ...itemEvidence(item) }));
  return requirements.map((req, index) => {
    const known = ALIASES_BY_CANON.has(req.text);
    const evidence = evidenceOf
      .filter((e) => (known ? e.techs.has(req.text) : containsToken(e.folded, req.text)))
      .sort((a, b) => evidenceRank(a.item) - evidenceRank(b.item) || a.order - b.order)
      .map((e) => e.item);
    if (evidence.length === 0) return { index, match: "missing", profileItemIds: [] };
    // Only a beginner-level skill backs it: a start, not the whole requirement.
    const level = evidence.every(isBeginnerSkill) ? "partial" : "met";
    return {
      index,
      match: level,
      profileItemIds: evidence.slice(0, MAX_ITEMS_PER_MATCH).map((i) => i.id),
    };
  });
}

export const keywordAnalyzer: JobAnalyzer = {
  model: KEYWORD_ANALYZER_MODEL,
  paid: false,
  async extractRequirements(postingText: string): Promise<ExtractedRequirement[]> {
    return extract(postingText);
  },
  async matchRequirements(
    requirements: ExtractedRequirement[],
    items: MatchableItem[],
  ): Promise<RawMatch[]> {
    return match(requirements, items);
  },
};
