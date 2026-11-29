import assert from "node:assert/strict";
import { cvPlainText, layoutCv, type CvHeader, type CvItem } from "../../src/lib/cv";
import { PDF_MARGIN, renderCvPdf, unsupportedPdfChars } from "../../src/lib/cv-pdf";

const TURKISH = "ğ Ğ ş Ş ı İ ö Ö ü Ü ç Ç";
const PAGE_W = 595.28, PAGE_H = 841.89;

let n = 0;
// Sequential on purpose: rendering is CPU-bound, and the timing test must not share the CPU with another render.
let chain: Promise<void> = Promise.resolve();
const t = (name: string, fn: () => Promise<void>) => {
  chain = chain.then(async () => { const t0 = Date.now(); await fn(); n++; console.log(`  PASS  (${Date.now() - t0} ms)`, name); });
};

const item = (o: Partial<CvItem> & { type: CvItem["type"]; title: string; profileItemId: string }): CvItem => ({
  order: 0, included: true, organization: null, startDate: null, endDate: null, isCurrent: false,
  level: null, skills: [], text: "", sourceText: "", origin: "profile", flagged: [], ...o,
});
const header = (name: string): CvHeader => ({ name, email: "ada@example.com", phone: "+90 555 000 00 00", location: "İstanbul",
  linkedinUrl: "https://www.linkedin.com/in/ada/", websiteUrl: null, githubUrl: "https://github.com/ada" });

const trItems: CvItem[] = [
  item({ profileItemId: "1", type: "experience", title: `Yazılım Mühendisi ${TURKISH}`, organization: "Çağdaş Öğrenme Ürünleri A.Ş.",
    startDate: "2024-05-01", isCurrent: true, skills: ["TypeScript", "PostgreSQL"],
    text: `Fatura API'sini geliştirdim ve hataları %40 azalttım. ${TURKISH}\nİstanbul'daki ekiple çalıştım: şirketin ürünlerini “güvenilir” hale getirdik – çok hızlı.` }),
  item({ profileItemId: "2", type: "education", title: "Bilgisayar Mühendisliği Lisans", organization: "Orta Doğu Teknik Üniversitesi", startDate: "2016-09-01", endDate: "2020-06-01", text: "Bitirme projesi: dağıtık sistemler." }),
  item({ profileItemId: "3", type: "skill", title: "TypeScript", level: "advanced" }),
  item({ profileItemId: "4", type: "language", title: "İngilizce", level: "C1", order: 0 }),
  item({ profileItemId: "5", type: "language", title: "Türkçe", level: "native", order: 1 }),
  item({ profileItemId: "6", type: "experience", title: "Gizli Staj SECRETTITLE", order: 1, included: false, text: "SECRETBODY" }),
];

// pdfjs (legacy build, Node): the text a reader or an ATS would extract, plus where each piece sits.
async function extract(bytes: Uint8Array, maxPages = Infinity) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  const pdf = await task.promise;
  const pages: { width: number; height: number; items: { str: string; x: number; y: number; width: number }[] }[] = [];
  for (let p = 1; p <= Math.min(pdf.numPages, maxPages); p++) {
    const page = await pdf.getPage(p);
    const [, , width, height] = page.view;
    const content = await page.getTextContent();
    const items = content.items
      .filter((i): i is typeof i & { str: string; transform: number[]; width: number } => "str" in i)
      .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width }));
    pages.push({ width, height, items });
  }
  await task.destroy();
  return pages;
}
const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
const textOf = (pages: Awaited<ReturnType<typeof extract>>) => collapse(pages.flatMap((p) => p.items.map((i) => i.str)).join(" "));

const trDoc = { locale: "tr" as const, header: header(`Ayşe Çağlar Öztürk ${TURKISH}`), items: trItems };
const enDoc = {
  locale: "en" as const, header: header("Ada Lovelace"),
  items: [
    item({ profileItemId: "1", type: "experience", title: `Engineer ${TURKISH}`, organization: "Acme", startDate: "2024-05-01", isCurrent: true, skills: ["Go", "SQL"],
      text: `Built the billing API in İstanbul. Worked with Çağdaş Ürünler: ${TURKISH}\nShipped it – “on time”.` }),
    item({ profileItemId: "2", type: "skill", title: "Go", level: "beginner" }),
    item({ profileItemId: "3", type: "language", title: "Turkish", level: "native" }),
  ],
};

console.log("== pdf");
t("starts with %PDF- and has one A4 page for a short CV", async () => {
  const bytes = await renderCvPdf(enDoc);
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString("latin1"), "%PDF-");
  const pages = await extract(bytes);
  assert.equal(pages.length, 1);
  assert.ok(Math.abs(pages[0].width - PAGE_W) < 0.5 && Math.abs(pages[0].height - PAGE_H) < 0.5, `${pages[0].width} x ${pages[0].height}`);
});

t("a long CV overflows onto more pages, all A4, nothing below the bottom margin", async () => {
  const many: CvItem[] = Array.from({ length: 24 }, (_, i) => item({
    profileItemId: `e${i}`, type: "experience", order: i, title: `Role number ${i}`, organization: "Acme", startDate: "2020-01-01", endDate: "2021-01-01",
    text: Array.from({ length: 5 }, (_, j) => `Line ${j} of role ${i} with a few more words to take some room on the page.`).join("\n"),
  }));
  const doc = { locale: "en" as const, header: header("Ada Lovelace"), items: many };
  const pages = await extract(await renderCvPdf(doc));
  assert.ok(pages.length > 1, `pages: ${pages.length}`);
  for (const p of pages) {
    assert.ok(Math.abs(p.width - PAGE_W) < 0.5 && Math.abs(p.height - PAGE_H) < 0.5);
    for (const i of p.items) if (i.str.trim()) assert.ok(i.y >= PDF_MARGIN - 1, `text below the bottom margin: ${i.str} at y=${i.y}`);
  }
  assert.equal(textOf(pages), collapse(cvPlainText(layoutCv(doc))), "page breaks lose or reorder nothing");
});

t("extracted text equals cvPlainText (en and tr, every Turkish letter)", async () => {
  for (const doc of [enDoc, trDoc]) {
    const pages = await extract(await renderCvPdf(doc));
    const got = textOf(pages);
    assert.equal(got, collapse(cvPlainText(layoutCv(doc))), doc.locale);
    for (const ch of TURKISH.replace(/ /g, "")) assert.ok(got.includes(ch), `${ch} missing in ${doc.locale}`);
  }
});

t("a 300-character token and a very long body stay inside the margins", async () => {
  const token = "x".repeat(300);
  const long = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
  const doc = { locale: "en" as const, header: header("Ada Lovelace"), items: [
    item({ profileItemId: "1", type: "experience", title: `Title ${token}`, organization: `Org ${token}`, startDate: "2024-05-01", isCurrent: true, text: `${token}\n${long}` }),
  ] };
  const pages = await extract(await renderCvPdf(doc));
  for (const p of pages) for (const i of p.items) {
    assert.ok(i.x >= PDF_MARGIN - 1, `left: ${i.str.slice(0, 20)} x=${i.x}`);
    assert.ok(i.x + i.width <= PAGE_W - PDF_MARGIN + 1, `right: ${i.str.slice(0, 20)} ends at ${i.x + i.width}`);
  }
  assert.ok(textOf(pages).replace(/ /g, "").includes(token), "the broken token is still all there");
});

t("excluded entries never appear in the PDF", async () => {
  const got = textOf(await extract(await renderCvPdf(trDoc)));
  assert.ok(!got.includes("SECRET"));
  assert.ok(got.includes("Yazılım Mühendisi"));
});

t("invisible characters are dropped, not printed as a space", async () => {
  const invisible = "\u200b\u200c\u200d\u2060\ufeff\u034f\u00ad";
  const doc = { locale: "en" as const, header: header("Ada"), items: [
    item({ profileItemId: "1", type: "project", title: `Linked${invisible}In tool`, text: `Fast${"\u200b"}er and co${"\u00ad"}operate` }),
  ] };
  const got = textOf(await extract(await renderCvPdf(doc)));
  assert.ok(got.includes("LinkedIn tool"), got);
  assert.ok(got.includes("Faster and cooperate"), got);
});

t("metadata: title, author, producer", async () => {
  const bytes = await renderCvPdf(enDoc);
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  assert.equal(doc.getTitle(), "Ada Lovelace CV");
  assert.equal(doc.getAuthor(), "Ada Lovelace");
  assert.equal(doc.getProducer(), "Patheo");
});

t("a character the font lacks does not fail the download", async () => {
  const doc = { locale: "en" as const, header: header("Ada"), items: [item({ profileItemId: "1", type: "project", title: "Emoji 😀 test", text: "ok\tfine" })] };
  const got = textOf(await extract(await renderCvPdf(doc)));
  assert.ok(got.includes("Emoji ? test"), got);
});

t("a heading is never left alone at the bottom of a page (its first entry is on the same page)", async () => {
  for (let k = 44; k <= 58; k++) {
    const doc = { locale: "en" as const, header: header("Ada Lovelace"), items: [
      item({ profileItemId: "a", type: "experience", title: "Filler", text: Array.from({ length: k }, (_, i) => `filler line ${i}`).join("\n") }),
      item({ profileItemId: "b", type: "education", title: "EDUTITLE", organization: "METU", startDate: "2016-09-01", endDate: "2020-06-01", text: "thesis" }),
    ] };
    const pages = await extract(await renderCvPdf(doc), 2);
    const withHeading = pages.find((p) => p.items.some((i) => i.str === "Education"));
    assert.ok(withHeading, `k=${k}: no heading`);
    assert.ok(withHeading.items.some((i) => i.str === "EDUTITLE"), `k=${k}: heading without its entry on page ${pages.indexOf(withHeading) + 1}`);
  }
});

t("a maximal CV (200 entries x 2000 chars, Turkish text, long tokens) renders within the time budget", async () => {
  const para = "Şirketin ürünlerini güvenilir hale getirdik, ğüşıöç İstanbul'daki ekiple çalıştık. ";
  const items = Array.from({ length: 200 }, (_, i) => item({
    profileItemId: `m${i}`, type: "experience", order: i, title: `Rol ${i} Çağdaş`, organization: "Öğrenme A.Ş.", startDate: "2020-01-01", endDate: "2021-01-01", skills: ["TypeScript", "PostgreSQL"],
    text: i % 10 === 0 ? "x".repeat(1990) : para.repeat(40).slice(0, 1990),
  }));
  const doc = { locale: "tr" as const, header: header("Ayşe Öztürk"), items };
  // CPU time (user + system), not wall-clock, so load from other processes cannot fail the budget.
  const started = Date.now();
  const cpu0 = process.cpuUsage();
  const bytes = await renderCvPdf(doc);
  const cpu = process.cpuUsage(cpu0);
  const cpuMs = Math.round((cpu.user + cpu.system) / 1000);
  const wallMs = Date.now() - started;
  console.log(`         maximal CV rendered in ${cpuMs} ms CPU, ${wallMs} ms wall (${bytes.length} bytes)`);
  assert.ok(cpuMs < 8000, `took ${cpuMs} ms of CPU`);
  const pages = await extract(bytes, 3);
  for (const p of pages) for (const i of p.items) assert.ok(i.x + i.width <= PAGE_W - PDF_MARGIN + 1, `overflow on a maximal CV: ${i.str.slice(0, 20)}`);
});

console.log("== unsupported characters");
const docWith = (title: string, text: string, name = "Ada") => ({ locale: "en" as const, header: header(name), items: [
  item({ profileItemId: "1", type: "project", title, organization: "Acme", skills: ["Go"], text }),
] });

t("unsupportedPdfChars: Latin, every Turkish letter and common punctuation are all supported", async () => {
  const doc = docWith(`Engineer ${TURKISH} – • ’ “ ” €`, `Worked in İstanbul, Çağdaş Ürünler: ${TURKISH}\n• Shipped it – “on time” for €5k ’s\tfine`, "Ayşe Çağlar Öztürk");
  assert.deepEqual(await unsupportedPdfChars(doc), []);
  assert.deepEqual(await unsupportedPdfChars(trDoc), []);
});

t("unsupportedPdfChars: lists each missing character once, in first-seen order", async () => {
  const doc = docWith("Lead", "★ Award 😀 ★ and 😀 again");
  assert.deepEqual(await unsupportedPdfChars(doc), ["★", "😀"]);
  // Title and header count too, and order follows the printed text (header first).
  assert.deepEqual(await unsupportedPdfChars(docWith("日本 ★", "ok", "Zoë ☆")), ["☆", "日", "本", "★"]);
});

t("unsupportedPdfChars: spaces, control and invisible characters are never listed", async () => {
  const invisible = "\u200b\u200c\u200d\u2060\ufeff\u034f\u00ad";
  const doc = docWith(`Linked${invisible}In`, `a\u00a0b\u2003c\u3000d\te\u0007f\u2028g Fast\u200ber co\u00adoperate`);
  assert.deepEqual(await unsupportedPdfChars(doc), []);
  // ...but a real missing character next to them is still found.
  assert.deepEqual(await unsupportedPdfChars(docWith(`★${invisible}`, "x\u200b😀")), ["★", "😀"]);
});

t("unsupportedPdfChars: variation selectors, direction marks and tag characters are invisible, not listed or printed as ?", async () => {
  const doc = docWith("✔\ufe0f Shipped \u2764\ufe0e", "a\u200eb\u200fc \u202ad\u202e \u2066e\u2069 flag\u{e0067}\u{e007f}");
  assert.deepEqual(await unsupportedPdfChars(doc), []);
  const got = textOf(await extract(await renderCvPdf(doc)));
  assert.ok(!got.includes("?"), got);
  assert.ok(got.includes("✔ Shipped"), got);
  assert.ok(got.includes("abc d e flag"), got);
});

t("unsupportedPdfChars: an excluded entry is not scanned (it is not in the PDF)", async () => {
  const doc = { ...enDoc, items: [...enDoc.items, item({ profileItemId: "9", type: "project", title: "Hidden ★", included: false, text: "😀" })] };
  assert.deepEqual(await unsupportedPdfChars(doc), []);
});

t("unsupportedPdfChars matches the render: every listed character prints as ?, a supported one does not", async () => {
  const doc = docWith("Mixed ★ İş ğ", "😀 Çağdaş – “ok” ☆ ü", "Ayşe ☆");
  const missing = await unsupportedPdfChars(doc);
  assert.deepEqual(missing, ["☆", "★", "😀"]);
  const got = textOf(await extract(await renderCvPdf(doc)));
  for (const ch of missing) assert.ok(!got.includes(ch), `${ch} must not appear in the PDF`);
  assert.ok(got.includes("Mixed ? İş ğ"), got);
  assert.ok(got.includes("? Çağdaş – “ok” ? ü"), got);
  assert.ok(got.includes("Ayşe ?"), got);
  // Same text with only supported characters keeps every character and gains no "?".
  const ok = textOf(await extract(await renderCvPdf(docWith("Mixed İş ğ", "Çağdaş – “ok” ü", "Ayşe"))));
  assert.ok(!ok.includes("?"), ok);
});

chain.then(() => console.log(`\nALL ${n} CHECKS PASSED`));
