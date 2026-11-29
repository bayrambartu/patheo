import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeInputsHasher } from "../../src/lib/inputs-hash";
import type { MatchableItem } from "../../src/lib/analysis";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };

const item = (o: Partial<MatchableItem>): MatchableItem => ({
  id: "a", type: "experience", title: "Dev", organization: "Acme", startDate: "2020-01", endDate: null,
  isCurrent: true, description: null, skills: [], level: null, ...o,
} as MatchableItem);
const items = [
  item({ id: "b", type: "skill", title: "Go", organization: null, startDate: null, isCurrent: false, description: "d", skills: ["z", "a"], level: "advanced" as never }),
  item({ id: "a" }),
];

// The algorithm as it was in hashInputs before the refactor (saved analyses hold these hashes).
const reference = (posting: string, list: MatchableItem[]) => {
  const stable = [...list].sort((a, b) => a.id.localeCompare(b.id))
    .map((i) => [i.id, i.type, i.title, i.organization, i.startDate, i.endDate, i.isCurrent, i.description, [...i.skills].sort(), i.level]);
  return createHash("sha256").update(JSON.stringify({ postingText: posting.trim(), stable })).digest("hex");
};

console.log("== inputs hash");
t("pinned value from the original hashInputs", () => {
  assert.equal(makeInputsHasher(items)('  Looking for a Go dev "quoted" ü\n'), "a3056d8c8b966649b9443818cd3ac3f3dd6a1dd9d471816be68d023de1baf50d");
  assert.equal(makeInputsHasher([])(""), "6eb6ba32e37cc182397ecf15bc43d368bd62b5b0d3754d0cfd3a483ed978b664");
});
t("byte-identical to the reference for several postings and profiles", () => {
  const postings = ["", "x", "  padded \n", 'quotes " and \\ backslash', "ünïcode İ ş   \u0000", "line\nbreak\r\n"];
  for (const list of [[], [items[0]], items, [...items].reverse()]) {
    const hasher = makeInputsHasher(list);
    for (const p of postings) assert.equal(hasher(p), reference(p, list), JSON.stringify(p));
  }
});
t("different posting or profile gives a different hash; item order does not matter", () => {
  const h = makeInputsHasher(items);
  assert.notEqual(h("one"), h("two"));
  assert.notEqual(h("one"), makeInputsHasher([items[0]])("one"));
  assert.equal(h("one"), makeInputsHasher([...items].reverse())("one"));
});
t("the input list is not reordered", () => {
  const copy = [...items];
  makeInputsHasher(items);
  assert.deepEqual(items.map((i) => i.id), copy.map((i) => i.id));
});

console.log(`${n} passed`);
