/**
 * Small pure text helpers shared by the PDF renderer and the grounding check, so
 * both see the same text: what the PDF prints is what the check examines.
 */

/**
 * Invisible characters: zero-width space, joiners, word joiner, BOM, combining
 * grapheme joiner, soft hyphen, variation selectors (emoji/text style), direction
 * marks and embeddings/isolates, and the tag characters used in flag emoji.
 * Global: use it with `replace`, not `test`.
 */
export const INVISIBLE =
  /[​‌‍⁠﻿͏­︀-️‎‏‪-‮⁦-⁩\u{e0000}-\u{e007f}]/gu;

export const stripInvisible = (text: string): string => text.replace(INVISIBLE, "");
