import assert from "node:assert/strict";
import { ROLES, globToRegExp, owns, ownersOf, violations, unowned } from "../../scripts/ownership.mjs";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };

console.log("== glob matching");
t("** crosses folders, * does not", () => {
  assert.ok(globToRegExp("src/lib/**").test("src/lib/a/b/c.ts"));
  assert.ok(globToRegExp("src/lib/*.ts").test("src/lib/a.ts"));
  assert.ok(!globToRegExp("src/lib/*.ts").test("src/lib/a/b.ts"));
});
t("**/ matches zero folders as well as many", () => {
  const re = globToRegExp("src/app/**/page.tsx");
  assert.ok(re.test("src/app/page.tsx"));
  assert.ok(re.test("src/app/(app)/tracker/page.tsx"));
  assert.ok(re.test("src/app/(app)/tracker/[id]/page.tsx"));
  assert.ok(!re.test("src/app/(app)/tracker/pages.tsx"));
});
t("regex characters in paths are literal (parentheses, brackets, dots)", () => {
  assert.ok(globToRegExp("src/app/api/**").test("src/app/api/auth/[...nextauth]/route.ts"));
  assert.ok(!globToRegExp("drizzle.config.ts").test("drizzleXconfigXts"));
});

console.log("== who owns what");
const cases: [string, string[]][] = [
  ["src/lib/tracker.ts", ["backend"]],
  ["src/lib/use-today.ts", ["frontend"]],
  ["src/db/schema.ts", ["backend"]],
  ["drizzle/0003_x.sql", ["backend"]],
  ["src/app/(app)/tracker/actions.ts", ["backend"]],
  ["src/app/(auth)/actions.ts", ["backend"]],
  ["src/app/api/auth/[...nextauth]/route.ts", ["backend"]],
  ["src/app/(app)/tracker/page.tsx", ["frontend"]],
  ["src/app/(app)/tracker/_components/metrics.tsx", ["frontend"]],
  ["src/components/ui/button.tsx", ["frontend"]],
  ["src/app/globals.css", ["frontend"]],
  ["tests/unit/x.test.ts", ["backend", "qa"]],
  ["tests/e2e/x.mjs", ["qa"]],
  ["package.json", ["orchestrator"]],
  ["scripts/verify.sh", ["orchestrator"]],
  [".claude/agents/qa.md", ["orchestrator"]],
];
for (const [file, owners] of cases) {
  t(`${file} -> ${owners.join(" + ")}`, () => assert.deepEqual(ownersOf(file).sort(), [...owners].sort()));
}
t("the read-only roles own nothing", () => {
  assert.deepEqual(ROLES["code-reviewer"], []);
  assert.deepEqual(ROLES.research, []);
  assert.ok(!owns("code-reviewer", "src/lib/tracker.ts") && !owns("research", "README.md"));
});
t("only the orchestrator may touch dependencies and config", () => {
  for (const f of ["package.json", "package-lock.json", "next.config.ts", "tsconfig.json", ".gitignore"]) {
    assert.deepEqual(ownersOf(f), ["orchestrator"], f);
  }
});

console.log("== boundaries");
t("backend editing UI is a violation, editing its own files is not", () => {
  assert.deepEqual(violations("backend", ["src/lib/tracker.ts", "src/app/(app)/tracker/page.tsx", "package.json"]), ["src/app/(app)/tracker/page.tsx", "package.json"]);
});
t("frontend editing a server action or the schema is a violation", () => {
  assert.deepEqual(violations("frontend", ["src/app/(app)/tracker/actions.ts", "src/db/schema.ts", "src/components/ui/input.tsx"]), ["src/app/(app)/tracker/actions.ts", "src/db/schema.ts"]);
});
t("qa may edit tests but not product code", () => {
  assert.deepEqual(violations("qa", ["tests/e2e/a.mjs", "src/lib/tracker.ts"]), ["src/lib/tracker.ts"]);
});
t("an unknown role is an error, not a silent pass", () => {
  assert.throws(() => owns("intern", "README.md"), /Unknown role/);
});
t("a file nobody owns is reported", () => {
  assert.deepEqual(unowned(["src/lib/x.ts", "random/thing.txt"]), ["random/thing.txt"]);
});
console.log(`\nALL ${n} CHECKS PASSED`);
