import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PageSizes, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { cvPlainText, layoutCv, type CvBlock, type CvDocument } from "./cv";
import { stripInvisible } from "./text";

/**
 * Renders an approved CV as an A4 PDF. One column, no icons, tables or images
 * (best for applicant-tracking systems). Every string comes from
 * `layoutCv(doc)`, the same model behind the on-screen preview, and is drawn
 * with drawText so it stays extractable: the PDF contains exactly the text the
 * user approved.
 *
 * Only the embedded Source Sans 3 (SIL OFL 1.1, see ./fonts/LICENSE.md) is used:
 * the standard PDF fonts have no Turkish glyphs. A character the font lacks is
 * printed as "?" rather than failing the download.
 *
 * No database, no session, so the unit tests can call it directly.
 */

const [PAGE_W, PAGE_H] = PageSizes.A4; // 595.28 x 841.89 pt
export const PDF_MARGIN = 50;
const CONTENT_W = PAGE_W - 2 * PDF_MARGIN;

const SIZE = { name: 20, contact: 10, heading: 12, entryTitle: 10.5, body: 10 } as const;
const LEADING = 1.3;
const TEXT_COLOR = rgb(0.1, 0.1, 0.1);
const MUTED_COLOR = rgb(0.3, 0.3, 0.3);
const RULE_COLOR = rgb(0.6, 0.6, 0.6);

/**
 * OpenType features switched off when pdf-lib lays text out. A PDF only stores
 * glyph ids and places each glyph by its advance, so kerning and mark
 * positioning are never used, and the glyph-substitution passes cost seconds on
 * a large CV (about 3 ms per line). Text is NFC-normalised first, so every
 * Turkish letter is a single precomposed glyph and no substitution is needed.
 */
const LAYOUT_FEATURES = Object.fromEntries(
  ["ccmp", "locl", "rlig", "clig", "calt", "rclt", "liga", "kern", "mark", "mkmk", "curs"].map((f) => [f, false]),
);

let fontBytes: Promise<{ regular: Buffer; bold: Buffer }> | null = null;

function loadFonts() {
  if (!fontBytes) {
    const dir = path.join(process.cwd(), "src/lib/fonts");
    fontBytes = Promise.all([
      readFile(path.join(dir, "SourceSans3-Regular.ttf")),
      readFile(path.join(dir, "SourceSans3-Bold.ttf")),
    ])
      .then(([regular, bold]) => ({ regular, bold }))
      .catch((error) => {
        fontBytes = null; // do not cache a failure
        throw error;
      });
  }
  return fontBytes;
}

type Fonts = { regular: PDFFont; bold: PDFFont };

/** Embeds both faces the way every render does (one place, so the support check and the drawing agree). */
async function embedFonts(pdf: PDFDocument): Promise<Fonts> {
  const bytes = await loadFonts();
  pdf.registerFontkit(fontkit);
  return {
    regular: await pdf.embedFont(bytes.regular, { subset: true, features: LAYOUT_FEATURES }),
    bold: await pdf.embedFont(bytes.bold, { subset: true, features: LAYOUT_FEATURES }),
  };
}

/** Code points both faces can draw: a character missing from either one is unsupported. */
function supportedCodePoints(fonts: Fonts): Set<number> {
  const bold = new Set(fonts.bold.getCharacterSet());
  return new Set(fonts.regular.getCharacterSet().filter((cp) => bold.has(cp)));
}

let supportedCache: Promise<Set<number>> | null = null;

/** The supported set for the validation path, computed once from the same cached font bytes. */
function loadSupported() {
  if (!supportedCache) {
    supportedCache = PDFDocument.create()
      .then(async (pdf) => supportedCodePoints(await embedFonts(pdf)))
      .catch((error) => {
        supportedCache = null; // do not cache a failure
        throw error;
      });
  }
  return supportedCache;
}

/**
 * The rules before any glyph lookup, shared by drawing and by the warning:
 * NFC (so every Turkish letter is one glyph), invisible characters dropped (the
 * font would draw them as a space with a real advance, so "Linked\u200bIn" would
 * print as "Linked In"), control characters turned into spaces.
 */
function normalizeForPdf(text: string): string {
  return stripInvisible(text.normalize("NFC")).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ");
}

/** Whether `ch` (one code point of normalised text) is printed as "?". Whitespace never is: it only separates words. */
function isReplaced(ch: string, supported: Set<number>): boolean {
  return !/\s/.test(ch) && !supported.has(ch.codePointAt(0)!);
}

/** Characters the font cannot draw become "?". */
function printable(text: string, supported: Set<number>): string {
  let out = "";
  for (const ch of normalizeForPdf(text)) out += isReplaced(ch, supported) ? "?" : ch;
  return out;
}

/**
 * The distinct visible characters of the CV's text that the PDF would print as
 * "?", in first-seen order. Uses the same normalisation, the same font files and
 * the same support rule as renderCvPdf, so the warning matches the download.
 */
export async function unsupportedPdfChars(
  doc: Pick<CvDocument, "locale" | "header" | "items">,
): Promise<string[]> {
  const supported = await loadSupported();
  const seen = new Set<string>();
  for (const ch of normalizeForPdf(cvPlainText(layoutCv(doc)))) {
    if (isReplaced(ch, supported)) seen.add(ch);
  }
  return [...seen];
}

/**
 * Text width from per-character advances, each measured once per font. pdf-lib's
 * widthOfTextAtSize runs a full fontkit layout (about 40 microseconds per
 * character), which made large CVs take over a minute. A PDF positions glyphs by
 * their advances alone (no kerning), so the sum is also what actually gets drawn.
 */
class Measurer {
  private cache = new Map<string, number>();
  constructor(private font: PDFFont) {}

  private unit(ch: string): number {
    let w = this.cache.get(ch);
    if (w === undefined) {
      w = this.font.widthOfTextAtSize(ch, 1000) / 1000;
      this.cache.set(ch, w);
    }
    return w;
  }

  width(text: string, size: number): number {
    let sum = 0;
    for (const ch of text) sum += this.unit(ch);
    return sum * size;
  }

  /** Width of one character at `size`. */
  char(ch: string, size: number): number {
    return this.unit(ch) * size;
  }
}

/**
 * Word wrap to `maxWidth` in linear time (a running line width, every character
 * measured once); a single word wider than the line is broken by characters.
 */
function wrap(text: string, m: Measurer, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  const space = m.char(" ", size);
  let line = "";
  let lineWidth = 0;

  for (const word of text.split(/\s+/).filter(Boolean)) {
    const wordWidth = m.width(word, size);
    if (line && lineWidth + space + wordWidth <= maxWidth) {
      line += ` ${word}`;
      lineWidth += space + wordWidth;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    lineWidth = 0;
    if (wordWidth <= maxWidth) {
      line = word;
      lineWidth = wordWidth;
      continue;
    }
    let chunk = "";
    let chunkWidth = 0;
    for (const ch of word) {
      const w = m.char(ch, size);
      if (chunk && chunkWidth + w > maxWidth) {
        lines.push(chunk);
        chunk = "";
        chunkWidth = 0;
      }
      chunk += ch;
      chunkWidth += w;
    }
    line = chunk;
    lineWidth = chunkWidth;
  }
  if (line) lines.push(line);
  return lines;
}

class Writer {
  page!: PDFPage;
  y = 0;
  private supported: Set<number>;
  private measure: { regular: Measurer; bold: Measurer };

  constructor(
    private pdf: PDFDocument,
    private fonts: Fonts,
  ) {
    this.supported = supportedCodePoints(fonts);
    this.measure = { regular: new Measurer(fonts.regular), bold: new Measurer(fonts.bold) };
    this.newPage();
  }

  private newPage() {
    this.page = this.pdf.addPage([PAGE_W, PAGE_H]);
    this.y = PAGE_H - PDF_MARGIN;
  }

  clean(text: string) {
    return printable(text, this.supported);
  }

  /** Starts a new page unless `height` still fits above the bottom margin. */
  ensure(height: number) {
    if (this.y - height < PDF_MARGIN) this.newPage();
  }

  gap(height: number) {
    this.y -= height;
  }

  /** Draws wrapped lines top-down, breaking pages between lines. Returns the baseline of the first line. */
  lines(
    raw: string,
    opts: { bold?: boolean; size: number; maxWidth?: number; color?: ReturnType<typeof rgb> },
  ): { firstBaseline: number; lastWidth: number } {
    const font = opts.bold ? this.fonts.bold : this.fonts.regular;
    const text = this.clean(raw);
    const m = opts.bold ? this.measure.bold : this.measure.regular;
    const rows = wrap(text, m, opts.size, opts.maxWidth ?? CONTENT_W);
    const leading = opts.size * LEADING;
    let firstBaseline = this.y;
    let lastWidth = 0;
    rows.forEach((row, i) => {
      this.ensure(leading);
      this.y -= opts.size; // baseline of this row
      if (i === 0) firstBaseline = this.y;
      this.page.drawText(row, { x: PDF_MARGIN, y: this.y, size: opts.size, font, color: opts.color ?? TEXT_COLOR });
      this.y -= leading - opts.size;
      lastWidth = m.width(row, opts.size);
    });
    return { firstBaseline, lastWidth };
  }

  /** Text right-aligned to the margin at an explicit baseline (on the current page). */
  right(raw: string, baseline: number, size: number) {
    const text = this.clean(raw);
    const w = this.measure.regular.width(text, size);
    this.page.drawText(text, {
      x: PAGE_W - PDF_MARGIN - w,
      y: baseline,
      size,
      font: this.fonts.regular,
      color: MUTED_COLOR,
    });
  }

  width(raw: string, size: number, bold: boolean) {
    return (bold ? this.measure.bold : this.measure.regular).width(this.clean(raw), size);
  }

  rule() {
    this.page.drawLine({
      start: { x: PDF_MARGIN, y: this.y },
      end: { x: PAGE_W - PDF_MARGIN, y: this.y },
      thickness: 0.6,
      color: RULE_COLOR,
    });
  }
}

const BODY_LEADING = SIZE.body * LEADING;
const ENTRY_TITLE_LEADING = SIZE.entryTitle * LEADING;
/** Space a heading takes: gap above, its row, gap, the rule, gap below. */
const HEADING_SPACE = 10 + SIZE.heading * LEADING + 1 + 5;

/** What an entry needs on a page before it may start there: title, subtitle and its first body row. */
function entryNeed(block: Extract<CvBlock, { kind: "entry" }>): number {
  return (
    ENTRY_TITLE_LEADING +
    (block.subtitle ? BODY_LEADING : 0) +
    (block.lines.length > 0 || block.skills ? BODY_LEADING : 0)
  );
}

/** The first row of whatever follows a heading, so a heading is never left alone at the bottom of a page. */
function firstRowNeed(next: CvBlock | undefined): number {
  if (!next) return 0;
  if (next.kind === "entry") return entryNeed(next);
  if (next.kind === "list") return BODY_LEADING;
  return 0;
}

function drawBlocks(w: Writer, blocks: CvBlock[]) {
  blocks.forEach((block, index) => {
    switch (block.kind) {
      case "name":
        w.lines(block.text, { bold: true, size: SIZE.name });
        w.gap(2);
        break;

      case "contact":
        w.lines(block.parts.join(" | "), { size: SIZE.contact, color: MUTED_COLOR });
        w.gap(4);
        break;

      case "heading":
        w.ensure(HEADING_SPACE + firstRowNeed(blocks[index + 1]));
        w.gap(10);
        w.lines(block.text, { bold: true, size: SIZE.heading });
        w.gap(1);
        w.rule();
        w.gap(5);
        break;

      case "list":
        w.lines(block.text, { size: SIZE.body });
        w.gap(4);
        break;

      case "entry": {
        w.ensure(entryNeed(block));
        const datesWidth = block.dates ? w.width(block.dates, SIZE.body, false) : 0;
        const titleFitsBesideDates =
          !!block.dates && w.width(block.title, SIZE.entryTitle, true) + 12 + datesWidth <= CONTENT_W;

        const startPage = w.page;
        const title = w.lines(block.title, { bold: true, size: SIZE.entryTitle });
        if (block.subtitle) w.lines(block.subtitle, { size: SIZE.body });
        if (block.dates) {
          if (titleFitsBesideDates && w.page === startPage) w.right(block.dates, title.firstBaseline, SIZE.body);
          else w.lines(block.dates, { size: SIZE.body, color: MUTED_COLOR });
        }
        for (const line of block.lines) w.lines(line, { size: SIZE.body });
        if (block.skills) w.lines(block.skills, { size: SIZE.body });
        w.gap(6);
        break;
      }
    }
  });
}

export async function renderCvPdf(
  doc: Pick<CvDocument, "locale" | "header" | "items">,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonts = await embedFonts(pdf);

  const blocks = layoutCv(doc);
  drawBlocks(new Writer(pdf, fonts), blocks);

  const name = doc.header.name.trim();
  pdf.setTitle(name ? `${name} CV` : "CV");
  pdf.setAuthor(name);
  pdf.setProducer("Patheo");
  pdf.setCreator("Patheo");
  pdf.setLanguage(doc.locale);
  pdf.setCreationDate(new Date());
  pdf.setModificationDate(new Date());

  return pdf.save();
}
