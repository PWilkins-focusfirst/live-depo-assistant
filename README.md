# Live Deposition Assistant

A real-time assistant for deposition examiners, built by FocusFirst. It listens to live testimony and shows a running outline of hits and chapters, an exhibit guide with foundation cards, inconsistency alerts with source citations, and objection prompts.

- Spec: [docs/SPEC.md](docs/SPEC.md)
- Instructions for Claude Code: [CLAUDE.md](CLAUDE.md)

Status: Phase 1 (prototype) in progress. The live transcript screen works; the running outline and inconsistency alerts come next.

Private and confidential. Not for distribution.

## Try it on a Mac

Step-by-step, no developer experience needed: [docs/MAC-SETUP.md](docs/MAC-SETUP.md)

## Development

Requires Node 22.12+ and ffmpeg on the PATH.

Capturing a remote deposition's audio needs a loopback device: on macOS a free virtual device such as BlackHole set as the meeting app's output; on Windows "Stereo Mix" or a virtual cable; on Linux the output's monitor source.

```
npm install
npm run typecheck
npm test
npm run app:demo     # the screen with invented testimony: no mic, key or network
npm run install-app  # Mac: build the app into Applications
```

### What's here (Phase 1 skeleton)
- `src/stt/types.ts`: the vendor-neutral speech-to-text interface (SPEC §4.2)
- `src/stt/deepgram.ts`: Deepgram live-streaming adapter (diarization, keyterms, endpointing)
- `src/stt/scripted.ts`: a stand-in adapter that replays a scripted transcript, for tests (no key, no network)
- `src/audio/ffmpeg.ts`: live capture of the examiner's mic and the deposition platform's audio as two channels (macOS, Windows, Linux)
- `src/audio/wav.ts`: replays a WAV file as if it were live, for tuning on past depositions
- `src/secrets/keychain.ts`: API keys stored in the macOS Keychain (entered at a hidden prompt, never on the command line)
- `src/app/`: the Mac app (Electron). `controller.ts` runs a session and has no Electron in it, so tests replay through it; `ui/` is the screen
- `src/audio/meter.ts`: sound levels and silence detection per channel
- `src/cli/`: the `npm run depo` command (setup-keys, devices, live, replay)
- `src/session/live.ts`: wires audio -> transcription -> turn assembler for one session
- `src/session/roster.ts`: participants, speaker mapping and the role switch
- `src/pipeline/turns.ts`: the turn assembler (utterances, objection colloquy, end-of-question, Q/A pairs)
- `test/fixtures/synthetic-depo.json`: an invented remote deposition used by the replay test

API keys are never stored in this repo. The app reads them from the OS keychain at runtime.
