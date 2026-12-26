import { guard, cleanSentences, tooLong, askClaude, rewriteKeepLength, countWords, fail, tracked } from "./_lib.js";
import { collect } from "./_db.js";
import { refundHumanize } from "./_billing.js";
import { badness, repairNote } from "./_fidelity.js";

// A full rewrite of a long essay can take a while.
export const config = { maxDuration: 60 };

// Modelled on a real student analysis essay (Oct 2026): steady medium-to-long sentences that keep the author or
// source as the subject, each quotation followed by a plain sentence on what it shows, plain reporting verbs.
const STYLE = `the plain, steady voice of a careful university student: keep precise academic vocabulary, subject terms and the same level of sophistication as the original (do NOT simplify, dumb down, or make it sound childish or overly casual); mostly medium-to-long sentences, but vary the length on purpose (an occasional short sentence between longer ones, never three sentences of about the same length in a row), and avoid strings of short punchy sentences or one-line dramatic statements, but get there by joining related short sentences, never by adding words, filler or new ideas; keep the author, source or topic as the subject of many sentences (for example "Kimmerer explains that...", "Her example shows...", "Tan describes..."); after a quotation or example, add the plain explanation of what it shows in the same or the next sentence ("This contrast reveals...", "This is significant because..."); use simple reporting verbs (explains, describes, shows, argues, suggests, demonstrates) and repeat a key term rather than hunting for fancy synonyms; put words like "therefore" inside a sentence rather than opening with stock transitions (moreover, furthermore, additionally, overall, ultimately, in conclusion, it is important to note); no buzzwords or filler (pivotal, crucial, essential, vital, multifaceted, leverage, foster, landscape, tapestry, delve), and use "significant" at most once; no rhetorical questions, no em dashes`;

// Learned from the open humanizer model jialinyyzz/humanizer (trained on real human writing, Oct 2026):
// what lowers AI-detector scores is changing sentence STRUCTURE (it was penalised for reusing the draft's
// 5-word runs and sentence skeletons), varied sentence length, no throat-clearing, concrete words,
// and keeping every fact exact. Its main failure, making claims stronger ("may reduce" -> "will decrease"), is guarded too.
const HOW = `How to rewrite:
- Change sentence structure, not just words: change which word is the subject, reorder clauses, split a long sentence or join two short ones. Swapping synonyms into the same sentence skeleton still reads as machine-written.
- Cut throat-clearing and sentences that only announce what comes next ("In this essay I will discuss", "It is important to note that", "This section explores", "It could be argued that"): state the actual point instead, keeping its content words.
- Prefer the concrete word over the abstract one, and use the student's own terms.
- Keep real qualifiers that change meaning (may, might, could, likely, some, often, suggests): never turn "may reduce" into "reduces" or "will reduce".
- It is fine to sound a little uneven, the way real student writing does.`;

async function handler(req, res) {
  const body = await guard(req, res); if (!body) return;

  // Mode 1: rewrite the whole text and return it as one piece.
  if (body.mode === "full") {
    const text = String(body.text || "").replace(/\r\n/g, "\n").trim();
    if (!text) return res.status(400).json({ code: "empty" });
    if (text.length > 20000) return res.status(413).json({ code: "too_long" });
    const prompt = `A university student is revising their own assignment so it reads like their own natural writing. Rewrite the WHOLE text below so it sounds like a real student wrote it: ${STYLE}.
${HOW}
Rules:
- Keep the same meaning, argument, structure and paragraph breaks (one blank line between paragraphs).
- Keep every quotation, citation, reference, name, number and date exactly as written: copy anything inside quotation marks character for character, and keep each citation like (25) or (Author 12) right after its quote.
- Do NOT invent facts, statistics, sources or personal experiences. Where a concrete detail from the student would help, insert a short bracketed placeholder like [add your own example].
- Keep the same length: the original is ${countWords(text)} words, so stay between ${Math.round(countWords(text) * 0.95)} and ${Math.round(countWords(text) * 1.05)} words. Rewrite and replace words, never delete sentences or details, and don't add new sentences of your own.
Reply with ONLY the rewritten text: no title, no notes, no quotation marks around it.

TEXT:
"""
${text}
"""`;
    try {
      let out;
      try {
        out = await rewriteKeepLength(prompt, text, { min: 0.93, max: 1.1 });
        // Fact and copying check (no AI call). Only if it fails do we ask once more, naming exactly what to fix,
        // and keep whichever attempt is better.
        const fix = out.text && !out.cut ? repairNote(text, out.text) : "";
        if (fix) {
          try {
            const again = await rewriteKeepLength(prompt + `\n\nA previous attempt had these problems. Fix them:\n${fix}`, text, { min: 0.93, max: 1.1 });
            if (again.text && !again.cut && badness(text, again.text) < badness(text, out.text)) out = again;
          } catch (e) { /* keep the first attempt */ }
        }
      }
      catch (e) {
        // The AI answered the text instead of rewriting it (guardrail in _lib.js): give the free humanize back.
        if (e && e.code === "not_rewritten") await refundHumanize(req.srUser).catch(() => {});
        throw e;
      }
      if (!out.text) return res.status(502).json({ code: "upstream_error" });
      // With the student's permission, keep the machine-written result as an "ai" example for training.
      await collect(req, body, out.text, { tool: "human", label: "ai", origin: "generated" });
      return res.status(200).json({ text: out.text, cut: out.cut, words: out.words, originalWords: out.originalWords });
    } catch (e) { return fail(res, e); }
  }

  // Mode 2 (default): rewrite only the flagged sentences.
  const targets = cleanSentences(body.targets, 200);
  const context = String(body.context || "").slice(0, 4000);
  if (!targets.length) return res.status(400).json({ code: "empty" });
  if (tooLong(targets, context)) return res.status(413).json({ code: "too_long" });

  const prompt = `A university student is revising their own assignment. Some sentences read as generic or AI-like. Rewrite ONLY the numbered sentences below so they sound like a real student wrote them: ${STYLE}.
${HOW}
 Keep the original meaning, quotations, and citations. Do NOT invent facts, statistics, sources, or personal experiences. Where a concrete detail from the student would make the sentence stronger, insert a short bracketed placeholder like [add your own example] or [name a source] for them to fill in. Match the tone of the student's own sentences:
"""${context || "(no other sentences)"}"""

Sentences to rewrite:
${targets.map(s => `[${s.i}] ${s.text}`).join("\n")}

Reply with ONLY a JSON array: [{"i": <number>, "rewrite": "<new sentence or two>", "why": "<what you changed, under 15 words>"}], one entry per numbered sentence.`;

  try {
    const r = await askClaude(prompt, Math.min(8000, 400 + targets.length * 120));
    const rewrites = Array.isArray(r) ? r : [];
    res.status(200).json({ rewrites });
  } catch (e) { fail(res, e); }
}

export default tracked("humanize", handler);
