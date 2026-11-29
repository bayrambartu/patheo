import assert from "node:assert/strict";
import {
  computeFitScore, fitBand, summarize, normalizeExtracted, normalizeMatches, findUngroundedClaims, extractClaims, foldCase, KNOWN_TECHNOLOGIES,
  type JobRequirement, type RawMatch,
} from "../../src/lib/analysis";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };
const R = (importance: "must" | "nice", match: "met" | "partial" | "missing"): JobRequirement => ({ text: "x", importance, match, profileItemIds: match === "missing" ? [] : ["a"] });

console.log("== score");
t("empty -> null (never a made-up 0%)", () => assert.equal(computeFitScore([]), null));
t("all met -> 100", () => assert.equal(computeFitScore([R("must", "met"), R("nice", "met")]), 100));
t("all missing -> 0", () => assert.equal(computeFitScore([R("must", "missing"), R("nice", "missing")]), 0));
t("must-haves weigh 3x: met must + missing nice = 75", () => assert.equal(computeFitScore([R("must", "met"), R("nice", "missing")]), 75));
t("missing must + met nice = 25", () => assert.equal(computeFitScore([R("must", "missing"), R("nice", "met")]), 25));
t("partial earns half: one partial must = 50", () => assert.equal(computeFitScore([R("must", "partial")]), 50));
t("rounding: 2 met of 3 equal-weight = 67", () => assert.equal(computeFitScore([R("nice", "met"), R("nice", "met"), R("nice", "missing")]), 67));
t("only nice-to-haves still scores", () => assert.equal(computeFitScore([R("nice", "met")]), 100));
t("bands", () => { assert.equal(fitBand(75), "strong"); assert.equal(fitBand(74), "moderate"); assert.equal(fitBand(50), "moderate"); assert.equal(fitBand(49), "low"); });
t("summary counts", () => {
  const s = summarize([R("must", "met"), R("must", "missing"), R("nice", "missing"), R("nice", "partial")]);
  assert.deepEqual(s, { total: 4, met: 1, partial: 1, missing: 2, mustMissing: 1 });
});

console.log("== cleaning extracted requirements");
t("trims, dedupes case-insensitively, drops empties, defaults to must", () => {
  const out = normalizeExtracted([
    { text: "  3+ years of TypeScript ", importance: "must" }, { text: "3+ YEARS of typescript", importance: "nice" },
    { text: "   ", importance: "must" }, { text: "Docker", importance: "weird" as never },
  ]);
  assert.deepEqual(out, [{ text: "3+ years of TypeScript", importance: "must" }, { text: "Docker", importance: "must" }]);
});
t("caps at 40 requirements and 300 chars each", () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ text: "req " + i + " " + "x".repeat(400), importance: "must" as const }));
  const out = normalizeExtracted(many);
  assert.equal(out.length, 40); assert.ok(out.every((r) => r.text.length <= 300));
});

console.log("== matches are only as good as their evidence");
const reqs = [
  { text: "TypeScript", importance: "must" as const }, { text: "Docker", importance: "must" as const },
  { text: "Kubernetes", importance: "nice" as const }, { text: "Go", importance: "nice" as const },
];
const valid = new Set(["i1", "i2", "i3"]);
t("a real id backs a match", () => {
  const out = normalizeMatches(reqs, [{ index: 0, match: "met", profileItemIds: ["i1"] }], valid);
  assert.equal(out[0].match, "met"); assert.deepEqual(out[0].profileItemIds, ["i1"]);
});
t("a made-up id is dropped, and 'met' with nothing left becomes missing", () => {
  const out = normalizeMatches(reqs, [{ index: 1, match: "met", profileItemIds: ["ghost"] }], valid);
  assert.equal(out[1].match, "missing"); assert.deepEqual(out[1].profileItemIds, []);
});
t("'met' with no ids at all becomes missing", () => {
  assert.equal(normalizeMatches(reqs, [{ index: 0, match: "met", profileItemIds: [] }], valid)[0].match, "missing");
});
t("a mix of real and fake ids keeps only the real ones", () => {
  const out = normalizeMatches(reqs, [{ index: 0, match: "partial", profileItemIds: ["ghost", "i2", "i2"] }], valid);
  assert.equal(out[0].match, "partial"); assert.deepEqual(out[0].profileItemIds, ["i2"]);
});
t("requirements the matcher skipped stay missing (no benefit of the doubt)", () => {
  const out = normalizeMatches(reqs, [{ index: 0, match: "met", profileItemIds: ["i1"] }], valid);
  assert.deepEqual(out.map((r) => r.match), ["met", "missing", "missing", "missing"]);
});
t("unknown match values and out-of-range indexes are harmless", () => {
  const raw = [{ index: 2, match: "perfect" as never, profileItemIds: ["i1"] }, { index: 99, match: "met", profileItemIds: ["i1"] }] as RawMatch[];
  const out = normalizeMatches(reqs, raw, valid);
  assert.equal(out[2].match, "missing"); assert.equal(out.length, 4);
});
t("at most 5 entries are kept per requirement", () => {
  const ids = new Set(["a", "b", "c", "d", "e", "f", "g"]);
  const out = normalizeMatches([reqs[0]], [{ index: 0, match: "met", profileItemIds: [...ids] }], ids);
  assert.equal(out[0].profileItemIds.length, 5);
});

console.log("== grounding: rewording is fine, new facts are not");
const src = ["Backend Engineer", "Acme", "Built the billing API and cut invoice errors by 40%. Served 1000 customers since 2024-05-01.", "TypeScript, PostgreSQL, Docker, Node.js, C++"];
const check = (text: string, extra: string[] = []) => findUngroundedClaims(text, src, extra);
t("a faithful rewording passes", () => assert.deepEqual(check("Developed the billing API in TypeScript with PostgreSQL, reducing invoice errors by 40%."), []));
t("a new technology is caught", () => assert.deepEqual(check("Built the billing API on Kubernetes."), ["Kubernetes"]));
t("a new number is caught", () => assert.deepEqual(check("Cut invoice errors by 60%."), ["60"]));
t("number formatting does not matter (1,000 = 1000, 40 % = 40%)", () => assert.deepEqual(check("Served 1,000 customers and cut errors by 40 %."), []));
t("a made-up company is caught, a real one passes", () => { assert.deepEqual(check("Worked at Globex on the billing API."), ["Globex"]); assert.deepEqual(check("Worked at Acme on the billing API."), []); });
t("names that match across case and punctuation pass (node.js, c++)", () => assert.deepEqual(check("Wrote services in node.js and c++."), []));
t("the first word of a sentence is not treated as a name", () => assert.deepEqual(check("Developed the billing API. Delivered it on time."), []));
t("a plural of a known acronym passes (API -> APIs)", () => assert.deepEqual(findUngroundedClaims("Built REST APIs.", ["Built an API", "REST"]), []));
t("an acronym that is not in the source is caught as a whole word (AWS is not 'laws')", () => assert.deepEqual(findUngroundedClaims("Deployed on AWS.", ["Studied laws and rules"]), ["AWS"]));
t("years from the dates are allowed, invented durations are not", () => {
  assert.deepEqual(check("Active since 2024."), []);
  assert.deepEqual(check("Has 5 years of experience."), ["5"]);
  assert.deepEqual(check("Has 5 years of experience.", ["5 years"]), []);
});
t("month names are not names", () => assert.deepEqual(check("Joined in May and left in December."), []));
t("extractClaims sees the details", () => {
  const c = extractClaims("Cut costs by 30% using Terraform and Node.js at Initech.");
  assert.deepEqual(c.numbers, ["30"]); assert.deepEqual(c.names.sort(), ["Initech", "Node.js", "Terraform"].sort());
});
t("dotted names are checked (an invented Vue.js is caught, node.js matches)", () => {
  assert.deepEqual(findUngroundedClaims("Built the UI with Vue.js.", ["Built the UI", "React"]), ["Vue.js"]);
  assert.deepEqual(findUngroundedClaims("Node.js services.", ["services in node.js"]), []);
});
console.log("== grounding in Turkish (and lowercase technologies)");
const same = (got: string[], want: string[]) => assert.deepEqual([...got].sort(), [...want].sort());
t("a Turkish rewrite that invents names and places is caught, whole tokens, nothing else", () => {
  same(findUngroundedClaims("Projeyi Türk Telekom için Ankara'da geliştirdim ve Şişecam ile çalıştım.", ["Built the billing API."]),
    ["Türk", "Telekom", "Ankara", "Şişecam"]);
});
t("Turkish suffixes after an apostrophe assert the stem, and a stem in the source is backed", () => {
  assert.deepEqual(findUngroundedClaims("Projeyi Ankara'da geliştirdim.", ["Worked in Ankara."]), []);
  assert.deepEqual(findUngroundedClaims("Servisleri AWS'de çalıştırdım.", ["Deployed on AWS."]), []);
  assert.deepEqual(findUngroundedClaims("Google’ın araçlarını kullandım.", ["Used Google tools."]), []);
  assert.deepEqual(findUngroundedClaims("Projeyi İzmir'de geliştirdim.", ["Worked in Ankara."]), ["İzmir"]);
  assert.deepEqual(extractClaims("Servisleri AWS'de çalıştırdım.").names, ["AWS"]);
});
t("a company with a case suffix is a name even at the start of a sentence", () => {
  assert.deepEqual(findUngroundedClaims("Trendyol'da ödeme servisini geliştirdim.", ["Built the billing API."]), ["Trendyol"]);
  assert.deepEqual(findUngroundedClaims("Google'da çalıştım.", ["Worked at Google."]), []);
  assert.deepEqual(findUngroundedClaims("Google'da çalıştım.", ["Built the billing API."]), ["Google"]);
  assert.deepEqual(findUngroundedClaims("Twitter'ın API'sini kullandım.", ["Used the API."]), ["Twitter"]);
  assert.deepEqual(findUngroundedClaims("Ankara’da çalıştım.", ["Built the billing API."]), ["Ankara"], "typographic apostrophe too");
});
t("English contractions and possessives are not names", () => {
  assert.deepEqual(findUngroundedClaims("It's done. Let's ship. Don't wait. We're ready. They've left. I'm sure. He'd know. They'll come.", ["Built the billing API."]), []);
  assert.deepEqual(findUngroundedClaims("Developer's tools matter. Reviewer's notes help.", ["x"]), []);
});
t("decomposed (NFD) text is normalised before tokenising", () => {
  const nfd = (s: string) => s.normalize("NFD");
  assert.notEqual(nfd("İzmir"), "İzmir");
  assert.deepEqual(findUngroundedClaims(`Projeyi ${nfd("İzmir")} için geliştirdim.`, ["Built the billing API."]), ["İzmir"]);
  assert.deepEqual(findUngroundedClaims(`Projeyi ${nfd("İzmir")} için geliştirdim.`, ["Worked in İzmir."]), []);
  assert.deepEqual(findUngroundedClaims(`Şişecam ile ${nfd("Çağdaş")} çalıştım.`, ["x"]).sort(), ["Çağdaş"]);
});
t("invisible characters do not hide a name (the PDF prints it whole)", () => {
  const plain = ["Built the billing API."];
  assert.deepEqual(findUngroundedClaims("Trend\u200byol'da çalıştım.", plain), ["Trendyol"]);
  assert.deepEqual(findUngroundedClaims("Şişe\u00adcam'da çalıştım.", plain), ["Şişecam"]);
  assert.deepEqual(findUngroundedClaims("Trend\u200byol'da çalıştım.", ["Worked at Trendyol."]), []);
  assert.deepEqual(findUngroundedClaims("Trendyol'da çalıştım.", ["Worked at Trend\u200byol."]), []);
});
t("case folding works for Turkish on both sides (İ I ı)", () => {
  assert.deepEqual(findUngroundedClaims("Ekibim İstanbul'daydı. Ofis ISTANBUL ve istanbul.", ["Lived in İstanbul."]), []);
  assert.deepEqual(findUngroundedClaims("Worked at IBM and later at ibm.", ["Worked at IBM."]), []);
  assert.deepEqual(findUngroundedClaims("Takım IŞIK ile çalıştı.", ["Işık Yazılım"]), []);
  assert.equal(foldCase("İstanbul"), "istanbul"); assert.equal(foldCase("IBM"), "ibm"); assert.equal(foldCase("Işık"), "işik");
  assert.deepEqual(findUngroundedClaims("Joined Işık Yazılım.", ["Joined Acme."]), ["Işık", "Yazılım"]);
});
t("whole words are Unicode-aware: 'Ali' is not backed by 'Alişan', 'ş' is not a boundary", () => {
  assert.deepEqual(findUngroundedClaims("Worked with Ali on it.", ["Worked with Alişan on it."]), ["Ali"]);
  assert.deepEqual(findUngroundedClaims("Used AWS here.", ["Studied laws and rules"]), ["AWS"]);
});
t("lowercase technologies are claims too, in English and in Turkish", () => {
  assert.deepEqual(findUngroundedClaims("deployed on kubernetes", ["Built the billing API."]), ["kubernetes"]);
  assert.deepEqual(findUngroundedClaims("deployed on kubernetes", ["Ran services on Kubernetes."]), []);
  assert.deepEqual(findUngroundedClaims("servisleri aws ve docker ile yayınladım", ["Built the billing API."]), ["aws", "docker"]);
  assert.deepEqual(findUngroundedClaims("Kubernetes ile çalıştım.", ["Built the billing API."]), ["Kubernetes"], "even as the first word of a sentence");
  assert.ok(KNOWN_TECHNOLOGIES.length >= 30 && KNOWN_TECHNOLOGIES.length <= 60);
  assert.ok(KNOWN_TECHNOLOGIES.every((x) => x === x.toLowerCase()));
});
t("Turkish month and day names are not names", () => {
  assert.deepEqual(findUngroundedClaims("Projeyi Ocak ayında, Mayıs sonunda ve Cuma günü teslim ettik.", ["Delivered the project."]), []);
  assert.deepEqual(findUngroundedClaims("Eylül ve Pazartesi, Şubat ve Ağustos.", ["x"]), []);
});
t("numbers: Turkish %37 is the claim 37; 1.000 equals 1000; 3,5 equals 3.5 and never 35", () => {
  assert.deepEqual(extractClaims("Maliyeti %37 azalttım.").numbers, ["37"]);
  assert.deepEqual(findUngroundedClaims("Hataları %40 azalttım.", ["cut errors by 40%"]), []);
  assert.deepEqual(findUngroundedClaims("1.000 müşteriye hizmet verdim.", ["Served 1000 customers."]), []);
  assert.deepEqual(findUngroundedClaims("Served 1.000 customers.", ["Served 1,000 customers."]), []);
  assert.deepEqual(findUngroundedClaims("Not 3,5 yıl.", ["3.5 years"]), []);
  assert.deepEqual(findUngroundedClaims("35 kişi.", ["3.5 years"]), ["35"]);
  assert.deepEqual(findUngroundedClaims("3.5 years", ["35 people"]), ["3.5"]);
  assert.deepEqual(findUngroundedClaims("1.000 müşteri", ["Served 10 customers"]), ["1000"]);
  assert.deepEqual(extractClaims("Python 3.11.2 kullandım.").numbers, ["3.11.2"]);
});
t("ordinary rewording is NOT flagged: English, and Turkish that only reuses the source's names", () => {
  const en = ["Backend Engineer", "Acme", "Built the billing API and cut invoice errors by 40%.", "TypeScript, PostgreSQL"];
  assert.deepEqual(findUngroundedClaims("Developed the billing API with TypeScript, cutting invoice errors by 40%.", en), []);
  assert.deepEqual(findUngroundedClaims("Led the billing API work at Acme using PostgreSQL.", en), []);
  const tr = ["Yazılım Mühendisi", "Türk Telekom", "Fatura sistemini Ankara ekibiyle geliştirdim.", "TypeScript, PostgreSQL"];
  assert.deepEqual(findUngroundedClaims("Geliştirdim: Türk Telekom için Ankara'da fatura sistemini, TypeScript ve PostgreSQL ile.", tr), []);
  assert.deepEqual(findUngroundedClaims("Ankara ekibiyle Türk Telekom'un fatura sistemini geliştirdim.", tr), []);
  assert.deepEqual(findUngroundedClaims("Yazılım Mühendisi olarak Türk Telekom'da çalıştım.", tr), []);
});

console.log(`\nALL ${n} CHECKS PASSED`);
