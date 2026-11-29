import assert from "node:assert/strict";
import { computeSkillsGap, gapKey, type GapInput } from "../../src/lib/skills-gap";
import type { JobRequirement } from "../../src/lib/analysis";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };

const q = (text: string, importance: "must" | "nice", match: "met" | "partial" | "missing"): JobRequirement => ({ text, importance, match, profileItemIds: match === "missing" ? [] : ["x"] });
const app = (id: string, requirements: JobRequirement[], company = `Co ${id}`, role = "Dev"): GapInput => ({ applicationId: id, company, role, requirements });

console.log("== gapKey");
t("case, spaces and trailing dots do not matter", () => {
  const k = gapKey("TypeScript");
  assert.equal(gapKey(" typescript. "), k); assert.equal(gapKey("TYPESCRIPT"), k); assert.equal(gapKey("Type  Script"), "type script");
  assert.equal(gapKey("  TypeScript\t\n"), k);
});
t("+, # and inner dots are part of the word", () => {
  assert.notEqual(gapKey("C++"), gapKey("C")); assert.notEqual(gapKey("C#"), gapKey("C"));
  assert.notEqual(gapKey("C++"), gapKey("C#"));
  assert.equal(gapKey("Node.js"), "node.js"); assert.equal(gapKey("node.js,"), "node.js");
  assert.equal(gapKey("C++."), "c++");
});
t("other punctuation is removed", () => {
  assert.equal(gapKey("(Docker)"), "docker"); assert.equal(gapKey("Docker!"), "docker");
  assert.equal(gapKey("CI/CD"), gapKey("ci cd"));
});
t("Turkish folding", () => {
  assert.equal(gapKey("İngilizce"), gapKey("ingilizce")); assert.equal(gapKey("İNGİLİZCE"), gapKey("ingilizce"));
  assert.equal(gapKey("Işık"), gapKey("IŞIK")); assert.equal(gapKey("Işık"), "işik");
});
t("different wordings are not merged; punctuation-only is empty", () => {
  assert.notEqual(gapKey("3+ years of TypeScript"), gapKey("TypeScript"));
  assert.equal(gapKey("..."), ""); assert.equal(gapKey("   "), "");
});

console.log("== computeSkillsGap");
t("empty input -> []", () => { assert.deepEqual(computeSkillsGap([]), []); assert.deepEqual(computeSkillsGap([app("a", [])]), []); });
t("met requirements are dropped", () => {
  assert.deepEqual(computeSkillsGap([app("a", [q("Go", "must", "met")]), app("b", [q("Go", "must", "met")])]), []);
});
t("weights: must 3, nice 1, partial half", () => {
  const g = computeSkillsGap([
    app("a", [q("Alpha", "must", "missing"), q("Beta", "nice", "missing"), q("Gamma", "must", "partial"), q("Delta", "nice", "partial")]),
  ]);
  const w = Object.fromEntries(g.map((x) => [x.label, x.weight]));
  assert.deepEqual(w, { Alpha: 3, Beta: 1, Gamma: 1.5, Delta: 0.5 });
  assert.deepEqual(g.map((x) => x.label), ["Alpha", "Gamma", "Beta", "Delta"]);
});
t("counts and application details across applications", () => {
  const g = computeSkillsGap([
    app("a", [q("Docker", "must", "missing")], "Acme", "Backend"),
    app("b", [q("docker.", "nice", "partial")], "Beta", "Dev"),
    app("c", [q("Docker", "must", "met")]),
  ]);
  assert.equal(g.length, 1);
  const [d] = g;
  assert.equal(d.key, "docker");
  assert.deepEqual([d.mustCount, d.niceCount, d.missingCount, d.partialCount], [1, 1, 1, 1]);
  assert.equal(d.weight, 3.5);
  assert.deepEqual(d.applications, [
    { id: "a", company: "Acme", role: "Backend", importance: "must", match: "missing" },
    { id: "b", company: "Beta", role: "Dev", importance: "nice", match: "partial" },
  ]);
});
t("one application counts once per key (strongest importance, worse match for it)", () => {
  const g = computeSkillsGap([
    app("a", [q("Docker", "nice", "missing"), q("docker", "must", "partial"), q("DOCKER.", "must", "missing")]),
  ]);
  assert.equal(g.length, 1);
  assert.equal(g[0].applications.length, 1);
  assert.deepEqual(g[0].applications[0], { id: "a", company: "Co a", role: "Dev", importance: "must", match: "missing" });
  assert.equal(g[0].weight, 3);
  // match is judged among entries of the strongest importance only
  const h = computeSkillsGap([app("a", [q("Docker", "nice", "missing"), q("docker", "must", "partial")])]);
  assert.deepEqual([h[0].applications[0].importance, h[0].applications[0].match, h[0].weight], ["must", "partial", 1.5]);
});
t("a met duplicate does not hide or lower a real gap", () => {
  const g = computeSkillsGap([app("a", [q("Docker", "must", "met"), q("docker", "nice", "missing")])]);
  assert.deepEqual(g[0].applications[0], { id: "a", company: "Co a", role: "Dev", importance: "nice", match: "missing" });
});
t("sorted by weight, then application count, then label", () => {
  const g = computeSkillsGap([
    app("a", [q("Zeta", "nice", "missing"), q("Beta", "nice", "missing"), q("Heavy", "must", "missing")]),
    app("b", [q("Zeta", "nice", "missing"), q("Alpha", "nice", "missing")]),
    app("c", [q("Two", "nice", "partial"), q("One", "nice", "missing")]),
    app("d", [q("Two", "nice", "partial")]),
  ]);
  // Heavy 3; Zeta 2; Two 1 (2 apps, partial+partial); Alpha 1, Beta 1, One 1 (1 app)
  assert.deepEqual(g.map((x) => x.label), ["Heavy", "Zeta", "Two", "Alpha", "Beta", "One"]);
});
t("limit keeps the heaviest", () => {
  const reqs = Array.from({ length: 10 }, (_, i) => q(`Skill ${i}`, i === 7 ? "must" : "nice", "missing"));
  const g = computeSkillsGap([app("a", reqs)], 3);
  assert.equal(g.length, 3); assert.equal(g[0].label, "Skill 7");
  assert.deepEqual(computeSkillsGap([app("a", reqs)], 0), []);
  assert.equal(computeSkillsGap([app("a", reqs)]).length, 10);
});
t("label: most frequent wording, ties shortest then alphabetical", () => {
  const label = (texts: string[]) =>
    computeSkillsGap(texts.map((x, i) => app(`a${i}`, [q(x, "nice", "missing")])))[0].label;
  assert.equal(label(["TypeScript", "typescript", "typescript", "TYPESCRIPT."]), "typescript");
  assert.equal(label(["TypeScript.", "typescript"]), "typescript"); // same count, shorter wins
  assert.equal(label(["TypeScript", "Typescript"]), "TypeScript"); // same length: alphabetical ("TypeScript" < "Typescript")
  assert.equal(label([" Docker ", "Docker", "docker"]), "Docker"); // trimmed wordings count together
});
t("input is not mutated", () => {
  const input = [app("a", [q("Docker", "must", "missing")])];
  const copy = JSON.parse(JSON.stringify(input));
  computeSkillsGap(input);
  assert.deepEqual(input, copy);
});
t("requirements with no usable key are skipped", () => {
  assert.deepEqual(computeSkillsGap([app("a", [q("...", "must", "missing")])]), []);
});

console.log(`${n} passed`);
