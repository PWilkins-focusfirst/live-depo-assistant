# Live Deposition Assistant

A real-time assistant for deposition examiners, built by FocusFirst. It listens to live testimony and shows a running outline of hits and chapters, an exhibit guide with foundation cards, inconsistency alerts with source citations, and objection prompts.

- Spec: [docs/SPEC.md](docs/SPEC.md)
- Instructions for Claude Code: [CLAUDE.md](CLAUDE.md)

Status: Phase 1 (prototype) not yet started.

Private and confidential. Not for distribution.

## Development

Requires Node 20+.

```
npm install
npm run typecheck
npm test
```

### What's here (Phase 1 skeleton)
- `src/stt/types.ts`: the vendor-neutral speech-to-text interface (SPEC §4.2)
- `src/stt/deepgram.ts`: Deepgram live-streaming adapter (diarization, keyterms, endpointing)
- `src/stt/scripted.ts`: a stand-in adapter that replays a scripted transcript, for tests (no key, no network)
- `src/session/roster.ts`: participants, speaker mapping and the role switch
- `src/pipeline/turns.ts`: the turn assembler (utterances, objection colloquy, end-of-question, Q/A pairs)
- `test/fixtures/synthetic-depo.json`: an invented remote deposition used by the replay test

API keys are never stored in this repo. The app reads them from the OS keychain at runtime.
