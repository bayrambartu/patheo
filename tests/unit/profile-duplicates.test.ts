import assert from "node:assert/strict";
import { duplicateCheckNeeded, findDuplicateItem, type ItemType } from "../../src/lib/profile-items";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };

const item = (id: string, type: ItemType, title: string, organization: string | null = null) => ({ id, type, title, organization });
const cand = (type: ItemType, title: string, organization: string | null = null) => ({ type, title, organization });

t("skill: case and surrounding spaces are ignored", () => {
  assert.deepEqual(findDuplicateItem(cand("skill", "C#"), [item("1", "skill", "c# ")]), { id: "1", title: "c# " });
  assert.deepEqual(findDuplicateItem(cand("skill", "  Node   JS "), [item("2", "skill", "node js")]), { id: "2", title: "node js" });
});
t("Turkish folding: dotted and dotless I", () => {
  assert.ok(findDuplicateItem(cand("skill", "İstanbul"), [item("1", "skill", "ISTANBUL")]));
  assert.ok(findDuplicateItem(cand("skill", "ISTANBUL"), [item("1", "skill", "istanbul")]));
  assert.ok(findDuplicateItem(cand("language", "Türkçe"), [item("1", "language", "TÜRKÇE")]));
});
t("skill and language: the title alone decides (organisation ignored)", () => {
  assert.ok(findDuplicateItem(cand("skill", "Go", "A"), [item("1", "skill", "go", "B")]));
});
t("different titles are not duplicates", () => {
  assert.equal(findDuplicateItem(cand("skill", "C#"), [item("1", "skill", "C++"), item("2", "skill", "C")]), null);
});
t("experience: same title at another company is not a duplicate", () => {
  assert.equal(findDuplicateItem(cand("experience", "Backend Engineer", "Acme"), [item("1", "experience", "Backend Engineer", "Globex")]), null);
});
t("experience: same title and organisation (folded) is a duplicate", () => {
  assert.ok(findDuplicateItem(cand("experience", "Backend Engineer", "Acme  Inc."), [item("1", "experience", "backend engineer", "ACME INC.")]));
});
t("both organisations empty counts as equal; one empty does not", () => {
  assert.ok(findDuplicateItem(cand("project", "Patheo"), [item("1", "project", "patheo", null)]));
  assert.ok(findDuplicateItem(cand("project", "Patheo", "  "), [item("1", "project", "patheo", null)]));
  assert.equal(findDuplicateItem(cand("project", "Patheo", "Acme"), [item("1", "project", "patheo", null)]), null);
});
t("excludeId skips the entry being edited", () => {
  const list = [item("1", "skill", "C#")];
  assert.equal(findDuplicateItem(cand("skill", "C#"), list, "1"), null);
  assert.ok(findDuplicateItem(cand("skill", "C#"), list, "other"));
  // another entry with the same title is still found
  assert.deepEqual(findDuplicateItem(cand("skill", "C#"), [item("1", "skill", "C#"), item("2", "skill", "c#")], "1"), { id: "2", title: "c#" });
});
t("a different type is not a duplicate", () => {
  assert.equal(findDuplicateItem(cand("skill", "Python"), [item("1", "course", "Python"), item("2", "language", "Python")]), null);
});
t("empty list", () => assert.equal(findDuplicateItem(cand("skill", "C#"), []), null));

console.log("== duplicateCheckNeeded");
t("create always checks", () => {
  assert.equal(duplicateCheckNeeded(undefined, cand("skill", "C#")), true);
});
t("edit that keeps title (and organisation) does not check", () => {
  assert.equal(duplicateCheckNeeded(cand("skill", "C#"), cand("skill", "C#")), false);
  assert.equal(duplicateCheckNeeded(cand("experience", "Dev", "Acme"), cand("experience", "Dev", "Acme")), false);
});
t("a case-only or whitespace-only title change does not check", () => {
  assert.equal(duplicateCheckNeeded(cand("skill", "c#"), cand("skill", "C#")), false);
  assert.equal(duplicateCheckNeeded(cand("skill", "C#"), cand("skill", " C# ")), false);
});
t("renaming to another title checks", () => {
  assert.equal(duplicateCheckNeeded(cand("skill", "C#"), cand("skill", "C++")), true);
});
t("organisation change checks for experience, not for skill", () => {
  assert.equal(duplicateCheckNeeded(cand("experience", "Dev", "Acme"), cand("experience", "Dev", "Globex")), true);
  assert.equal(duplicateCheckNeeded(cand("experience", "Dev", null), cand("experience", "Dev", "Acme")), true);
  assert.equal(duplicateCheckNeeded(cand("skill", "C#", "A"), cand("skill", "C#", "B")), false);
});

console.log(`${n} passed`);
