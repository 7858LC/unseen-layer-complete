# Changelog

## Unreleased: verification layer

Added
- `src/verify/`: code that checks model output against KJV text (`kjv` package, `verses-1769.json`): exact-quote matching with normalization, reference existence and range, word/phrase counts computed in code, the four-label claim scheme (TEXT / IMPLIED / TRADITION / IMAGINED), cross-reference justification checks, parallel-account time phrases, chronology figures not in the passage.
- `lint/`: CLI (`npm run lint:export -- <export.docx|json> --report lint-report.md`) with validators E1–E7; exits non-zero on any ERROR. Spellcheck via `nspell` + `dictionary-en`, with KJV vocabulary and `lint/allowlist.txt`.
- Tests (`npm run test:lint`): regression fixture from a real Psalm 105 export (comments and author metadata removed), plus synthetic cases for each error class in the fix spec.
- App: every agent result is verified after it arrives (KJV loaded on demand as a separate chunk). The agent panel and the PDF export show labelled claims, why each connection fits, computed counts, and the verification findings.
- App: **Export JSON** button, the structured format the linter reads.

Changed
- All seven prompts carry the evidence rules: exact quotes only, no invented dialogue, four labels, no counting, vague time phrases kept as written, parallel accounts reported separately, cross-references need a shared structure plus exact fragments, state the speaker.
- Agent prompts return `claims`, `quotes`, `connections` and `counts`; `canonical_connections` is derived from `connections`, so existing UI keeps working.
- The anchor example is sent to the model as "a different passage; do not cite it". Three of seven Psalm 105 connections were the agents' own anchor examples echoed back.
- Agent `max_tokens` raised from 2000 to 3000 for the added records (proxy cap is 8000).

Not changed
- Study types, screens and styling, apart from the evidence panel and the new button.
- Foundations, Sermon Brief and Word Studies output shapes (rules added to their prompts; references and quotes in them are checked for existence and exactness only).
