import type { SttSegment, SttWord } from "../stt/types.js";
import type { Roster } from "../session/roster.js";
import { EventBus, type PipelineEvents, type Utterance, type UtteranceKind } from "./events.js";

/**
 * Turn assembler (SPEC §4.3).
 * - Merges final STT segments into per-speaker utterances.
 * - Classifies each as question, answer, colloquy or other, using the roster and role switch.
 * - Emits endOfQuestion as soon as the examining attorney stops speaking (vendor
 *   utterance-end or a change of speaker), without waiting for the answer.
 * - Pairs each question with the witness answer that follows.
 */

const COLLOQUY = [
  /^objection\b/i,
  /\bobject to (the )?form\b/i,
  /\binstruct(ing)? (the witness |you )?not to answer\b/i,
  /\b(go|going|we're|let's go) off the record\b/i,
  /\bback on the record\b/i,
  /\bmove to strike\b/i,
];

export function isColloquy(text: string): boolean {
  return COLLOQUY.some((re) => re.test(text.trim()));
}

interface Open {
  key: string;
  vendorSpeaker?: number;
  channel?: number;
  words: SttWord[];
}

export class TurnAssembler {
  readonly bus = new EventBus<PipelineEvents>();
  private open?: Open;
  private nextId = 1;
  private pendingQuestion?: Utterance;
  private pendingAnswer?: Utterance;

  constructor(private roster: Roster) {}

  /** Feed every final segment from the STT adapter. */
  onFinal(seg: SttSegment): void {
    for (const w of seg.words) {
      const ch = w.channel ?? seg.channel ?? 0;
      const key = `${ch}:${w.speaker ?? "?"}`;
      if (this.open && this.open.key !== key) this.closeUtterance();
      if (!this.open) this.open = { key, vendorSpeaker: w.speaker, channel: ch, words: [] };
      this.open.words.push(w);
    }
  }

  /** Feed the vendor's end-of-utterance signal (silence after speech). */
  onUtteranceEnd(_at: number): void {
    this.closeUtterance();
  }

  /** Flush at end of session. */
  flush(): void {
    this.closeUtterance();
    this.flushAnswer();
  }

  private classify(u: Omit<Utterance, "kind">): UtteranceKind {
    const p = u.participant;
    if (!p) return "other";
    if (p.role === "witness") return "answer";
    if (p.role === "attorney") {
      if (isColloquy(u.text)) return "colloquy";
      return p.side === u.examiningSide ? "question" : "colloquy";
    }
    return "other";
  }

  private closeUtterance(): void {
    const o = this.open;
    this.open = undefined;
    if (!o || o.words.length === 0) return;
    const first = o.words[0]!;
    const last = o.words[o.words.length - 1]!;
    const base = {
      id: this.nextId++,
      participant: this.roster.participantFor(o.vendorSpeaker, o.channel),
      vendorSpeaker: o.vendorSpeaker,
      channel: o.channel,
      text: o.words.map((w) => w.text).join(" "),
      start: first.start,
      end: last.end,
      examiningSide: this.roster.examiningAt(first.start),
    };
    const u: Utterance = { ...base, kind: this.classify(base) };

    // Witness answers can arrive in several pieces; merge consecutive answer pieces.
    if (u.kind === "answer" && this.pendingAnswer && this.pendingAnswer.participant?.id === u.participant?.id) {
      this.pendingAnswer = { ...this.pendingAnswer, text: `${this.pendingAnswer.text} ${u.text}`, end: u.end };
      this.bus.emit("utterance", u);
      return;
    }

    // A new question closes the previous Q/A pair. Colloquy (e.g. an objection between
    // question and answer) does not break the pairing.
    if (u.kind === "question") this.flushAnswer();
    this.bus.emit("utterance", u);

    if (u.kind === "question") {
      this.pendingQuestion = u;
      this.bus.emit("endOfQuestion", u);
    } else if (u.kind === "answer" && this.pendingQuestion) {
      this.pendingAnswer = u;
    }
  }

  private flushAnswer(): void {
    if (this.pendingQuestion && this.pendingAnswer) {
      this.bus.emit("qaPair", { question: this.pendingQuestion, answer: this.pendingAnswer });
      this.pendingQuestion = undefined;
    }
    this.pendingAnswer = undefined;
  }
}
