// E7: spellcheck. A word passes if it is in the en_US Hunspell dictionary,
// anywhere in the KJV (covers archaic spellings and biblical proper names),
// or in lint/allowlist.txt (theological terms, modern proper names).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import nspell from "nspell";
import dictionary from "dictionary-en";
import { canonicalBook } from "../src/verify/bible.js";

let speller = null;
let kjvWords = null;
let allow = null;

function init(V) {
  if (!speller) speller = nspell(dictionary);
  if (!kjvWords) {
    kjvWords = new Set();
    for (const key in V) for (const w of V[key].toLowerCase().match(/[a-z]+/g) || []) kjvWords.add(w);
  }
  if (!allow) {
    const path = fileURLToPath(new URL("./allowlist.txt", import.meta.url));
    allow = new Set(readFileSync(path, "utf8").split(/\r?\n/).map(l => l.replace(/#.*/, "").trim().toLowerCase()).filter(Boolean));
  }
}

function known(word) {
  const lw = word.toLowerCase();
  if (allow.has(lw) || kjvWords.has(lw)) return true;
  if (lw === "v" || lw === "vv" || canonicalBook(lw)) return true; // reference abbreviations (Exod, Hab, vv.)
  return speller.correct(word) || speller.correct(lw) ||
    speller.correct(word[0].toUpperCase() + word.slice(1).toLowerCase());
}

/** Returns findings for unknown words, one per distinct word, with the first sentence it appears in. */
export function spellcheck(blocks, V) {
  init(V);
  const findings = [];
  const reported = new Set();
  for (const { text, section } of blocks) {
    for (const m of String(text || "").matchAll(/[A-Za-z][A-Za-z'’]*(?:-[A-Za-z][A-Za-z'’]*)*/g)) {
      for (let part of m[0].split("-")) {
        part = part.replace(/[’']s$/i, "").replace(/[’']$/, "");
        if (part.length < 2 || /^[A-Z]{2,6}$/.test(part)) continue; // acronyms: KJV, OT, NT, DRD
        const key = part.toLowerCase();
        if (reported.has(key) || known(part)) continue;
        reported.add(key);
        const s = text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 40).replace(/\s+/g, " ").trim();
        findings.push({ code: "E7", level: "ERROR", section, message: `Unknown word "${part}". Fix the spelling, or add it to lint/allowlist.txt if it is a real term or name.`, evidence: `…${s}…` });
      }
    }
  }
  return findings;
}
