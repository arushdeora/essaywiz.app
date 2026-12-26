// Checks a rewrite against the original. Ideas taken from the open humanizer model jialinyyzz/humanizer
// (its batch script and training reward), ported to our Claude humanizer at no extra service cost:
//   1. Facts: every number, quotation, (citation) and link must survive; no numbers may be invented.
//   2. Claim strength: real qualifiers (may, might, could, likely, some...) must not disappear.
//   3. Copying: a rewrite that reuses too many 5-word runs of the original only swapped synonyms.
//      That model resamples above 35% reuse; its median was about 17%.
// No AI call happens here: it is plain text comparison.

const NUM = /\d+(?:[.,:/]\d+)*%?/g;
const QUOTE = /"[^"\n]{2,}"|“[^”\n]{2,}”/g;
const CITE = /\([^()\n]*\d[^()\n]*\)/g;                 // (Smith 2020), (25), (pp. 12-15)
const LINK = /\b(?:https?:\/\/|www\.)\S+/g;
const HEDGE = /\b(?:may|might|could|likely|unlikely|possibly|perhaps|some|often|sometimes|suggests?|appears?|seems?)\b/gi;
const norm = s => String(s || "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ");
// Quotes and citations are compared with straight quotes; text inside them must still match exactly.
const count = (re, s) => { const m = {}; for (const x of s.match(re) || []) m[x] = (m[x] || 0) + 1; return m; };

export function factIssues(original, rewrite) {
  const o = norm(original), t = norm(rewrite);
  const missing = [];
  for (const re of [QUOTE, CITE, LINK]) {
    for (const [x, n] of Object.entries(count(re, o))) if (t.split(x).length - 1 < n) missing.push(x);
  }
  // Numbers are compared as whole tokens so "25" is not found inside "2025".
  const on = count(NUM, o), tn = count(NUM, t);
  for (const [x, n] of Object.entries(on)) if ((tn[x] || 0) < n) missing.push(x);
  const added = Object.keys(tn).filter(x => !on[x]);
  const hedgesIn = (o.match(HEDGE) || []).length, hedgesOut = (t.match(HEDGE) || []).length;
  const hedgesLost = hedgesIn >= 2 && hedgesOut < hedgesIn * 0.6;
  return { missing: [...new Set(missing)], added, hedgesLost };
}

// Share of the rewrite's 5-word runs that also appear in the original (0 = all new, 1 = copied).
export function reuse(original, rewrite) {
  const words = s => norm(s).toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
  const grams = w => { const g = []; for (let i = 0; i + 5 <= w.length; i++) g.push(w.slice(i, i + 5).join(" ")); return g; };
  const og = new Set(grams(words(original))), tg = grams(words(rewrite));
  if (!tg.length) return 0;
  return tg.filter(g => og.has(g)).length / tg.length;
}

export const REUSE_LIMIT = 0.35;

// One number for "how bad": used to keep the better of two attempts.
export function badness(original, rewrite) {
  const f = factIssues(original, rewrite), r = reuse(original, rewrite);
  return f.missing.length * 10 + f.added.length * 5 + (f.hedgesLost ? 5 : 0) + Math.max(0, r - REUSE_LIMIT) * 40;
}

// A plain instruction telling the AI exactly what to fix, or "" when the rewrite passed.
export function repairNote(original, rewrite) {
  const f = factIssues(original, rewrite), r = reuse(original, rewrite);
  const notes = [];
  if (f.missing.length) notes.push(`These items from the original are missing or changed and must appear in the rewrite exactly as written: ${f.missing.slice(0, 20).map(x => JSON.stringify(x)).join(", ")}.`);
  if (f.added.length) notes.push(`These numbers are not in the original and must be removed: ${f.added.slice(0, 10).join(", ")}. Never add numbers.`);
  if (f.hedgesLost) notes.push(`The original's qualifiers (may, might, could, likely, some, often, suggests) were dropped, which makes the claims stronger than the student wrote them. Keep every qualifier that changes meaning.`);
  if (r > REUSE_LIMIT) notes.push(`About ${Math.round(r * 100)}% of the rewrite repeats the original word for word, so it reads like synonym swapping. Restructure each sentence: change which word is the subject, reorder clauses, split or join sentences. Keep the meaning and every quotation exact.`);
  return notes.join("\n");
}
