import assert from "node:assert/strict";
import {
  CV_SECTIONS, applyRewrite, buildCvHeader, buildDraftItems, cvPlainText, editItemText, formatCvDateRange,
  layoutCv, localizedText, moveItem, setIncluded, MAX_CV_TEXT_CHARS,
  type CvHeader, type CvItem, type CvSourceItem,
} from "../../src/lib/cv";
import { hashCvInputs } from "../../src/lib/cv-hash";
import { fixtureRewriter } from "../../src/lib/fixture-rewriter";
import type { JobRequirement } from "../../src/lib/analysis";

let n = 0;
const t = (name: string, fn: () => void | Promise<void>) => {
  const r = fn();
  if (r instanceof Promise) throw new Error("use ta() for async tests");
  n++; console.log("  PASS ", name);
};
const pending: Promise<void>[] = [];
const ta = (name: string, fn: () => Promise<void>) => {
  pending.push(fn().then(() => { n++; console.log("  PASS ", name); }));
};

let seq = 0;
const src = (o: Partial<CvSourceItem> & { type: CvSourceItem["type"]; title: string }): CvSourceItem => ({
  id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
  organization: null, startDate: null, endDate: null, isCurrent: false, description: null,
  locale: "en", skills: [], level: null, source: "manual", evidenceUrl: null, translations: {},
  ...o,
});

const job = src({ type: "experience", title: "Backend Engineer", organization: "Acme", startDate: "2024-05-01", isCurrent: true,
  description: "Built the billing API and cut invoice errors by 40%. Served 1000 customers.", skills: ["TypeScript", "PostgreSQL"] });
const oldJob = src({ type: "experience", title: "Support Agent", organization: "Initech", startDate: "2020-01-01", endDate: "2021-02-01", description: "Answered tickets." });
const intern = src({ type: "internship", title: "Dev Intern", organization: "Globex", description: "Wrote scripts." });
const proj = src({ type: "project", title: "Patheo", description: "A job agenda." });
const proj2 = src({ type: "project", title: "Blog", description: "Wrote posts." });
const edu = src({ type: "education", title: "BSc Computer Engineering", organization: "METU", startDate: "2016-09-01", endDate: "2020-06-01" });
const cert = src({ type: "certificate", title: "AWS Developer", organization: "Amazon" });
const skTs = src({ type: "skill", title: "TypeScript", level: "advanced" });
const skJava = src({ type: "skill", title: "Java", level: "beginner" });
const skDocker = src({ type: "skill", title: "Docker", level: "intermediate" });
const skCpp = src({ type: "skill", title: "C++", level: "beginner" });
const skC = src({ type: "skill", title: "C" });
const langEn = src({ type: "language", title: "English", level: "C1" });
const langTr = src({ type: "language", title: "Turkish", level: "native" });
const all = [oldJob, job, intern, proj, proj2, edu, cert, skTs, skJava, skDocker, skCpp, skC, langEn, langTr];

const req = (importance: "must" | "nice", ids: string[], text = "r"): JobRequirement =>
  ({ text, importance, match: ids.length ? "met" : "missing", profileItemIds: ids });
const posting = "We use JavaScript and Docker daily. Familiarity with C++ is a plus.";
const byId = (items: CvItem[], id: string) => items.find((i) => i.profileItemId === id)!;
const section = (items: CvItem[], type: string) => items.filter((i) => i.type === type).sort((a, b) => a.order - b.order);

console.log("== buildDraftItems");
const reqs = [req("nice", [proj2.id], "nice one"), req("must", [proj.id, job.id], "must a"), req("must", [skTs.id], "must b"), req("nice", [job.id])];
const draft = buildDraftItems(all, reqs, posting, "en");
t("every profile entry appears exactly once", () => {
  assert.equal(draft.length, all.length);
  assert.deepEqual(draft.map((d) => d.profileItemId).sort(), all.map((a) => a.id).sort());
});
t("included = cited + education + languages + cited-or-named skills; nothing else", () => {
  const included = draft.filter((d) => d.included).map((d) => d.profileItemId).sort();
  const expected = [job.id, proj.id, proj2.id, edu.id, langEn.id, langTr.id, skTs.id, skDocker.id, skCpp.id].sort();
  assert.deepEqual(included, expected);
  for (const e of [oldJob, intern, cert, skJava, skC]) assert.equal(byId(draft, e.id).included, false, e.title);
});
t("must-cited before nice-cited before uncited before excluded, ties keep profile order", () => {
  assert.deepEqual(section(draft, "project").map((d) => d.profileItemId), [proj.id, proj2.id]);
  assert.deepEqual(section(draft, "experience").map((d) => d.profileItemId), [job.id, oldJob.id]);
  // skills: TypeScript (must), then uncited-but-named (Docker, C++) in profile order, then excluded
  assert.deepEqual(section(draft, "skill").map((d) => d.title), ["TypeScript", "Docker", "C++", "Java", "C"]);
});
t("order is contiguous 0..n-1 per section", () => {
  for (const type of CV_SECTIONS) {
    assert.deepEqual(section(draft, type).map((d) => d.order), section(draft, type).map((_, i) => i), type);
  }
});
t("a must-have beats a nice-to-have even when the nice one comes first in the list", () => {
  const d = buildDraftItems([proj2, proj], [req("nice", [proj2.id]), req("must", [proj.id])], "", "en");
  assert.deepEqual(section(d, "project").map((x) => x.profileItemId), [proj.id, proj2.id]);
});
t("two entries cited by different must-haves are ordered by the first citing must-have, not profile order", () => {
  // profile order: proj, proj2; the first must cites proj2, the second cites proj
  const d = buildDraftItems([proj, proj2], [req("must", [proj2.id]), req("must", [proj.id])], "", "en");
  assert.deepEqual(section(d, "project").map((x) => x.profileItemId), [proj2.id, proj.id]);
});
t("the same holds for nice-to-haves, and the first citing requirement wins", () => {
  const d = buildDraftItems([proj, proj2], [req("nice", [proj2.id]), req("nice", [proj.id, proj2.id])], "", "en");
  assert.deepEqual(section(d, "project").map((x) => x.profileItemId), [proj2.id, proj.id]);
  const e = buildDraftItems([proj, proj2], [req("nice", [proj2.id]), req("nice", [proj.id])], "", "en");
  assert.deepEqual(section(e, "project").map((x) => x.profileItemId), [proj2.id, proj.id]);
});
t("text starts as the profile wording", () => {
  const j = byId(draft, job.id);
  assert.equal(j.text, job.description); assert.equal(j.sourceText, job.description);
  assert.equal(j.origin, "profile"); assert.deepEqual(j.flagged, []);
});
t("without an analysis everything is included", () => {
  const d = buildDraftItems(all, null, posting, "en");
  assert.ok(d.every((i) => i.included));
  assert.deepEqual(section(d, "experience").map((x) => x.profileItemId), [oldJob.id, job.id]);
});
t("an empty requirement list (analysis with nothing cited) keeps only education and languages", () => {
  const d = buildDraftItems(all, [], "", "en");
  assert.deepEqual(d.filter((i) => i.included).map((i) => i.type).sort(), ["education", "language", "language"]);
});

console.log("== skills named in the posting");
t("'Java' inside 'JavaScript' is NOT a mention", () => {
  const d = buildDraftItems([skJava], [], "Strong JavaScript skills required.", "en");
  assert.equal(d[0].included, false);
});
t("a whole word counts, case-insensitively, also next to punctuation", () => {
  assert.equal(buildDraftItems([skJava], [], "Experience with java, kotlin.", "en")[0].included, true);
  assert.equal(buildDraftItems([skJava], [], "(Java)", "en")[0].included, true);
});
t("'C' is not found in 'C++', and 'C++' is found", () => {
  assert.equal(buildDraftItems([skC], [], "We write C++ daily", "en")[0].included, false);
  assert.equal(buildDraftItems([skCpp], [], "We write C++ daily", "en")[0].included, true);
});
t("a skill title with regex characters does not throw", () => {
  const odd = src({ type: "skill", title: "(.*" });
  assert.doesNotThrow(() => buildDraftItems([odd], [], "text", "en"));
});

console.log("== localized text");
const translated = src({ type: "experience", title: "Engineer", description: "Built things.", translations: { tr: { title: "Mühendis", description: "Bir şeyler geliştirdim." } } });
t("same locale -> own wording; other locale -> cached translation; none cached -> original", () => {
  assert.deepEqual(localizedText(translated, "en"), { title: "Engineer", text: "Built things." });
  assert.deepEqual(localizedText(translated, "tr"), { title: "Mühendis", text: "Bir şeyler geliştirdim." });
  assert.deepEqual(localizedText(job, "tr").title, "Backend Engineer");
});
t("a draft in tr uses the translation", () => {
  const d = buildDraftItems([translated], null, "", "tr");
  assert.equal(d[0].title, "Mühendis"); assert.equal(d[0].text, "Bir şeyler geliştirdim."); assert.equal(d[0].sourceText, d[0].text);
});

console.log("== editing is pure");
const snapshot = JSON.stringify(draft);
t("setIncluded", () => {
  const out = setIncluded(draft, job.id, false);
  assert.equal(byId(out, job.id).included, false); assert.equal(byId(draft, job.id).included, true);
  assert.equal(JSON.stringify(draft), snapshot);
  assert.equal(byId(setIncluded(draft, oldJob.id, true), oldJob.id).included, true);
});
t("moveItem swaps neighbours within a section", () => {
  const out = moveItem(draft, proj2.id, "up");
  assert.deepEqual(section(out, "project").map((d) => d.profileItemId), [proj2.id, proj.id]);
  assert.deepEqual(section(out, "project").map((d) => d.order), [0, 1]);
  assert.equal(JSON.stringify(draft), snapshot);
});
t("moveItem is a no-op at the ends and for unknown ids", () => {
  assert.deepEqual(moveItem(draft, proj.id, "up"), draft);
  assert.deepEqual(moveItem(draft, proj2.id, "down"), draft);
  assert.deepEqual(moveItem(draft, "nope", "up"), draft);
});
t("moveItem never crosses sections (first of a section moved up stays in its section)", () => {
  const out = moveItem(draft, edu.id, "up");
  assert.deepEqual(out, draft);
  const moved = moveItem(draft, skDocker.id, "up");
  assert.deepEqual(moved.filter((i) => i.type !== "skill"), draft.filter((i) => i.type !== "skill"));
});
t("editItemText: own words, blank lines dropped, origin user; null resets to the profile wording", () => {
  const edited = editItemText(draft, job.id, "  Led billing.  \n\n   \nShipped it. ");
  const j = byId(edited, job.id);
  assert.equal(j.text, "Led billing.\nShipped it."); assert.equal(j.origin, "user"); assert.deepEqual(j.flagged, []);
  assert.equal(JSON.stringify(draft), snapshot);
  const reset = byId(editItemText(edited, job.id, null), job.id);
  assert.equal(reset.text, job.description); assert.equal(reset.origin, "profile");
});
t("editing clears flags", () => {
  const flagged = draft.map((i) => (i.profileItemId === job.id ? { ...i, flagged: ["37"] } : i));
  assert.deepEqual(byId(editItemText(flagged, job.id, "x"), job.id).flagged, []);
});

console.log("== applyRewrite: rewording yes, new facts no");
const sources = all;
const d0 = buildDraftItems(all, null, "", "en");
const jt = byId(d0, job.id);
t("a grounded rewrite becomes origin model", () => {
  const out = applyRewrite(d0, [{ profileItemId: job.id, text: "Developed the billing API in TypeScript and reduced invoice errors by 40%." }], sources, "en");
  const j = byId(out, job.id);
  assert.equal(j.origin, "model"); assert.match(j.text, /Developed the billing API/); assert.deepEqual(j.flagged, []);
  assert.equal(j.sourceText, jt.sourceText);
  assert.equal(byId(d0, job.id).origin, "profile", "input not mutated");
});
t("an invented number and technology are rejected: original text, origin profile, flagged", () => {
  const out = applyRewrite(d0, [{ profileItemId: job.id, text: "Cut cloud costs by 37% with Kubernetes." }], sources, "en");
  const j = byId(out, job.id);
  assert.equal(j.text, jt.sourceText); assert.equal(j.origin, "profile");
  assert.ok(j.flagged.includes("37")); assert.ok(j.flagged.includes("Kubernetes"));
});
t("a rewrite equal to the original (ignoring blank lines and indentation) stays the profile's, not 'model'", () => {
  const out = applyRewrite(d0, [{ profileItemId: job.id, text: `  ${jt.sourceText}  \n\n` }], sources, "en");
  assert.equal(byId(out, job.id).origin, "profile"); assert.equal(byId(out, job.id).text, jt.sourceText); assert.deepEqual(byId(out, job.id).flagged, []);
  // a previously model-worded entry that is "reworded" back to the original is the profile's again
  const first = applyRewrite(d0, [{ profileItemId: job.id, text: "Built the billing API." }], sources, "en");
  const back = applyRewrite(first, [{ profileItemId: job.id, text: jt.sourceText }], sources, "en");
  assert.equal(byId(back, job.id).origin, "profile");
});
t("a tr rewrite is grounded against the localized (translated) text, not only the original", () => {
  const withTr = src({ type: "experience", title: "Engineer", description: "Built things.",
    translations: { tr: { title: "Mühendis", description: "Acme'de Terraform ile 12 servis kurdum." } } });
  const trDraft = buildDraftItems([withTr], null, "", "tr");
  const ok = applyRewrite(trDraft, [{ profileItemId: withTr.id, text: "Terraform kullanarak 12 servis geliştirdim." }], [withTr], "tr");
  assert.equal(ok[0].origin, "model"); assert.deepEqual(ok[0].flagged, []);
  // the same text in "en" has no backing for Terraform and 12 in the original wording
  const enDraft = buildDraftItems([withTr], null, "", "en");
  const bad = applyRewrite(enDraft, [{ profileItemId: withTr.id, text: "Terraform kullanarak 12 servis geliştirdim." }], [withTr], "en");
  assert.equal(bad[0].origin, "profile"); assert.ok(bad[0].flagged.includes("12"));
  // and a fact in neither wording is caught in tr
  const invented = applyRewrite(trDraft, [{ profileItemId: withTr.id, text: "Kubernetes ile 99 servis kurdum." }], [withTr], "tr");
  assert.equal(invented[0].origin, "profile"); assert.ok(invented[0].flagged.includes("99"));
});
t("tr rewrites: an invented Turkish company is flagged and reverted, reusing the source's names is accepted", () => {
  const trSrc = src({ type: "experience", title: "Yazılım Mühendisi", organization: "Türk Telekom", locale: "tr",
    description: "Fatura sistemini Ankara ekibiyle geliştirdim ve hataları %40 azalttım.", skills: ["TypeScript"] });
  const trDraft = buildDraftItems([trSrc], null, "", "tr");
  const bad = applyRewrite(trDraft, [{ profileItemId: trSrc.id, text: "Fatura sistemini Şişecam için Ankara'da geliştirdim." }], [trSrc], "tr");
  assert.equal(bad[0].origin, "profile"); assert.equal(bad[0].text, trSrc.description);
  assert.deepEqual(bad[0].flagged, ["Şişecam"]);
  const lower = applyRewrite(trDraft, [{ profileItemId: trSrc.id, text: "Fatura sistemini kubernetes üzerinde geliştirdim." }], [trSrc], "tr");
  assert.deepEqual(lower[0].flagged, ["kubernetes"]);
  const ok = applyRewrite(trDraft, [{ profileItemId: trSrc.id, text: "Türk Telekom için Ankara'da fatura sistemini TypeScript ile geliştirdim; hataları %40 azalttım." }], [trSrc], "tr");
  assert.equal(ok[0].origin, "model"); assert.deepEqual(ok[0].flagged, []);
  const first = applyRewrite(trDraft, [{ profileItemId: trSrc.id, text: "Trendyol'da fatura sistemini geliştirdim." }], [trSrc], "tr");
  assert.deepEqual(first[0].flagged, ["Trendyol"]); assert.equal(first[0].origin, "profile");
  const start = applyRewrite(trDraft, [{ profileItemId: trSrc.id, text: "Geliştirdim: Ankara ekibiyle fatura sistemini ve hataların %40 azalmasını." }], [trSrc], "tr");
  assert.equal(start[0].origin, "model", "a sentence starting with a capitalised Turkish verb is fine");
});
t("a rewrite that was model text and is now rejected goes back to the original", () => {
  const first = applyRewrite(d0, [{ profileItemId: job.id, text: "Built the billing API." }], sources, "en");
  assert.equal(byId(first, job.id).origin, "model");
  const second = applyRewrite(first, [{ profileItemId: job.id, text: "Built the billing API on Kubernetes." }], sources, "en");
  assert.equal(byId(second, job.id).text, jt.sourceText); assert.equal(byId(second, job.id).origin, "profile");
});
t("a user-edited entry is never changed", () => {
  const edited = editItemText(d0, job.id, "My own words");
  const out = applyRewrite(edited, [{ profileItemId: job.id, text: "Built the billing API." }], sources, "en");
  assert.equal(byId(out, job.id).text, "My own words"); assert.equal(byId(out, job.id).origin, "user");
});
t("excluded entries, unknown ids, empty and too-long texts are ignored", () => {
  const excluded = setIncluded(d0, job.id, false);
  assert.deepEqual(applyRewrite(excluded, [{ profileItemId: job.id, text: "Built the billing API." }], sources, "en"), excluded);
  assert.deepEqual(applyRewrite(d0, [{ profileItemId: "ghost", text: "x" }], sources, "en"), d0);
  assert.deepEqual(applyRewrite(d0, [{ profileItemId: job.id, text: "  \n " }], sources, "en"), d0);
  assert.deepEqual(applyRewrite(d0, [{ profileItemId: job.id, text: "a ".repeat(MAX_CV_TEXT_CHARS) }], sources, "en"), d0);
  assert.deepEqual(applyRewrite(d0, [{ profileItemId: job.id, text: 42 as unknown as string }], sources, "en"), d0);
});
t("an entry whose source no longer exists is left as it is", () => {
  const without = sources.filter((s) => s.id !== job.id);
  assert.deepEqual(applyRewrite(d0, [{ profileItemId: job.id, text: "Built the billing API." }], without, "en"), d0);
});
t("a fact is grounded against ITS OWN entry, not another one", () => {
  const out = applyRewrite(d0, [{ profileItemId: proj.id, text: "Built it with PostgreSQL." }], sources, "en");
  assert.deepEqual(byId(out, proj.id).flagged, ["PostgreSQL"]);
});

console.log("== fixture rewriter");
const reqFor = (items: CvItem[], postingText: string) => ({
  postingText, locale: "en" as const, requirements: [],
  items: items.filter((i) => i.included && i.sourceText).map((i) => ({ profileItemId: i.profileItemId, type: i.type, title: i.title, text: i.sourceText, skills: i.skills })),
});
ta("normal output puts one sentence per line and passes grounding unflagged", async () => {
  const result = await fixtureRewriter.rewrite(reqFor(d0, "anything"));
  assert.equal(fixtureRewriter.model, "fixture");
  const out = applyRewrite(d0, result, sources, "en");
  assert.equal(byId(out, job.id).text, "Built the billing API and cut invoice errors by 40%.\nServed 1000 customers.");
  assert.equal(byId(out, job.id).origin, "model");
  assert.equal(byId(out, proj.id).origin, "profile", "a one-sentence entry comes back unchanged and is not labelled as reworded");
  assert.ok(out.every((i) => i.flagged.length === 0));
});
ta("with [fixture:invent] every reworded entry is flagged and reverted", async () => {
  const result = await fixtureRewriter.rewrite(reqFor(d0, "Great role [fixture:invent]"));
  const out = applyRewrite(d0, result, sources, "en");
  const reworded = d0.filter((i) => i.included && i.sourceText);
  assert.ok(reworded.length > 0);
  for (const i of reworded) {
    const o = byId(out, i.profileItemId);
    assert.ok(o.flagged.includes("37") && o.flagged.includes("Kubernetes"), i.title);
    assert.equal(o.text, i.sourceText); assert.equal(o.origin, "profile");
  }
});

console.log("== layout");
const header: CvHeader = { name: "Ada Lovelace", email: "ada@example.com", phone: "+90 555 000 00 00", location: "Istanbul",
  linkedinUrl: "https://www.linkedin.com/in/ada/", websiteUrl: null, githubUrl: "https://github.com/ada" };
const doc = { locale: "en" as const, header, items: buildDraftItems(all, reqs, posting, "en") };
t("excluded entries are absent; sections follow CV_SECTIONS order, empty ones are skipped", () => {
  const blocks = layoutCv(doc);
  const text = cvPlainText(blocks);
  assert.ok(!text.includes("Support Agent")); assert.ok(!text.includes("Dev Intern")); assert.ok(!text.includes("AWS Developer"));
  const headings = blocks.filter((b) => b.kind === "heading").map((b) => (b as { section: string }).section);
  assert.deepEqual(headings, ["experience", "project", "education", "skill", "language"]);
  assert.deepEqual(headings, CV_SECTIONS.filter((s) => headings.includes(s)));
});
t("name and contact come first, urls without scheme and trailing slash", () => {
  const blocks = layoutCv(doc);
  assert.deepEqual(blocks[0], { kind: "name", text: "Ada Lovelace" });
  assert.deepEqual(blocks[1], { kind: "contact", parts: ["ada@example.com", "+90 555 000 00 00", "Istanbul", "www.linkedin.com/in/ada", "github.com/ada"] });
});
t("skills and languages are one list line with localized levels", () => {
  const lists = layoutCv(doc).filter((b) => b.kind === "list") as { section: string; text: string }[];
  assert.deepEqual(lists.map((l) => l.section), ["skill", "language"]);
  assert.equal(lists[0].text, "TypeScript (Advanced), Docker (Intermediate), C++ (Beginner)");
  assert.equal(lists[1].text, "English (C1), Turkish (Native)");
  const tr = layoutCv({ ...doc, locale: "tr" }).filter((b) => b.kind === "list") as { text: string }[];
  assert.equal(tr[1].text, "English (C1), Turkish (Ana dil)");
  assert.match(tr[0].text, /TypeScript \(İleri\)/);
});
t("entry block: title, organization, dates, body lines, technologies", () => {
  const e = layoutCv(doc).find((b) => b.kind === "entry" && b.profileItemId === job.id)!;
  assert.deepEqual(e, { kind: "entry", profileItemId: job.id, title: "Backend Engineer", subtitle: "Acme", dates: "May 2024 – Present",
    lines: ["Built the billing API and cut invoice errors by 40%. Served 1000 customers."], skills: "Technologies: TypeScript, PostgreSQL" });
});
t("tr headings, 'Halen' and Turkish month names", () => {
  const trItems = buildDraftItems([translated, edu, job], null, "", "tr");
  const blocks = layoutCv({ locale: "tr", header, items: trItems });
  const text = cvPlainText(blocks);
  assert.match(text, /Deneyim/); assert.match(text, /Eğitim/);
  assert.match(text, /Mayıs 2024 – Halen/);
  assert.match(text, /Eylül 2016 – Haziran 2020/);
  assert.match(text, /Teknolojiler: TypeScript, PostgreSQL/);
});
t("date ranges: single date, open end, no date", () => {
  assert.equal(formatCvDateRange({ startDate: "2024-05-01", endDate: null, isCurrent: false }, "en"), "May 2024");
  assert.equal(formatCvDateRange({ startDate: "2024-05-01", endDate: "2025-01-01", isCurrent: false }, "en"), "May 2024 – January 2025");
  assert.equal(formatCvDateRange({ startDate: null, endDate: "2025-01-01", isCurrent: false }, "en"), null);
  assert.equal(formatCvDateRange({ startDate: "2024-05-01", endDate: null, isCurrent: true }, "tr"), "Mayıs 2024 – Halen");
});
t("cvPlainText contains every block's text, in order", () => {
  const blocks = layoutCv(doc);
  const text = cvPlainText(blocks);
  let at = 0;
  const strings: string[] = [];
  for (const b of blocks) {
    if (b.kind === "name" || b.kind === "heading" || b.kind === "list") strings.push(b.text);
    if (b.kind === "contact") strings.push(...b.parts);
    if (b.kind === "entry") strings.push(b.title, ...(b.subtitle ? [b.subtitle] : []), ...(b.dates ? [b.dates] : []), ...b.lines, ...(b.skills ? [b.skills] : []));
  }
  for (const s of strings) { const i = text.indexOf(s, at); assert.ok(i >= at, `missing or out of order: ${s}`); at = i + s.length; }
});
t("a header without a name or contact details prints neither block", () => {
  const blocks = layoutCv({ locale: "en", header: { ...header, name: "", email: null, phone: null, location: null, linkedinUrl: null, githubUrl: null }, items: [] });
  assert.deepEqual(blocks, []);
});
t("buildCvHeader: name falls back to the email's local part, then to empty", () => {
  const none = { phone: null, location: null, linkedinUrl: null, websiteUrl: null, githubUrl: null };
  assert.equal(buildCvHeader({ name: " Ada ", email: "a@b.c" }, none).name, "Ada");
  assert.equal(buildCvHeader({ name: null, email: "ada.l@example.com" }, none).name, "ada.l");
  assert.equal(buildCvHeader({ name: null, email: null }, null).name, "");
});

console.log("== hashCvInputs");
const base = hashCvInputs("Posting text", all, header);
t("stable under item reordering and skill reordering, and under surrounding whitespace in the posting", () => {
  assert.equal(hashCvInputs("Posting text", [...all].reverse(), header), base);
  assert.equal(hashCvInputs("  Posting text \n", all, header), base);
  const shuffled = all.map((i) => (i.id === job.id ? { ...i, skills: [...i.skills].reverse() } : i));
  assert.equal(hashCvInputs("Posting text", shuffled, header), base);
});
t("changes when a profile entry changes (description, skills, translation)", () => {
  assert.notEqual(hashCvInputs("Posting text", all.map((i) => (i.id === job.id ? { ...i, description: "other" } : i)), header), base);
  assert.notEqual(hashCvInputs("Posting text", all.map((i) => (i.id === job.id ? { ...i, skills: ["Go"] } : i)), header), base);
  assert.notEqual(hashCvInputs("Posting text", all.map((i) => (i.id === job.id ? { ...i, translations: { tr: { title: "x" } } } : i)), header), base);
  assert.notEqual(hashCvInputs("Posting text", all.slice(1), header), base);
});
t("changes when the posting changes", () => assert.notEqual(hashCvInputs("Other posting", all, header), base));
t("changes when any header field changes", () => {
  for (const k of Object.keys(header) as (keyof CvHeader)[]) {
    assert.notEqual(hashCvInputs("Posting text", all, { ...header, [k]: "changed" }), base, k);
  }
});

Promise.all(pending).then(() => console.log(`\nALL ${n} CHECKS PASSED`));
