// Lint an Unseen Layer export (.docx produced by the app, or the structured
// .json export) against KJV text. See lint/README.md.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { readDocxParagraphs } from "./docx.js";
import { spellcheck } from "./spell.js";
import { MODE1_TAXONOMY, MODE2_TAXONOMY } from "../src/constants.js";
import { isKJV, findRefs } from "../src/verify/bible.js";
import {
  buildContext, validateAgentResult, validateAuxiliary,
  checkProse, checkProseQuotes, checkBareRef,
} from "../src/verify/validate.js";

const require = createRequire(import.meta.url);
let V = null;
export function loadKJV() {
  if (!V) V = require("kjv/json/verses-1769.json");
  return V;
}

const ALL_AGENTS = [...MODE1_TAXONOMY, ...MODE2_TAXONOMY];
const agentForHeader = text => {
  const t = text.match(/^TYPE\s+(\d+)\s*·/i);
  if (t) return MODE1_TAXONOMY.find(a => a.type === Number(t[1])) || null;
  const m = text.match(/^(?:MODE\s*2\s*·\s*)?(M\d)\s*·/i);
  if (m) return MODE2_TAXONOMY.find(a => a.type === m[1].toUpperCase()) || null;
  return undefined; // not a header
};

/** Legacy export: the .docx the app produces today (prose only, no structured records). */
export function lintDocx(path) {
  loadKJV();
  const paras = readDocxParagraphs(path);
  const meta = paras.find(p => /·/.test(p.text) && findRefs(p.text.split("·")[0]).length);
  if (!meta) throw new Error("could not find the passage line (e.g. \"Psalm 105 · Narrative Mode · …\") in the document");
  const passage = meta.text.split("·")[0].trim();
  const ctx = buildContext(V, passage);
  const findings = [];
  const spellBlocks = [];

  let agent = null;        // current agent section (null = outside any agent)
  let section = "Document";
  for (const p of paras) {
    const hdr = agentForHeader(p.text);
    if (hdr !== undefined) {
      agent = hdr;
      section = hdr ? `T${hdr.type} ${hdr.name}`.replace(/^TM/, "M") : p.text;
      continue;
    }
    spellBlocks.push({ text: p.text, section });
    if (p === meta) continue;

    const conn = p.text.match(/^Canonical connections:\s*(.*)$/i);
    if (conn) {
      for (const ref of conn[1].split(/\s*[·;]\s*/).filter(Boolean)) {
        findings.push(...checkBareRef(ref, ctx, section, agent, { legacy: true }));
      }
      continue;
    }
    if (!agent) {
      // Brief / word-study / unknown sections: quotes and reference existence only.
      findings.push(...checkProseQuotes(p.text, ctx, section));
      for (const r of findRefs(p.text)) findings.push(...checkBareRef(r.raw, ctx, section, null, { legacy: false }));
      continue;
    }
    const isSeed = p.italic && /^["“]/.test(p.text);
    if (isSeed) {
      const inner = p.text.replace(/^["“]/, "").replace(/["”]$/, "");
      findings.push(...checkProse(inner, ctx, section, { seed: true }));
    } else {
      findings.push(...checkProse(p.text, ctx, section));
    }
  }

  findings.push(...spellcheck(spellBlocks, V));
  findings.push({ code: "E3", level: "WARN", section: "Document",
    message: "Legacy export: cross-references carry no justification records, so fit (E3) can only be checked for existence and anchor echo. Re-export in the structured format for full checks." });
  return { passage, translation: "KJV (assumed; legacy export does not record it)", findings };
}

/** Structured export written by the app's "Export JSON" button. */
export function lintJson(path) {
  loadKJV();
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (data.format !== "unseen-layer-export") throw new Error("not an Unseen Layer JSON export (missing format: \"unseen-layer-export\")");
  const ctx = buildContext(V, data.passage);
  const findings = [];
  const spellBlocks = [];
  for (const a of data.agents || []) {
    const agent = ALL_AGENTS.find(x => x.id === a.id) || { id: a.id, type: a.type, name: a.name, anchor: a.anchor };
    const { findings: f } = validateAgentResult(a.result, agent, ctx);
    findings.push(...f);
    const section = `${typeof agent.type === "number" ? "T" + agent.type : agent.type} ${agent.name}`;
    collectStrings(a.result, s => spellBlocks.push({ text: s, section }));
  }
  findings.push(...validateAuxiliary({ basics: data.basics, brief: data.brief, words: data.words }, ctx));
  for (const [k, sec] of [["basics", "Foundations"], ["brief", "Sermon Brief"], ["words", "Word Studies"]]) {
    collectStrings(data[k], s => spellBlocks.push({ text: s, section: sec }), new Set(["original", "transliteration", "strongs"]));
  }
  findings.push(...spellcheck(spellBlocks, V));

  if (!isKJV(data.translation)) {
    // Verse text is KJV-only: a quote in another translation cannot be judged, so quote errors become warnings.
    for (const f of findings) {
      if ((f.code === "E1" || f.code === "E2") && f.level === "ERROR") {
        f.level = "WARN";
        f.message += ` (Translation is ${data.translation}; checked against KJV only.)`;
      }
    }
  }
  return { passage: data.passage, translation: data.translation, findings };
}

function collectStrings(obj, cb, skipKeys = new Set()) {
  if (obj == null) return;
  if (typeof obj === "string") return cb(obj);
  if (Array.isArray(obj)) return obj.forEach(x => collectStrings(x, cb, skipKeys));
  if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      if (skipKeys.has(k) || k === "label" || k === "ref" || k === "refs" || k === "strength") continue;
      collectStrings(v, cb, skipKeys);
    }
  }
}

export function lintFile(path) {
  if (/\.docx$/i.test(path)) return lintDocx(path);
  if (/\.json$/i.test(path)) return lintJson(path);
  throw new Error("expected a .docx or .json export");
}

export function renderReport(file, { passage, translation, findings }) {
  const errors = findings.filter(f => f.level === "ERROR");
  const warns = findings.filter(f => f.level === "WARN");
  const esc = s => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const lines = [
    `# Lint report: ${file}`,
    "",
    `- Passage: **${passage}**`,
    `- Translation: ${translation}`,
    `- Result: **${errors.length ? "FAIL" : "PASS"}**, ${errors.length} error(s), ${warns.length} warning(s)`,
    "",
    "Codes: E1 misquote · E2 invented speech · E3 cross-reference · E4 counts · E5 parallel accounts · E6 speculation as fact · E7 spelling",
    "",
  ];
  for (const level of ["ERROR", "WARN"]) {
    const list = findings.filter(f => f.level === level);
    if (!list.length) continue;
    lines.push(`## ${level === "ERROR" ? "Errors" : "Warnings"}`, "", "| Code | Section | Finding | Evidence |", "|---|---|---|---|");
    for (const f of list) lines.push(`| ${f.code} | ${esc(f.section)} | ${esc(f.message)} | ${esc(f.evidence)} |`);
    lines.push("");
  }
  return lines.join("\n");
}
