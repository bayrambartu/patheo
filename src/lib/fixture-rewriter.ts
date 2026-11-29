import type { CvRewriter, RewriteRequest, RewriteResult } from "./cv";

/**
 * A deterministic stand-in for the language model that rewords CV entries. It
 * exists so the whole CV flow can be built and tested without an API key. It is
 * NOT a real rewriter, and it only runs when ANALYZER_FIXTURE=1 is set (local
 * development and tests only; on a real deployment it would hand users fake
 * "rewrites").
 *
 * Normal behaviour: puts one sentence per line. It adds no words, so the result
 * always passes the grounding check, and it visibly differs from the original
 * whenever an entry has two or more sentences.
 *
 * Test hook: when the posting text contains the literal token `[fixture:invent]`,
 * it also appends " Cut cloud costs by 37% with Kubernetes." to every entry,
 * which the grounding check must catch (unless the entry really contains 37 and
 * Kubernetes).
 */

export const FIXTURE_INVENT_TOKEN = "[fixture:invent]";
const INVENTED = " Cut cloud costs by 37% with Kubernetes.";

function onePerLine(text: string): string {
  return text
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((s) => s.trim())
    .filter(Boolean)
    .join("\n");
}

export const fixtureRewriter: CvRewriter = {
  model: "fixture",

  async rewrite(request: RewriteRequest): Promise<RewriteResult> {
    const invent = request.postingText.includes(FIXTURE_INVENT_TOKEN);
    return request.items.map((item) => ({
      profileItemId: item.profileItemId,
      text: onePerLine(item.text) + (invent ? INVENTED : ""),
    }));
  },
};
