#!/usr/bin/env node
/**
 * Who may edit which file. This is the single source of truth for the agent
 * team's file boundaries; CLAUDE.md and the agent prompts describe it, this
 * enforces it.
 *
 *   node scripts/ownership.mjs check <role> [files...]   exit 1 if a file is not the role's
 *   node scripts/ownership.mjs owners <files...>          who owns each file
 *   node scripts/ownership.mjs unowned [files...]         files nobody owns (a gap in this table)
 *   node scripts/ownership.mjs table                      the table, as markdown
 *
 * With no files, "check" and "unowned" use everything git sees as changed.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** A leading "!" excludes. A role owns a file when it matches an include and no exclude. */
export const ROLES = {
  backend: [
    "src/db/**",
    "drizzle/**",
    "drizzle.config.ts",
    "src/auth.ts",
    "src/proxy.ts",
    "src/lib/**",
    "!src/lib/use-*.ts",
    "src/app/api/**",
    "src/app/**/actions.ts",
    "tests/unit/**",
  ],
  frontend: [
    "src/components/**",
    "src/app/**/page.tsx",
    "src/app/**/layout.tsx",
    "src/app/**/loading.tsx",
    "src/app/**/error.tsx",
    "src/app/**/not-found.tsx",
    "src/app/**/_components/**",
    "src/app/globals.css",
    "src/app/*.ico",
    "src/lib/use-*.ts",
    "public/**",
    "components.json",
  ],
  // tests/unit is shared with the backend on purpose: authors test their own logic.
  qa: ["tests/**"],
  // Shared, conflict-prone files: only the orchestrator edits these.
  orchestrator: [
    "package.json",
    "package-lock.json",
    "next.config.ts",
    "tsconfig.json",
    "eslint.config.mjs",
    ".gitignore",
    ".env.example",
    "CLAUDE.md",
    "AGENTS.md",
    "README.md",
    "LICENSE",
    ".claude/**",
    "scripts/**",
    "docs/**",
  ],
  // Read-only roles: they report, they never edit.
  "code-reviewer": [],
  research: [],
};

/** "src/app/**\/page.tsx" -> a RegExp. `**` crosses folders, `*` does not. */
export function globToRegExp(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?"; // zero or more whole folders
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") {
      out += "[^/]*";
    } else {
      out += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${out}$`);
}

const compiled = Object.fromEntries(
  Object.entries(ROLES).map(([role, globs]) => [
    role,
    {
      include: globs.filter((g) => !g.startsWith("!")).map(globToRegExp),
      exclude: globs.filter((g) => g.startsWith("!")).map((g) => globToRegExp(g.slice(1))),
    },
  ]),
);

const normalize = (file) => file.replace(/\\/g, "/").replace(/^\.\//, "");

export function owns(role, file) {
  const r = compiled[role];
  if (!r) throw new Error(`Unknown role "${role}". Roles: ${Object.keys(ROLES).join(", ")}`);
  const f = normalize(file);
  return r.include.some((re) => re.test(f)) && !r.exclude.some((re) => re.test(f));
}

export function ownersOf(file) {
  return Object.keys(ROLES).filter((role) => owns(role, file));
}

/** Files `role` is not allowed to touch. */
export function violations(role, files) {
  return files.filter((f) => !owns(role, f));
}

/** Files nobody owns: a gap in the table above. */
export function unowned(files) {
  return files.filter((f) => ownersOf(f).length === 0);
}

/** Every file git sees as changed (modified, added, renamed, untracked), ignoring ignored ones. */
export function changedFiles() {
  const out = execFileSync("git", ["status", "--porcelain", "-uall", "-z"], { encoding: "utf8" });
  const files = [];
  const parts = out.split("\0").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    const status = entry.slice(0, 2);
    files.push(entry.slice(3));
    if (status.includes("R") || status.includes("C")) i++; // the next field is the old name
  }
  return files;
}

export function table() {
  const rows = Object.entries(ROLES).map(
    ([role, globs]) =>
      `| ${role} | ${globs.length ? globs.map((g) => `\`${g}\``).join("<br>") : "(read-only)"} |`,
  );
  return ["| Role | May edit |", "|---|---|", ...rows].join("\n");
}

function main(argv) {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "check": {
      const [role, ...given] = rest;
      if (!role) return usage();
      const files = (given.length ? given : changedFiles()).map(normalize);
      const bad = violations(role, files);
      if (bad.length === 0) {
        console.log(`ok: ${files.length} file(s), all within "${role}"'s ownership`);
        return 0;
      }
      console.error(`"${role}" may not edit ${bad.length} of ${files.length} file(s):`);
      for (const f of bad) {
        const who = ownersOf(f);
        console.error(`  ${f}   (owner: ${who.length ? who.join(" or ") : "nobody"})`);
      }
      return 1;
    }
    case "owners": {
      if (rest.length === 0) return usage();
      for (const f of rest) console.log(`${normalize(f)}: ${ownersOf(f).join(", ") || "(nobody)"}`);
      return 0;
    }
    case "unowned": {
      const files = (rest.length ? rest : changedFiles()).map(normalize);
      const gaps = unowned(files);
      if (gaps.length === 0) {
        console.log("ok: every changed file has an owner");
        return 0;
      }
      console.error("files nobody owns (add them to scripts/ownership.mjs):");
      for (const f of gaps) console.error(`  ${f}`);
      return 1;
    }
    case "table":
      console.log(table());
      return 0;
    default:
      return usage();
  }
}

function usage() {
  console.error("usage: ownership.mjs check <role> [files...] | owners <files...> | unowned [files...] | table");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
