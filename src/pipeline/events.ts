import type { Participant } from "../session/roster.js";

export type UtteranceKind = "question" | "answer" | "colloquy" | "other";

export interface Utterance {
  id: number;
  participant?: Participant;
  /** Vendor speaker label when no participant is mapped yet. */
  vendorSpeaker?: number;
  channel?: number;
  kind: UtteranceKind;
  text: string;
  start: number;
  end: number;
  /** Which side was examining when this utterance began. */
  examiningSide: "ours" | "theirs";
}

/** What someone is saying right now, before the utterance is complete. Display only. */
export interface InProgress {
  channel: number;
  participant?: Participant;
  vendorSpeaker?: number;
  /** Everything heard so far in this utterance. Empty when nobody is speaking on this channel. */
  text: string;
  start: number;
}

export interface QaPair {
  question: Utterance;
  answer: Utterance;
}

/** Events the pipeline emits to the AI checkers and the UI (SPEC §4). */
export interface PipelineEvents {
  utterance: Utterance;
  /** Words as they are spoken, one stream per channel. Checkers should use `utterance` instead. */
  inProgress: InProgress;
  /** Fired the moment the examining attorney finishes a question: the trigger for objection prompts. */
  endOfQuestion: Utterance;
  qaPair: QaPair;
}

type Listener<T> = (payload: T) => void;

export class EventBus<E extends object> {
  private listeners: { [K in keyof E]?: Listener<E[K]>[] } = {};

  on<K extends keyof E>(event: K, fn: Listener<E[K]>): () => void {
    (this.listeners[event] ??= []).push(fn);
    return () => {
      this.listeners[event] = this.listeners[event]?.filter((f) => f !== fn);
    };
  }

  emit<K extends keyof E>(event: K, payload: E[K]): void {
    for (const fn of this.listeners[event] ?? []) fn(payload);
  }
}
