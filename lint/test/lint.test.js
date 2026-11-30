// Run: npm run test:lint   (node --test, no extra dependencies)
//
// Fixtures: psalm-105.docx is a real app export (comments and author metadata
// stripped). The five exports named in the fix spec (1 Samuel 16, John 1,
// Joshua 2/6, Matthew 17 / Mark 9 / Luke 9, Luke 15) were not available, so
// each of their error classes is reproduced below as a synthetic case built
// from the error described in the spec. Drop the real files into fixtures/
// and add assertions when you have them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { lintDocx, lintJson, loadKJV } from "../lint.js";
import { spellcheck } from "../spell.js";
import { buildContext, checkProse, validateAgentResult } from "../../src/verify/validate.js";
import { checkQuote, resolveRef, parseRef, findRefs } from "../../src/verify/bible.js";
import { MODE1_TAXONOMY } from "../../src/constants.js";

const V = loadKJV();
const fx = name => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const cli = fileURLToPath(new URL("../cli.js", import.meta.url));
const agent = id => MODE1_TAXONOMY.find(a => a.id === id);
const has = (findings, code, level, pred = () => true) =>
  findings.some(f => f.code === code && f.level === level && pred(f));
const verses = ref => resolveRef(V, parseRef(ref)).verses;

// ── Regression: Psalm 105 export ────────────────────────────────────────────────

test("Psalm 105 export: known errors are reported and the lint fails", () => {
  const { findings } = lintDocx(fx("psalm-105.docx"));
  const errors = findings.filter(f => f.level === "ERROR");

  // E1: both misquotes of v8
  assert.ok(has(findings, "E1", "ERROR", f => f.section.startsWith("T5") && /He remembered his covenant forever/.test(f.evidence)));
  assert.ok(has(findings, "E1", "ERROR", f => f.section.startsWith("T6") && /thousand generations/.test(f.evidence)));
  // E3: anchor examples echoed back as connections
  assert.ok(has(findings, "E3", "ERROR", f => f.section.startsWith("T5") && /Josh 1:2/.test(f.evidence)));
  assert.ok(has(findings, "E3", "ERROR", f => f.section.startsWith("T6") && /2 Samuel 6:11/.test(f.evidence)));
  assert.ok(has(findings, "E3", "ERROR", f => f.section.startsWith("T7") && /Matt 20:1-16/.test(f.evidence)));
  // E2: paraphrase of Ps 22:1 in quote marks inside the T1 seed
  assert.ok(has(findings, "E2", "WARN", f => /forsaken me/.test(f.evidence)));
  // E4: model-asserted counts in T6
  assert.ok(has(findings, "E4", "WARN", f => /zero verses/.test(f.message)));
  assert.ok(has(findings, "E4", "WARN", f => /equal syllabic weight/.test(f.message)));
  // E6: chronology not in the psalm
  assert.ok(has(findings, "E6", "WARN", f => /430 years/.test(f.message)));
  assert.ok(has(findings, "E6", "WARN", f => /four hundred years/.test(f.message)));

  // The one correct quote (v42) must NOT be flagged.
  assert.ok(!findings.some(f => f.code === "E1" && /holy promise/.test(f.evidence || "")));
  // No spelling false positives on this real export.
  assert.ok(!errors.some(f => f.code === "E7"), errors.filter(f => f.code === "E7").map(f => f.message).join("\n"));
  assert.equal(errors.length, 5);
});

test("CLI exits non-zero on the Psalm 105 export and 0 on a clean export", () => {
  assert.throws(() => execFileSync("node", [cli, fx("psalm-105.docx")], { stdio: "pipe" }), e => e.status === 1);
  execFileSync("node", [cli, fx("clean-psalm-105.json")], { stdio: "pipe" }); // throws if exit != 0
});

test("clean structured export has zero errors", () => {
  const { findings } = lintJson(fx("clean-psalm-105.json"));
  assert.deepEqual(findings.filter(f => f.level === "ERROR"), []);
});

// ── E1: quotations ─────────────────────────────────────────────────────────────

test("E1: altered wording fails (1 Samuel 16 / Joshua 2 style)", () => {
  const ctx = buildContext(V, "1 Samuel 16");
  // KJV 1 Sam 16:8: "Neither hath the LORD chosen this."
  const f = checkProse('Samuel said, "The LORD has not chosen this one either" (v.8).', ctx, "t");
  assert.ok(has(f, "E1", "ERROR"));
  assert.deepEqual(checkProse('Samuel said, "Neither hath the LORD chosen this" (v.8).', ctx, "t").filter(x => x.code === "E1"), []);
});

test("E1: modernized KJV ('show kindness' for 'shew kindness') fails", () => {
  const ctx = buildContext(V, "Joshua 2");
  const bad = checkProse('Rahab asked them to "show kindness unto my father\'s house" (v.12).', ctx, "t");
  assert.ok(has(bad, "E1", "ERROR"));
  const good = checkProse('Rahab asked them to "shew kindness unto my father\'s house" (v.12).', ctx, "t");
  assert.ok(!has(good, "E1", "ERROR"));
});

test("E1: ellipsis only joins fragments of the same verse (Luke 15:30)", () => {
  // Same verse, in order: allowed.
  assert.ok(checkQuote("as soon as this thy son was come … thou hast killed for him the fatted calf", verses("Luke 15:30")).ok);
  // Fragments from two different verses: rejected.
  assert.ok(!checkQuote("thou hast killed for him the fatted calf … thou art ever with me", verses("Luke 15:30-31")).ok);
});

test("E1: KJV spelling variants normalize (your's→yours, intreated→entreated)", () => {
  assert.ok(checkQuote("and their's", [{ key: "x", text: "and theirs" }]).ok);
  assert.ok(checkQuote("his father out, and intreated him", verses("Luke 15:28")).ok);
});

// ── E2: invented dialogue ──────────────────────────────────────────────────────

test("E2: invented line put in a character's mouth fails (John 1 'Come with me')", () => {
  const ctx = buildContext(V, "John 1");
  const f = checkProse('Philip said to Nathanael, "Come with me." He would not take no for an answer.', ctx, "t");
  assert.ok(has(f, "E2", "ERROR"));
  // The real line passes.
  assert.ok(!has(checkProse('Philip saith unto him, "Come and see" (v.46).', ctx, "t"), "E2", "ERROR"));
});

// ── E3: cross-references ───────────────────────────────────────────────────────

const ctxPs105 = buildContext(V, "Psalm 105");

test("E3: references without a justification record are rejected", () => {
  const { findings } = validateAgentResult({ present: true, canonical_connections: ["Numbers 11:5"] }, agent("curated_memory"), ctxPs105);
  assert.ok(has(findings, "E3", "ERROR", f => /no justification/.test(f.message)));
});

test("E3: keyword-only justification is flagged (Numbers 11:5 'Egypt')", () => {
  const { findings } = validateAgentResult({
    present: true,
    connections: [{
      ref: "Numbers 11:5", source_ref: "Psalm 105:38", shared_element: "Egypt",
      fragment_source: "Egypt was glad when they departed", fragment_target: "which we did eat in Egypt freely",
    }],
  }, agent("curated_memory"), ctxPs105);
  assert.ok(has(findings, "E3", "WARN", f => /keyword/.test(f.message)));
});

test("E3: nonexistent references fail (chapter and verse range)", () => {
  for (const ref of ["Genesis 51:1", "Psalm 151", "Jude 1:30"]) {
    const { findings } = validateAgentResult({ present: true, connections: [{ ref, shared_element: "x y z", fragment_source: "a", fragment_target: "b" }] }, agent("canonical_typology"), ctxPs105);
    assert.ok(has(findings, "E3", "ERROR", f => /does not exist/.test(f.message)), ref);
  }
});

test("E3: fragments in a justification must be exact KJV text", () => {
  const { findings } = validateAgentResult({
    present: true,
    connections: [{ ref: "Exodus 2:24", source_ref: "Psalm 105:8", shared_element: "God remembering his covenant before delivering",
      fragment_source: "He remembered his covenant forever", fragment_target: "God remembered his covenant with Abraham" }],
  }, agent("unnecessary_announcement"), ctxPs105);
  assert.ok(has(findings, "E1", "ERROR", f => /fragment_source/.test(f.message)));
});

// ── E4: counts ─────────────────────────────────────────────────────────────────

test("E4: counts are recomputed in code; a wrong reported count fails", () => {
  const ok = validateAgentResult({ present: true, counts: [{ term: "remembered", refs: "Psalm 105", reported: 2 }] }, agent("quantified_devotion"), ctxPs105);
  assert.equal(ok.counts[0].total, 2);
  assert.deepEqual(ok.counts[0].hits.map(h => h.key), ["Psalms 105:8", "Psalms 105:42"]);
  assert.deepEqual(ok.findings, []);
  const bad = validateAgentResult({ present: true, counts: [{ term: "remembered", refs: "Psalm 105", reported: 3 }] }, agent("quantified_devotion"), ctxPs105);
  assert.ok(has(bad.findings, "E4", "ERROR"));
});

test("E4: a vague time phrase ('not many days', Luke 15:13) is not turned into a number", () => {
  const ctx = buildContext(V, "Luke 15");
  const f = checkProse("Within ten days the younger son had gathered all and left.", ctx, "t");
  assert.ok(has(f, "E4", "WARN", x => /not many days/.test(x.message)));
  assert.ok(!has(checkProse('The text says only "not many days after" (v.13).', ctx, "t"), "E4", "WARN"));
});

// ── E5: parallel accounts ──────────────────────────────────────────────────────

test("E5: Transfiguration 'six days' blended across accounts is flagged; Luke differs", () => {
  const ctx = buildContext(V, "Matthew 17 / Mark 9 / Luke 9");
  assert.deepEqual(ctx.books, ["Matthew", "Mark", "Luke"]);
  const f = checkProse("Six days after Caesarea Philippi, Jesus took the three up the mountain.", ctx, "t");
  assert.ok(has(f, "E5", "WARN", x => /Matthew, Mark/.test(x.message) && /Luke/.test(x.message)));
  const labelled = checkProse("Six days later (harmonization (interpretive): Luke has about an eight days) they went up.", ctx, "t");
  assert.ok(!has(labelled, "E5", "WARN"));
});

// ── E6: labels and absolutes ───────────────────────────────────────────────────

test("E6: claims need a valid label; absolutes need TEXT (Nathanael 'first man')", () => {
  const ctx = buildContext(V, "John 1");
  const { findings } = validateAgentResult({
    present: true,
    claims: [
      { text: "Nathanael was the first man to say it all.", label: "IMPLIED" },
      { text: "The disciples were afraid.", label: "FACT" },
    ],
  }, agent("non_response"), ctx);
  assert.ok(has(findings, "E6", "WARN", f => /Absolute/.test(f.message)));
  assert.ok(has(findings, "E6", "ERROR", f => /not one of/.test(f.message)));
});

// ── E7: spelling ───────────────────────────────────────────────────────────────

test("E7: typos fail; KJV words, proper names and allowlisted terms pass", () => {
  const f = spellcheck([{ text: "The eyewitnesess saw it. Nathanael, Bethsaida, theodicy, eyewitnesses, shew, intreated.", section: "t" }], V);
  assert.deepEqual(f.map(x => x.message.match(/"(.+?)"/)[1]), ["eyewitnesess"]);
});

// ── Reference parser guard ─────────────────────────────────────────────────────

test("prose like 'is 400 years' is not parsed as Isaiah 400", () => {
  assert.deepEqual(findRefs("the interval is 400 years and Job 1 is long"), findRefs("Job 1").map(r => ({ ...r, index: 39, raw: "Job 1" })));
  assert.equal(findRefs("I am 3 days late").length, 0);
});
