# Export lint

Checks an Unseen Layer export against the KJV text (`kjv` package, `verses-1769.json`).
The rule behind it: the model may interpret, but it may not assert what a program can check.
Quotes, references, counts and spelling are checked in code.

```bash
npm run lint:export -- path/to/export.docx --report lint-report.md
npm run lint:export -- path/to/export.json --report lint-report.md
npm run test:lint
```

Exit code: `0` no errors (warnings allowed), `1` one or more errors, `2` could not run.

## What each code means

| Code | Checks | ERROR when | WARN when |
|---|---|---|---|
| E1 | Quotations | Quoted text attributed to a verse is not an exact normalized substring of it; ellipsis joins fragments from different verses; a quote cites a verse that does not exist | A real verse is quoted with no reference next to it |
| E2 | Invented speech | Quoted words are in no KJV verse, or words put in a character's mouth ("said …") are not in the passage | Paraphrase in quote marks inside a sermon seed |
| E3 | Cross-references | Reference does not exist or is out of range; no justification record; the agent's built-in anchor example echoed back with no justification; justification fragments are not exact text | Justification is a shared keyword ("Egypt"), not a shared structure; anchor example cited with a justification (confirm it) |
| E4 | Counts | A count reported in `counts[]` does not match what code computes | A count or proportion is asserted in prose ("zero verses", "equal weight"); a vague phrase ("not many days") may have become a number |
| E5 | Parallel accounts | — | A time phrase found in only some of the cited accounts, with no "harmonization (interpretive)" label |
| E6 | Speculation as fact | Claim label is not TEXT / IMPLIED / TRADITION / IMAGINED | Absolutes (first, only, never, always, every, nobody, zero) without a TEXT label; year spans not stated in the passage |
| E7 | Spelling | Word not in the en_US dictionary, the KJV, or `allowlist.txt` | — |

Normalization before comparing: lowercase, strip punctuation and KJV italics brackets, `your's`→`yours`, `their's`→`theirs`, `intreated`→`entreated`, collapse whitespace.

## Two input formats

- **`.json` (structured, from the app's Export JSON button).** Each agent result carries `claims[]` (labelled), `quotes[]`, `connections[]` (with justification fragments) and `counts[]` (terms only; code counts). Every check runs.
- **`.docx` (legacy prose).** No structured records, so justification fit (E3) and labels (E6) cannot be checked directly. Quotes, reference existence, anchor echo, prose counts, time spans and spelling still run.

## Limits (read before trusting a PASS)

- **This checks mechanics, not meaning.** It will not catch a wrong reading of a correctly quoted verse, a misattributed speaker, or an argument contradicted by another passage. In the Psalm 105 review, claims such as "God showed Abraham the stars but not the furnace" (Gen 15:17 has the furnace) and "'sent' sanitizes the pit" (v17 says "sold for a servant") pass the linter and still need a human read.
- **KJV only.** If an export used another translation, quote errors are downgraded to warnings.
- **Quote attribution is heuristic in prose.** The linter takes the reference right after a quote, or the nearest one earlier in the same sentence. Short quotes (under 3 words) are skipped as scare quotes.
- **E5 covers time phrases ("six days") only.** Other differences between parallel accounts are enforced by the prompt rule, not checked.

## Allowlist

`allowlist.txt` holds real terms the dictionary lacks (theodicy, pericope, Abrahamic …). Add real words and names only. Adding a misspelling here defeats E7.
