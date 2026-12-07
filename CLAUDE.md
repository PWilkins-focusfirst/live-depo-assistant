# CLAUDE.md: Live Deposition Assistant

Read `docs/SPEC.md` before any work. It is the source of truth for scope, architecture and acceptance tests.

## What this is
A desktop app that listens to a live deposition and gives the examiner four tools: a running outline (hits and cross chapters), an exhibit guide with foundation cards, inconsistency alerts with citations, and objection prompts during opposing counsel's questioning. The owner is FocusFirst, which builds it for plaintiff trial lawyers.

## Rules that never bend
- **The lawyer decides.** The app suggests and never acts on its own. No auto-speaking and no auto-sending.
- **No alert without a citation.** Every inconsistency alert must cite the retrieved source passage (document, page, line).
- **Precision over recall.** When in doubt, don't alert. Thresholds must be configurable and conservative by default.
- **Confidentiality.** Case data stays local and encrypted at rest. Keys go in the OS keychain and never in code, files, logs or test fixtures. No telemetry that contains testimony. Audio isn't saved unless the user opts in for that session.
- **No real case data in the repo.** Test fixtures must be synthetic or fully de-identified.
- **No copying commercial products.** Don't use the name, branding, UI or copy of "Second Chair" or any other product.
- **Vendor-neutral STT.** All speech-to-text goes through the adapter interface in SPEC §4.2.

## Models (Claude API)
- `claude-haiku-5-5`: outline tracking, exhibit cues, objection prompts (latency-critical)
- `claude-sonnet-5-5`: inconsistency checks with retrieval
- `claude-opus-5-5`: optional post-deposition report
- Use prompt caching for per-session static context. Use structured JSON outputs for every call.

## How to work
- Build in the phase order in SPEC §6. Don't start a later phase's features until the current phase's acceptance test passes.
- Every feature ships with a replay test: run recorded or synthetic audio through the pipeline, then assert on the events and alerts it produces.
- Keep latency budgets (SPEC §4.4) as automated checks where possible.
- Small PRs, one feature each. The PR description states what was tested and how.
