# Live Deposition Assistant: Technical Spec (v0.1)

Prepared by FocusFirst, December 7, 2026. Client-facing outline: https://claude.ai/artifact/GPn7XkguGyzcp4wEfgMv1H

## 1. Purpose

This is a desktop tool for a plaintiff trial lawyer taking or defending a deposition. It listens to live testimony, keeps a running transcript, and shows the examiner four live tools:

1. **Running outline.** A teleprompter-style list of hit-list items and cross-examination chapters. It scrolls with the questioning, highlights the current chapter, checks off points as they're covered, and keeps skipped points flagged.
2. **Exhibit guide.** Shows where each exhibit fits in the flow of testimony, and brings it up as testimony reaches its topic. One tap opens a foundation card with the authentication questions and the evidence rule each one satisfies. It tracks each exhibit's status: planned, marked, authenticated or pending.
3. **Inconsistency alerts.** Flags an answer that conflicts with the pre-loaded materials (prior testimony, records, discovery responses). Every flag cites the source by document, page and line, and suggests a follow-up question to lock in the inconsistency.
4. **Objection prompts.** While opposing counsel is examining, it watches each question and shows a short suggested objection the moment the question ends. Examples: "Leading", "Compound", "Assumes facts", "Calls for speculation", "Misstates testimony", "Asked and answered", "Vague". It stays silent while our side is examining.

The tool flags; the lawyer decides. It never speaks or acts on its own.

## 2. Non-goals

- It is not the official record. The court reporter's transcript governs.
- No Plaud or other record-then-upload devices. Audio comes straight from a mic or a platform feed.
- It doesn't copy the name, branding or UI of any commercial product, including "Second Chair". Every feature here is designed from first principles.

## 3. Session setup (before the deposition)

The user creates a **case** and a **deposition session** and loads:

| Input | Format | Used by |
|---|---|---|
| Source materials (prior depositions, records, discovery responses, reports) | PDF, DOCX, TXT | Inconsistency alerts |
| Hit list | Structured list (see §7) | Running outline |
| Cross-examination chapters | Ordered chapters, each with target facts and questions | Running outline |
| Exhibit list | Exhibit number, description, linked topic or chapter, file | Exhibit guide |
| Foundation cards | Per exhibit: foundation type (business record, photo, medical record, etc.), question script, evidence rule | Exhibit guide |
| Speaker roster | Names and roles: examiner, witness, defending counsel, others | Speaker labels, role switch |
| Custom vocabulary | Names, drugs, devices, places and terms from the file | Transcription |
| Jurisdiction | State or federal; drives objection rules and the consent reminder | Objection prompts, setup checklist |

**Role switch:** a prominent toggle saying who is examining now ("Our side" or "Opposing counsel"). It sets which tools are active. It can be flipped at any time, and every flip is logged with a timestamp.

## 4. Architecture

```
Mic / platform audio
  -> Audio capture (local, 16 kHz PCM, chunked)
  -> Streaming STT (WebSocket; diarization; custom vocabulary)
  -> Turn assembler (speaker-attributed utterances; question/answer pairing; end-of-question detection)
  -> Event bus
       -> Outline tracker      (Haiku)  -> outline panel
       -> Exhibit cue          (Haiku)  -> exhibit panel
       -> Objection watcher    (Haiku)  -> objection prompt   [only when opposing counsel examines]
       -> Inconsistency checker (Sonnet + retrieval over source materials) -> alert panel
  -> Session store (transcript, events, alerts, role flips; encrypted at rest)
Post-deposition: full report (Opus, optional)
```

### 4.1 Audio capture
- In-person: a USB or conference mic on the laptop. A directional mic or array is recommended.
- **Remote (built first):** capture the platform's audio output (system audio loopback). The far side can also be taken as a separate channel when the platform allows.
- Two-channel capture where possible: the local mic on one, remote audio on the other. This makes speaker attribution much easier.

### 4.2 Streaming STT
- Vendor-neutral adapter interface: `connect()`, `sendAudio(chunk)`, `onPartial()`, `onFinal()`, `close()`.
- Requirements: streaming results, live speaker diarization, a custom vocabulary or keyterm boost, final transcripts in under about 1 second, a zero-retention option, and a BAA available.
- Ship with one adapter for the prototype (choose the vendor in week 1 by testing on real deposition audio). Keep the interface clean so vendors can be swapped.
- Map diarized speaker labels to the roster with a one-click "this is the witness" correction in the UI.

### 4.3 Turn assembler
- Merges finals into utterances per speaker.
- Pairs each examiner question with the witness answer that follows.
- **End-of-question detection** for objection prompts: fire as soon as the questioning attorney's utterance ends (STT end-of-turn signal plus a short silence threshold). Don't wait for the answer.
- Recognizes colloquy (objections, "instruct not to answer", off the record) and marks it.

### 4.4 AI layer (Claude API)

| Job | Model ID | Trigger | Latency target |
|---|---|---|---|
| Outline tracking | `claude-haiku-5-5` | Each Q/A pair | < 1.5 s |
| Exhibit cue | `claude-haiku-5-5` | Each Q/A pair | < 1.5 s |
| Objection prompt | `claude-haiku-5-5` | End of each opposing-counsel question | < 1 s after end of question |
| Inconsistency check | `claude-sonnet-5-5` | Each Q/A pair with a substantive answer | < 5 s |
| Post-deposition report | `claude-opus-5-5` | On demand | Minutes |

- Use **prompt caching** for the static context of each session (materials index, outline, exhibit list, jurisdiction rules). It cuts latency and cost on every call.
- Retrieval: chunk the source materials with page and line metadata, then retrieve the top passages per answer before the Sonnet call. Every alert must cite a retrieved passage. With no citation, there's no alert.
- Structured outputs (JSON schema) for every call, so the UI never parses prose.
- Objection prompts: a closed list of objection types per jurisdiction. The model returns `{objection: <type>|null, confidence, reason}`. Show only above the confidence threshold.
- Alert precision first: each checker has a confidence threshold that can be tuned per user. The default is conservative.

### 4.5 UI
- A desktop app window (Electron), usable on one laptop screen beside the remote-deposition window.
- Layout: role switch at the top. The running outline is the main column, the exhibit guide and alerts sit in a side column, and the transcript is collapsible at the bottom.
- Objection prompts appear as a large, short banner that disappears after the answer begins.
- Alerts stay quiet: no sounds by default, and color plus position carry urgency.
- One tap to dismiss, pin or mark an alert as wrong. Those taps are the tuning data.

## 5. Security and confidentiality
- Clients supply their own keys: a Claude API key from their Claude Console account and an STT key. Keys go in the OS keychain, never in files or logs.
- Require zero-retention terms from both vendors before any live case. A BAA is needed when health records are loaded.
- All case data stays local and is encrypted at rest. No FocusFirst server sits in the data path.
- Audio isn't saved by default. Saving audio is an explicit per-session opt-in.
- The setup checklist shows a reminder about recording consent and local rules for the selected jurisdiction. It isn't legal advice.

## 6. Phases and acceptance tests

**Phase 1: Prototype (weeks 1-4)**
- The end-to-end pipeline runs on replayed audio from a past deposition, with no live witness.
- Running outline and inconsistency alerts first. The exhibit guide and objection prompts come in weeks 3-4.
- Done when: on a replayed deposition with known inconsistencies, the tool catches most of them with few false alarms, and the outline tracks the questioning correctly.

**Phase 2: Pilot (weeks 5-10)**
- Used alongside the examiner in 2-3 real depositions.
- Tune the thresholds and measure how often objection prompts arrive in time.
- Done when: the examiner trusts and acts on the alerts during live questioning.

**Phase 3: Production (weeks 11-16)**
- Security review, audit log, installer, and a client onboarding guide for setting up keys and zero retention.

## 7. Data formats (draft)

```jsonc
// hit_list.json
[{ "id": "H1", "text": "Driver was on phone at time of crash", "chapter": "C2", "priority": "must" }]

// chapters.json
[{ "id": "C2", "title": "Phone use", "order": 2,
   "target_facts": ["Phone in hand", "Text sent 2:14 pm"],
   "questions": ["You had your phone in your hand, correct?"] }]

// exhibits.json
[{ "id": "P-14", "description": "Cell records, Verizon", "topic": "C2",
   "file": "exhibits/P-14.pdf", "foundation": "business_record" }]

// foundation_cards/business_record.json
{ "type": "business_record", "rule": "FRE 803(6) / 902(11)",
  "questions": ["Are you familiar with how these records are kept?", "..."] }
```

## 8. Open decisions
1. STT vendor: **Deepgram first (decided Dec 7)**, using its $200 free credit for the prototype. Keep the adapter interface clean so AssemblyAI and a local open-source model can be compared later.
2. ~~Electron or Tauri.~~ **Electron (Dec 28).** It runs the existing TypeScript pipeline as is; Tauri would need it rewritten or run as a separate process.
3. ~~In-person or remote first.~~ **Decided (Dec 7): remote depositions first.** Capture the platform's audio (system loopback), with the local mic and remote audio on separate channels where possible. In-person support follows after the pilot.
4. Which jurisdictions' objection sets ship first.
5. Which past deposition, with its audio and materials, to use as the replay test case.
