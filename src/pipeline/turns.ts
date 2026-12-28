import type { SttSegment, SttWord } from "../stt/types.js";
import type { Roster } from "../session/roster.js";
import { EventBus, type PipelineEvents, type Utterance, type UtteranceKind } from "./events.js";

/**
 * Turn assembler (SPEC §4.3).
 * - Merges final STT segments into per-speaker utterances, one open utterance per audio
 *   channel, so talk on one channel never chops up what is being said on the other.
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
  channel: number;
  words: SttWord[];
}

export class TurnAssembler {
  readonly bus = new EventBus<PipelineEvents>();
  private open = new Map<number, Open>();
  private nextId = 1;
  private pendingQuestion?: Utterance;
  private pendingAnswer?: Utterance;

  constructor(private roster: Roster) {}

  /** Feed every final segment from the STT adapter. */
  onFinal(seg: SttSegment): void {
    for (const w of seg.words) {
      const ch = w.channel ?? seg.channel ?? 0;
      const key = `${ch}:${w.speaker ?? "?"}`;
      const mine = this.open.get(ch);
      if (mine && mine.key !== key) this.closeUtterance(ch);
      if (!this.open.has(ch)) {
        this.closeFinishedBefore(w.start, ch);
        this.open.set(ch, { key, vendorSpeaker: w.speaker, channel: ch, words: [] });
      }
      this.open.get(ch)!.words.push(w);
    }
    this.emitInProgress(seg.channel ?? seg.words[0]?.channel ?? 0);
  }

  /** Feed interim segments, so the screen can show words as they are spoken. */
  onPartial(seg: SttSegment): void {
    this.emitInProgress(seg.channel ?? seg.words[0]?.channel ?? 0, seg);
  }

  /** `partial` is the vendor's current guess at the words after the last final. */
  private emitInProgress(channel: number, partial?: SttSegment): void {
    const o = this.open.get(channel);
    const vendorSpeaker = o ? o.vendorSpeaker : partial?.words[0]?.speaker;
    const parts = [...(o?.words.map((w) => w.text) ?? []), partial?.text ?? ""].filter(Boolean);
    this.bus.emit("inProgress", {
      channel,
      participant: this.roster.participantFor(vendorSpeaker, channel),
      vendorSpeaker,
      text: parts.join(" "),
      start: o?.words[0]?.start ?? partial?.words[0]?.start ?? 0,
    });
  }

  /** Someone began speaking at `t`: whoever had already stopped on another channel is done. */
  private closeFinishedBefore(t: number, except: number): void {
    for (const o of [...this.open.values()]) {
      if (o.channel !== except && o.words[o.words.length - 1]!.end <= t) this.closeUtterance(o.channel);
    }
  }

  /** Feed the vendor's end-of-utterance signal (silence after speech). */
  onUtteranceEnd(_at: number, channel?: number): void {
    if (channel === undefined) this.closeAll();
    else this.closeUtterance(channel);
  }

  /** Flush at end of session. */
  flush(): void {
    this.closeAll();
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

  /** Close every open utterance, in the order they were spoken. */
  private closeAll(): void {
    const open = [...this.open.values()].sort((a, b) => a.words[0]!.start - b.words[0]!.start);
    for (const o of open) this.closeUtterance(o.channel);
  }

  private closeUtterance(channel: number): void {
    const o = this.open.get(channel);
    if (!o) return;
    this.open.delete(channel);
    this.emitInProgress(channel);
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
