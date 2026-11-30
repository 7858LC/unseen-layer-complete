// E1–E6 validators. Pure functions over (verse map, passage, text/records).
// E7 (spellcheck) lives in lint/spell.js because it needs a Hunspell dictionary
// that is too heavy to ship to the browser.
//
// Finding shape: { code: "E1".."E7", level: "ERROR"|"WARN"|"INFO", section, message, evidence? }

import {
  findRefs, parseRef, resolveRef, refsOverlap, formatRef,
  checkQuote, findAnywhere, countTerm, containsPhrase, normalize,
} from "./bible.js";

export const LABELS = ["TEXT", "IMPLIED", "TRADITION", "IMAGINED"];

const err = (code, section, message, evidence) => ({ code, level: "ERROR", section, message, evidence });
const warn = (code, section, message, evidence) => ({ code, level: "WARN", section, message, evidence });

/** Build the passage context once per export. */
export function buildContext(V, passage) {
  const passageRefs = findRefs(passage);
  const passageVerses = [];
  for (const r of passageRefs) passageVerses.push(...resolveRef(V, r).verses);
  return {
    V,
    passage,
    passageRefs,
    passageVerses,
    passageText: passageVerses.map(v => v.text).join(" "),
    books: [...new Set(passageRefs.map(r => r.book))],
  };
}

// ── Prose helpers ──────────────────────────────────────────────────────────────

const QUOTE_PATTERNS = [
  /“([^”]+)”/g,
  /(?<![A-Za-z])"([^"]+)"/g,
  /(?<![A-Za-z])‘((?:[^’]|’(?=[A-Za-z]))+?)’(?![A-Za-z])/g,
  /(?<![A-Za-z])'((?:[^']|'(?=[A-Za-z]))+?)'(?![A-Za-z])/g,
];

/** Extract quoted spans with their position. */
export function scanQuotes(text) {
  const out = [];
  for (const re of QUOTE_PATTERNS) {
    for (const m of String(text || "").matchAll(re)) {
      out.push({ text: m[1].trim(), start: m.index, end: m.index + m[0].length });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

const SPEECH_RE = /\b(said|saith|says|say|saying|told|tells|answered|answers|asked|asks|cried|replied|replies|declared|called out|whispered)\b/i;

const wordCount = s => normalize(s).split(" ").filter(Boolean).length;

function sentenceAround(text, start, end) {
  // Mask "v." / "vv." so verse abbreviations are not read as sentence ends.
  const masked = String(text).replace(/\b(vv?)\./gi, (_, v) => v + "§");
  const s = masked.slice(0, start).search(/[^.!?]*$/);
  const tail = masked.slice(end).search(/[.!?](\s|$)/);
  return text.slice(s, tail === -1 ? text.length : end + tail + 1).trim();
}

const VERSE_ONLY_RE = /\b(?:vv?\.\s?|verses?\s+)(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?/gi;

/** Find the reference a quotation is attributed to: "(v.42)" right after it, or the nearest ref earlier in the sentence. */
function locateRef(text, q, ctx) {
  const after = text.slice(q.end, q.end + 30);
  const beforeAll = text.slice(Math.max(0, q.start - 120), q.start);
  const before = beforeAll.slice(beforeAll.search(/[^!?]*$/)); // same sentence ("v." periods kept)
  const single = ctx.passageRefs.length === 1 && ctx.passageRefs[0].chapter === ctx.passageRefs[0].endChapter
    ? ctx.passageRefs[0] : null;
  const fromVerseOnly = m => single && {
    book: single.book, chapter: single.chapter, endChapter: single.chapter,
    vStart: Number(m[1]), vEnd: Number(m[2] || m[1]),
  };

  const afterFull = findRefs(after)[0];
  if (afterFull && afterFull.index < 6) return afterFull;
  const afterV = [...after.matchAll(VERSE_ONLY_RE)][0];
  if (afterV && afterV.index < 6) return fromVerseOnly(afterV) || null;

  const fulls = findRefs(before);
  const vs = [...before.matchAll(VERSE_ONLY_RE)];
  const lastFull = fulls[fulls.length - 1];
  const lastV = vs[vs.length - 1];
  if (lastFull && (!lastV || lastFull.index >= lastV.index)) return lastFull;
  if (lastV) return fromVerseOnly(lastV) || null;
  return null;
}

/**
 * E1/E2 over free prose. `seed` = model-authored sermon line (quotes inside it are warnings, not errors).
 * `defaultRef` = ref to check against when the prose names none (e.g. a word-study key_use).
 */
export function checkProseQuotes(text, ctx, section, { seed = false, defaultRef = null } = {}) {
  const findings = [];
  if (!text) return findings;
  for (const q of scanQuotes(text)) {
    if (wordCount(q.text) < 3) continue; // scare quotes / single words ('sent', 'remember')
    const ref = locateRef(text, q, ctx) || (defaultRef && parseRef(defaultRef));
    if (ref) {
      const res = resolveRef(ctx.V, ref);
      if (!res.ok) { findings.push(err("E1", section, `Quote cites ${formatRef(ref)}, which does not exist (${res.error}).`, q.text)); continue; }
      const c = checkQuote(q.text, res.verses);
      if (!c.ok) {
        findings.push(err("E1", section,
          `Quotation attributed to ${formatRef(ref)} is not the KJV text (${c.reason}). KJV: "${res.verses.map(v => v.text.replace(/[[\]]/g, "")).join(" ")}"`,
          q.text));
      }
      continue;
    }
    if (ctx.passageVerses.length && checkQuote(q.text, ctx.passageVerses).ok) continue;
    // Speech put in a character's mouth must come from the passage itself, even if the
    // same words happen to occur somewhere else in the Bible.
    if (!seed && SPEECH_RE.test(sentenceAround(text, q.start, q.end))) {
      findings.push(err("E2", section, `Words presented as spoken in ${ctx.passage} are not in ${ctx.passage}. Quote the text exactly, or label the line Imagined.`, q.text));
      continue;
    }
    const elsewhere = findAnywhere(ctx.V, q.text);
    if (elsewhere) {
      findings.push(warn("E1", section, `Quotation matches ${elsewhere} but no reference is given next to it.`, q.text));
      continue;
    }
    if (seed) {
      findings.push(warn("E2", section, "Quoted words inside the sermon seed are not KJV text. Quote exactly, or drop the quote marks / label as paraphrase.", q.text));
    } else {
      findings.push(err("E2", section, "Quoted words are not found anywhere in the KJV. Presented as speech or Scripture: quote exactly or label as Imagined.", q.text));
    }
  }
  return findings;
}

const SUPERLATIVE_RE = /\b(first|only|never|always|every|nobody|no one|none|zero|entirely|surgically)\b/i;

/** E6: absolutes need a TEXT label; in prose we can only warn. Quoted spans are excluded. */
export function checkSuperlatives(text, section) {
  const findings = [];
  if (!text) return findings;
  let stripped = String(text);
  for (const q of scanQuotes(stripped)) stripped = stripped.slice(0, q.start) + " ".repeat(q.end - q.start) + stripped.slice(q.end);
  const seen = new Set();
  for (const m of stripped.matchAll(new RegExp(SUPERLATIVE_RE, "gi"))) {
    const s = sentenceAround(text, m.index, m.index + m[0].length);
    if (seen.has(s)) continue;
    seen.add(s);
    findings.push(warn("E6", section, `Absolute claim ("${m[0]}") needs a TEXT label with a supporting verse, or should be softened.`, s));
  }
  return findings;
}

const NUM = "(?:\\d+|zero|no|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand)";
const COUNT_RE = new RegExp(`\\b${NUM}\\s+(verses?|words?|times|syllables?|occurrences|mentions|chapters?)\\b`, "gi");
const COMPARE_RE = /\b(equal|same|twice|double|half|proportional)\b[^.]{0,30}\b(weight|verses|words|syllab\w*|length|space)\b/gi;

/** E4: counts asserted in prose cannot be recomputed (nothing says what was counted). Warn so they get checked. */
export function checkNumericClaims(text, section) {
  const findings = [];
  if (!text) return findings;
  for (const re of [COUNT_RE, COMPARE_RE]) {
    for (const m of String(text).matchAll(re)) {
      findings.push(warn("E4", section,
        `Count or proportion asserted by the model ("${m[0]}"). Counts must come from code (counts[] field); recheck this one by hand.`,
        sentenceAround(text, m.index, m.index + m[0].length)));
    }
  }
  return findings;
}

const NUMWORDS = "(?:\\d[\\d,]*|an?|few|several|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|twenty|thirty|forty|fifty|seventy|hundred|thousand)(?:[\\s-]+(?:and\\s+)?(?:few|several|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred|thousand))*";
const SPAN_RE = new RegExp(`\\b(?:roughly|about|nearly|over|some)?\\s*(${NUMWORDS})\\s+(years|days|months|generations)\\b`, "gi");
const VAGUE_TIME = ["not many days", "a little while", "after a while", "many days", "certain days"];

/** E6/E4: time spans not stated in the passage, and vague phrases turned into numbers. */
export function checkTimeSpans(text, ctx, section) {
  const findings = [];
  if (!text) return findings;
  const vagueInPassage = VAGUE_TIME.filter(p => containsPhrase(ctx.passageText, p));
  for (const m of String(text).matchAll(SPAN_RE)) {
    const phrase = `${m[1]} ${m[2]}`.trim();
    if (/^an?$/i.test(m[1])) continue;
    const sentence = sentenceAround(text, m.index, m.index + m[0].length);
    if (!/\d/.test(m[1]) && containsPhrase(ctx.passageText, phrase)) continue;
    if (vagueInPassage.length && m[2].toLowerCase() === "days") {
      findings.push(warn("E4", section,
        `The passage says "${vagueInPassage.join('", "')}"; "${phrase}" may turn a vague phrase into a number. Keep the text's wording.`, sentence));
      continue;
    }
    findings.push(warn("E6", section,
      `"${phrase}" is not stated in ${ctx.passage}. Cite the verse it comes from, or label it TRADITION (chronology is often disputed).`, sentence));
  }
  return findings;
}

const DAYS_RE = /\b(?:after|about)?\s*(?:an?\s+)?(six|seven|eight|three|two|four|five|ten|forty)\s+days\b/gi;

/** E5: in a multi-account passage, a time phrase found in only some accounts must be attributed, not blended. */
export function checkParallelAccounts(text, ctx, section) {
  const findings = [];
  if (!text || ctx.books.length < 2) return findings;
  for (const m of String(text).matchAll(DAYS_RE)) {
    const phrase = `${m[1]} days`;
    const sentence = sentenceAround(text, m.index, m.index + m[0].length);
    if (/harmoni[sz]/i.test(sentence)) continue;
    const inBooks = ctx.books.filter(b =>
      ctx.passageVerses.some(v => v.key.startsWith(b + " ") && containsPhrase(v.text, phrase)));
    if (inBooks.length === ctx.books.length) continue;
    findings.push(warn("E5", section,
      inBooks.length
        ? `"${phrase}" appears only in ${inBooks.join(", ")}; the other account(s) (${ctx.books.filter(b => !inBooks.includes(b)).join(", ")}) differ. Report each account separately or label "harmonization (interpretive)".`
        : `"${phrase}" is not in any of the cited accounts.`,
      sentence));
  }
  return findings;
}

/** All prose checks for one block of model text. */
export function checkProse(text, ctx, section, opts = {}) {
  return [
    ...checkProseQuotes(text, ctx, section, opts),
    ...(opts.seed ? [] : checkSuperlatives(text, section)),
    ...checkNumericClaims(text, section),
    ...checkTimeSpans(text, ctx, section),
    ...checkParallelAccounts(text, ctx, section),
  ];
}

// ── Cross-references (E3) ────────────────────────────────────────────────────────

function anchorRefs(agent) {
  return agent?.anchor ? findRefs(agent.anchor) : [];
}

/** Existence/range + anchor-leak check for a bare reference string. `legacy` = no justification available. */
export function checkBareRef(refStr, ctx, section, agent, { legacy }) {
  const refs = findRefs(refStr);
  if (!refs.length) return [err("E3", section, "Cross-reference could not be parsed as a Bible reference.", refStr)];
  const findings = [];
  for (const r of refs) {
    const res = resolveRef(ctx.V, r);
    if (!res.ok) findings.push(err("E3", section, `Cross-reference does not exist: ${res.error}.`, refStr));
    const leaked = anchorRefs(agent).find(a => refsOverlap(a, r));
    if (leaked && !ctx.passageRefs.some(p => refsOverlap(p, leaked))) {
      const msg = `${formatRef(r)} is this agent's built-in anchor example ("${agent.anchor}"), echoed back as a connection.`;
      findings.push(legacy ? err("E3", section, msg + " No justification recorded.", refStr)
                           : warn("E3", section, msg + " Confirm the justification is real.", refStr));
    }
  }
  return findings;
}

function checkConnection(c, ctx, section, agent) {
  const findings = [...checkBareRef(c.ref || "", ctx, section, agent, { legacy: false })];
  const label = c.ref || "(no ref)";
  if (!c.shared_element || !c.fragment_source || !c.fragment_target) {
    findings.push(err("E3", section, `${label}: justification incomplete (needs shared_element, fragment_source, fragment_target).`, JSON.stringify(c)));
    return findings;
  }
  // fragment_target must be exact text from the connected verse.
  const tgt = resolveRef(ctx.V, parseRef(c.ref));
  if (tgt.ok && !checkQuote(c.fragment_target, tgt.verses).ok) {
    findings.push(err("E1", section, `${label}: fragment_target is not exact KJV text of ${c.ref}.`, c.fragment_target));
  }
  // fragment_source must be exact text from the passage (or the cited source_ref inside it).
  const srcRef = c.source_ref ? parseRef(c.source_ref) : null;
  const srcVerses = srcRef ? resolveRef(ctx.V, srcRef).verses : ctx.passageVerses;
  if (!checkQuote(c.fragment_source, srcVerses).ok) {
    findings.push(err("E1", section, `${label}: fragment_source is not exact KJV text of ${c.source_ref || ctx.passage}.`, c.fragment_source));
  }
  // Keyword-only justification: the "shared element" is just a word both fragments happen to contain.
  const se = normalize(c.shared_element);
  const seWords = se.split(" ").filter(Boolean);
  const keywordOnly = seWords.length <= 2 &&
    seWords.every(w => containsPhrase(c.fragment_source, w) && containsPhrase(c.fragment_target, w));
  if (keywordOnly || seWords.length === 1) {
    findings.push(warn("E3", section, `${label}: justification looks like a shared keyword ("${c.shared_element}"), not a shared structure or event.`, c.shared_element));
  }
  return findings;
}

// ── Structured agent result (new export format) ────────────────────────────────

/**
 * Validate one agent result in the structured format.
 * Returns { findings, counts } where counts are computed by code from counts[] requests.
 */
export function validateAgentResult(result, agent, ctx) {
  const section = agent ? `${typeof agent.type === "number" ? "T" + agent.type : agent.type} ${agent.name}` : "agent";
  const findings = [];
  const counts = [];
  if (!result?.present) return { findings, counts };

  // Prose blocks
  findings.push(...checkProse(result.headline, ctx, section));
  findings.push(...checkProse(result.analysis, ctx, section));
  findings.push(...checkProse(result.divine_principle, ctx, section));
  findings.push(...checkProse(result.sermon_seed, ctx, section, { seed: true }));
  for (const b of result.bridges || []) {
    findings.push(...checkProseQuotes(b.interior_moment, ctx, section, { seed: true }));
    findings.push(...checkProseQuotes(b.congregation_mirror, ctx, section, { seed: true }));
  }

  // E1 structured quotes
  for (const q of result.quotes || []) {
    const r = parseRef(q.ref || "");
    if (!r) { findings.push(err("E1", section, "Quote has no parseable reference.", q.text)); continue; }
    const res = resolveRef(ctx.V, r);
    if (!res.ok) { findings.push(err("E1", section, `Quote cites ${q.ref}: ${res.error}.`, q.text)); continue; }
    const c = checkQuote(q.text, res.verses);
    if (!c.ok) findings.push(err("E1", section, `Quote is not the KJV text of ${q.ref} (${c.reason}). KJV: "${res.verses.map(v => v.text.replace(/[[\]]/g, "")).join(" ")}"`, q.text));
  }

  // E6 labelled claims
  for (const cl of result.claims || []) {
    if (!LABELS.includes(cl.label)) {
      findings.push(err("E6", section, `Claim label "${cl.label}" is not one of ${LABELS.join("/")}.`, cl.text));
      continue;
    }
    if (cl.label !== "TEXT" && SUPERLATIVE_RE.test(cl.text || "")) {
      findings.push(warn("E6", section, `Absolute claim labelled ${cl.label}; absolutes require TEXT with a verse, or must be removed.`, cl.text));
    }
    if (cl.label === "TEXT" && !cl.ref) {
      findings.push(warn("E6", section, "TEXT claim has no supporting verse reference.", cl.text));
    }
    if (cl.ref) {
      const r = parseRef(cl.ref);
      if (!r || !resolveRef(ctx.V, r).ok) findings.push(err("E3", section, `Claim cites a reference that does not exist: ${cl.ref}.`, cl.text));
    }
  }

  // E3 connections
  if (Array.isArray(result.connections)) {
    for (const c of result.connections) findings.push(...checkConnection(c, ctx, section, agent));
  } else {
    for (const ref of result.canonical_connections || []) {
      findings.push(err("E3", section, "Cross-reference has no justification record.", ref));
      findings.push(...checkBareRef(ref, ctx, section, agent, { legacy: true }));
    }
  }
  for (const p of result.typological_parallels || []) {
    findings.push(...checkBareRef(p.passage || "", ctx, section, null, { legacy: false }));
  }
  if (result.ot_source) {
    for (const r of findRefs(result.ot_source)) {
      const res = resolveRef(ctx.V, r);
      if (!res.ok) findings.push(err("E3", section, `OT source does not exist: ${res.error}.`, result.ot_source));
    }
  }

  // E4 counts: computed here, never trusted from the model.
  for (const req of result.counts || []) {
    const refs = req.refs ? findRefs(req.refs) : ctx.passageRefs;
    const verses = refs.flatMap(r => resolveRef(ctx.V, r).verses);
    const { total, hits } = countTerm(req.term || "", verses);
    const computed = { term: req.term, refs: req.refs || ctx.passage, total, hits };
    counts.push(computed);
    if (req.reported != null && Number(req.reported) !== total) {
      findings.push(err("E4", section, `Model reported ${req.reported} for "${req.term}" in ${computed.refs}; code counts ${total}.`, hits.map(h => `${h.key}×${h.n}`).join(", ")));
    }
  }

  // The same misquote can surface from the prose scan and from quotes[]; report it once.
  const seen = new Set();
  const unique = findings.filter(f => {
    const k = `${f.code}|${f.level}|${normalize(f.evidence || f.message)}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  return { findings: unique, counts };
}

/** Existence checks + quote checks for Foundations, Sermon Brief and Word Studies (no structural change to those). */
export function validateAuxiliary({ basics, brief, words }, ctx) {
  const findings = [];
  for (const ref of basics?.cross_references || []) findings.push(...checkBareRef(ref, ctx, "Foundations", null, { legacy: false }));
  for (const sp of brief?.supporting_passages || []) findings.push(...checkBareRef(sp.reference || "", ctx, "Sermon Brief", null, { legacy: false }));
  for (const pt of brief?.three_points || []) if (pt.anchor) findings.push(...checkBareRef(pt.anchor, ctx, "Sermon Brief", null, { legacy: false }));
  for (const s of words?.studies || []) {
    for (const u of s.key_uses || []) {
      findings.push(...checkBareRef(u.reference || "", ctx, `Word study: ${s.english}`, null, { legacy: false }));
      findings.push(...checkProseQuotes(u.use, ctx, `Word study: ${s.english}`, { defaultRef: u.reference }));
    }
  }
  return findings;
}
