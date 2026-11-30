// Reference parsing and KJV lookup. Pure functions, no I/O: callers pass in
// the verse map (`kjv/json/verses-1769.json`, keyed "Book C:V") so the same
// code runs in the browser (lazy-loaded) and in the lint CLI (Node).

const BOOKS = [
  ["Genesis", "gen", "ge", "gn"], ["Exodus", "exod", "exo", "ex"], ["Leviticus", "lev", "le", "lv"],
  ["Numbers", "num", "nu", "nm", "numb"], ["Deuteronomy", "deut", "deu", "dt"], ["Joshua", "josh", "jos"],
  ["Judges", "judg", "jdg", "jg"], ["Ruth", "ru", "rth"], ["1 Samuel", "1 sam", "1 sa", "1sam", "i samuel"],
  ["2 Samuel", "2 sam", "2 sa", "2sam", "ii samuel"], ["1 Kings", "1 kgs", "1 ki", "1kings", "i kings"],
  ["2 Kings", "2 kgs", "2 ki", "2kings", "ii kings"], ["1 Chronicles", "1 chr", "1 chron", "1 ch", "i chronicles"],
  ["2 Chronicles", "2 chr", "2 chron", "2 ch", "ii chronicles"], ["Ezra", "ezr"], ["Nehemiah", "neh", "ne"],
  ["Esther", "esth", "est"], ["Job", "jb"], ["Psalms", "psalm", "ps", "psa", "pss"], ["Proverbs", "prov", "pro", "pr"],
  ["Ecclesiastes", "eccl", "ecc", "eccles", "qoh"], ["Song of Solomon", "song", "song of songs", "sos", "canticles"],
  ["Isaiah", "isa", "is"], ["Jeremiah", "jer", "je"], ["Lamentations", "lam", "la"], ["Ezekiel", "ezek", "eze", "ezk"],
  ["Daniel", "dan", "da", "dn"], ["Hosea", "hos", "ho"], ["Joel", "jl"], ["Amos", "am"], ["Obadiah", "obad", "ob"],
  ["Jonah", "jon", "jnh"], ["Micah", "mic", "mi"], ["Nahum", "nah", "na"], ["Habakkuk", "hab", "hb"],
  ["Zephaniah", "zeph", "zep"], ["Haggai", "hag", "hg"], ["Zechariah", "zech", "zec"], ["Malachi", "mal", "ml"],
  ["Matthew", "matt", "mat", "mt"], ["Mark", "mk", "mrk", "mr"], ["Luke", "lk", "luk"], ["John", "jn", "jhn", "joh"],
  ["Acts", "ac", "act"], ["Romans", "rom", "ro", "rm"], ["1 Corinthians", "1 cor", "1 co", "1cor", "i corinthians"],
  ["2 Corinthians", "2 cor", "2 co", "2cor", "ii corinthians"], ["Galatians", "gal", "ga"], ["Ephesians", "eph", "ephes"],
  ["Philippians", "phil", "php", "pp"], ["Colossians", "col", "co"], ["1 Thessalonians", "1 thess", "1 th", "1thess", "i thessalonians"],
  ["2 Thessalonians", "2 thess", "2 th", "2thess", "ii thessalonians"], ["1 Timothy", "1 tim", "1 ti", "1tim", "i timothy"],
  ["2 Timothy", "2 tim", "2 ti", "2tim", "ii timothy"], ["Titus", "tit"], ["Philemon", "philem", "phm", "phlm"],
  ["Hebrews", "heb"], ["James", "jas", "jm"], ["1 Peter", "1 pet", "1 pe", "1pet", "i peter"], ["2 Peter", "2 pet", "2 pe", "2pet", "ii peter"],
  ["1 John", "1 jn", "1 jhn", "1john", "i john"], ["2 John", "2 jn", "2john", "ii john"], ["3 John", "3 jn", "3john", "iii john"],
  ["Jude", "jud", "jde"], ["Revelation", "rev", "re", "revelations", "the revelation"],
];

const ALIAS = new Map();
for (const [canon, ...alts] of BOOKS) {
  for (const a of [canon, ...alts]) ALIAS.set(a.toLowerCase(), canon);
}
// Longest alias first so "1 John" wins over "John", "Song of Songs" over "Song".
const ALIAS_PATTERN = [...ALIAS.keys()]
  .sort((a, b) => b.length - a.length)
  .map(a => a.replace(/ /g, "\\s*"))
  .join("|");

// Book, chapter, optional :verse, optional -verse or -chapter:verse.
// Dash class covers hyphen, en dash, em dash.
const REF_RE = new RegExp(
  `(?<![A-Za-z])(${ALIAS_PATTERN})\\.?\\s+(\\d{1,3})(?::(\\d{1,3})(?:\\s*[-–—]\\s*(?:(\\d{1,3}):)?(\\d{1,3}))?)?(?![\\d:])`,
  "gi"
);

export function canonicalBook(name) {
  return ALIAS.get(name.toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "")) || null;
}

/** Find every scripture reference in free text. Returns [{book, chapter, vStart, vEnd, endChapter, raw, index}]. */
export function findRefs(text) {
  const out = [];
  if (!text) return out;
  for (const m of String(text).matchAll(REF_RE)) {
    const book = canonicalBook(m[1]);
    if (!book) continue;
    // Prose guard: "is 400 years" must not parse as Isaiah 400. Require a capitalized
    // book token, and for chapter-only refs a full name or an abbreviation of 4+ letters.
    const letters = m[1].replace(/^(?:\d\s*|[Ii]{1,3}\s+)/, "");
    if (!/^[A-Z]/.test(letters)) continue;
    if (!m[3] && letters.replace(/\s/g, "").length < 4) continue;
    const chapter = Number(m[2]);
    const vStart = m[3] ? Number(m[3]) : null;
    const endChapter = m[4] ? Number(m[4]) : chapter;
    const vEnd = m[5] ? Number(m[5]) : vStart;
    out.push({ book, chapter, vStart, vEnd, endChapter, raw: m[0], index: m.index });
  }
  return out;
}

export function parseRef(text) {
  return findRefs(text)[0] || null;
}

export function formatRef(r) {
  if (r.vStart == null) return `${r.book} ${r.chapter}`;
  if (r.endChapter !== r.chapter) return `${r.book} ${r.chapter}:${r.vStart}-${r.endChapter}:${r.vEnd}`;
  return r.vEnd !== r.vStart ? `${r.book} ${r.chapter}:${r.vStart}-${r.vEnd}` : `${r.book} ${r.chapter}:${r.vStart}`;
}

/**
 * Resolve a parsed ref to verse records. A chapter-only ref returns the whole chapter.
 * Returns {ok, verses:[{key, text}], error}. `ok` is false if the chapter or any verse is out of range.
 */
export function resolveRef(V, r) {
  if (!r) return { ok: false, verses: [], error: "unparseable reference" };
  const verses = [];
  for (let c = r.chapter; c <= r.endChapter; c++) {
    if (!V[`${r.book} ${c}:1`]) return { ok: false, verses, error: `${r.book} ${c} does not exist` };
    const from = c === r.chapter && r.vStart != null ? r.vStart : 1;
    let to = c === r.endChapter && r.vEnd != null ? r.vEnd : Infinity;
    for (let v = from; v <= to; v++) {
      const key = `${r.book} ${c}:${v}`;
      if (!V[key]) {
        if (to === Infinity) break; // end of chapter
        return { ok: false, verses, error: `${key} does not exist` };
      }
      verses.push({ key, text: V[key] });
    }
  }
  return { ok: verses.length > 0, verses, error: verses.length ? null : `${formatRef(r)} has no verses` };
}

/** True when two refs share at least one verse (chapter-only refs cover the whole chapter). */
export function refsOverlap(a, b) {
  if (a.book !== b.book) return false;
  const lo = r => [r.chapter, r.vStart ?? 0];
  const hi = r => [r.endChapter, r.vEnd ?? 999];
  const le = (x, y) => x[0] < y[0] || (x[0] === y[0] && x[1] <= y[1]);
  return le(lo(a), hi(b)) && le(lo(b), hi(a));
}

/** Normalize for comparison: per the fix spec, lowercase, strip punctuation and KJV italics brackets, fold known spelling variants. */
export function normalize(s) {
  return String(s)
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/your's/g, "yours")
    .replace(/their's/g, "theirs")
    .replace(/intreated/g, "entreated")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Word-boundary substring check on normalized text. */
export function containsPhrase(haystack, needle) {
  const h = ` ${normalize(haystack)} `;
  const n = normalize(needle);
  if (!n) return false;
  return h.includes(` ${n} `);
}

const ELLIPSIS_RE = /\s*(?:\.\s?\.\s?\.|…)\s*/;

/**
 * E1 core check: is `quote` an exact normalized substring of the given verses?
 * Ellipses are allowed only between fragments of the SAME verse, in order.
 * Returns {ok, matchedKey, reason}.
 */
export function checkQuote(quote, verses) {
  const fragments = String(quote).split(ELLIPSIS_RE).map(f => f.trim()).filter(Boolean);
  if (!fragments.length) return { ok: false, reason: "empty quotation" };
  if (fragments.length === 1) {
    // A single fragment may span adjacent verses within the cited range.
    for (const v of verses) if (containsPhrase(v.text, fragments[0])) return { ok: true, matchedKey: v.key };
    const joined = verses.map(v => v.text).join(" ");
    if (verses.length > 1 && containsPhrase(joined, fragments[0])) return { ok: true, matchedKey: verses.map(v => v.key).join(", ") };
    return { ok: false, reason: "not an exact substring of the cited verse(s)" };
  }
  for (const v of verses) {
    let rest = ` ${normalize(v.text)} `;
    let ok = true;
    for (const f of fragments) {
      const i = rest.indexOf(` ${normalize(f)} `);
      if (i === -1) { ok = false; break; }
      rest = rest.slice(i + normalize(f).length + 1);
    }
    if (ok) return { ok: true, matchedKey: v.key };
  }
  return { ok: false, reason: "ellipsis fragments are not all in one cited verse, in order" };
}

/** Search the whole KJV for a phrase. Returns the first matching key or null. Linear scan; fine for a lint pass. */
export function findAnywhere(V, phrase) {
  const n = ` ${normalize(phrase)} `;
  if (n.trim().length === 0) return null;
  for (const key in V) if (` ${normalize(V[key])} `.includes(n)) return key;
  return null;
}

/** Count whole-word/phrase occurrences of `term` across verses. Code counts; the model never does. */
export function countTerm(term, verses) {
  const n = normalize(term);
  const hits = [];
  let total = 0;
  if (!n) return { total, hits };
  for (const v of verses) {
    const h = ` ${normalize(v.text)} `;
    let i = 0, c = 0;
    while ((i = h.indexOf(` ${n} `, i)) !== -1) { c++; i += n.length + 1; }
    if (c) { hits.push({ key: v.key, n: c }); total += c; }
  }
  return { total, hits };
}

export function isKJV(translation) {
  return /^\s*(kjv|king\s+james|authori[sz]ed)/i.test(translation || "");
}
