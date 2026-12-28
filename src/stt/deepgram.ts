import WebSocket from "ws";
import type { SttAdapter, SttHandlers, SttOptions, SttSegment, SttWord } from "./types.js";

/**
 * Deepgram live-streaming adapter (wss://api.deepgram.com/v1/listen).
 * The API key is passed in by the caller, who reads it from the OS keychain.
 * This module never reads, logs or stores the key.
 */

export interface DeepgramConfig {
  apiKey: string;
  /** Deepgram model name. Configurable so a newer model can be adopted without code changes. */
  model?: string;
  /** Silence (ms) before Deepgram sends UtteranceEnd. */
  utteranceEndMs?: number;
  /** Endpointing silence (ms) used for speech_final. */
  endpointingMs?: number;
  /** Treat each audio channel separately (local mic vs remote feed). */
  multichannel?: boolean;
  /** How long close() waits for the last words to come back (ms). */
  closeTimeoutMs?: number;
  /** For tests: supply a fake socket. */
  socketFactory?: (url: string, headers: Record<string, string>) => SocketLike;
}

/** The subset of a WebSocket this adapter uses, so tests can substitute a fake. */
export interface SocketLike {
  on(event: "open", cb: () => void): void;
  on(event: "message", cb: (data: unknown) => void): void;
  on(event: "error", cb: (err: Error) => void): void;
  on(event: "close", cb: () => void): void;
  send(data: string | Uint8Array): void;
  close(): void;
  /** Bytes queued but not yet sent. */
  readonly bufferedAmount?: number;
}

/** Audio queued beyond this many seconds means the connection can't keep up. */
const MAX_BACKLOG_SECONDS = 5;

export function buildDeepgramUrl(opts: SttOptions, cfg: Omit<DeepgramConfig, "apiKey">): string {
  const p = new URLSearchParams({
    model: cfg.model ?? "nova-3",
    encoding: "linear16",
    sample_rate: String(opts.sampleRate),
    channels: String(opts.channels),
    interim_results: "true",
    punctuate: "true",
    smart_format: "true",
    diarize: String(opts.diarize),
    utterance_end_ms: String(cfg.utteranceEndMs ?? 1000),
    endpointing: String(cfg.endpointingMs ?? 300),
  });
  if (opts.language) p.set("language", opts.language);
  // Two-channel capture (mic + platform audio) is transcribed per channel.
  if (cfg.multichannel ?? opts.channels > 1) p.set("multichannel", "true");
  for (const term of opts.vocabulary) {
    const t = term.trim();
    if (t) p.append("keyterm", t);
  }
  return `wss://api.deepgram.com/v1/listen?${p.toString()}`;
}

interface DgWord {
  word: string;
  punctuated_word?: string;
  start: number;
  end: number;
  confidence?: number;
  speaker?: number;
}

/** Converts one Deepgram message into adapter events. Exported for unit tests. */
export function handleDeepgramMessage(raw: string, h: SttHandlers): void {
  let msg: any;
  try {
    msg = JSON.parse(raw);
  } catch {
    h.onError?.(new Error("Deepgram sent a message that is not JSON"));
    return;
  }
  if (msg.type === "Results") {
    const alt = msg.channel?.alternatives?.[0];
    if (!alt) return;
    const channel: number | undefined = Array.isArray(msg.channel_index) ? msg.channel_index[0] : undefined;
    const words: SttWord[] = (alt.words ?? []).map((w: DgWord) => ({
      text: w.punctuated_word ?? w.word,
      start: w.start,
      end: w.end,
      speaker: w.speaker,
      confidence: w.confidence,
      channel,
    }));
    // An empty interim says nothing. An empty final still matters: it withdraws the interim before it.
    if (words.length === 0 && !alt.transcript && !msg.is_final) return;
    const seg: SttSegment = {
      words,
      text: alt.transcript ?? words.map((w) => w.text).join(" "),
      isFinal: Boolean(msg.is_final),
      endOfSpeech: Boolean(msg.speech_final),
      channel,
    };
    if (seg.isFinal) h.onFinal(seg);
    else h.onPartial?.(seg);
  } else if (msg.type === "UtteranceEnd") {
    // `channel` is [index, total], as in channel_index.
    const channel: number | undefined = Array.isArray(msg.channel) ? msg.channel[0] : undefined;
    h.onUtteranceEnd?.(Number(msg.last_word_end ?? 0), channel);
  } else if (msg.type === "Error" || msg.err_code) {
    h.onError?.(new Error(`Deepgram error: ${msg.description ?? msg.err_msg ?? "unknown"}`));
  }
}

export class DeepgramAdapter implements SttAdapter {
  readonly name = "deepgram";
  private sock?: SocketLike;
  private keepAlive?: ReturnType<typeof setInterval>;
  private closed?: Promise<void>;
  private maxBacklogBytes = Infinity;
  private behind = false;
  private onError?: (err: Error) => void;

  constructor(private cfg: DeepgramConfig) {
    if (!cfg.apiKey) throw new Error("Deepgram API key is missing. Add it in Settings; it is stored in the system keychain.");
  }

  connect(opts: SttOptions, h: SttHandlers): Promise<void> {
    const { apiKey, socketFactory, closeTimeoutMs: _, ...rest } = this.cfg;
    const url = buildDeepgramUrl(opts, rest);
    const headers = { Authorization: `Token ${apiKey}` };
    const sock: SocketLike = socketFactory
      ? socketFactory(url, headers)
      : (new WebSocket(url, { headers, handshakeTimeout: 10_000 }) as unknown as SocketLike);
    this.sock = sock;
    this.onError = h.onError;
    this.maxBacklogBytes = opts.sampleRate * opts.channels * 2 * MAX_BACKLOG_SECONDS;
    let markClosed!: () => void;
    this.closed = new Promise((r) => (markClosed = r));
    return new Promise((resolve, reject) => {
      let opened = false;
      sock.on("open", () => {
        opened = true;
        this.keepAlive = setInterval(() => sock.send(JSON.stringify({ type: "KeepAlive" })), 8000);
        resolve();
      });
      sock.on("message", (data) => handleDeepgramMessage(String(data), h));
      sock.on("error", (err) => {
        // Never include the URL or headers in surfaced errors.
        const e = new Error(`Deepgram connection error: ${err.message}`);
        if (!opened) reject(e);
        else h.onError?.(e);
      });
      sock.on("close", () => {
        if (this.keepAlive) clearInterval(this.keepAlive);
        markClosed();
        h.onClose?.();
      });
    });
  }

  sendAudio(chunk: Uint8Array): void {
    if (!this.sock) return;
    this.sock.send(chunk);
    const behind = (this.sock.bufferedAmount ?? 0) > this.maxBacklogBytes;
    if (behind && !this.behind) {
      this.onError?.(new Error("The transcript is falling behind. Check your internet connection."));
    }
    this.behind = behind;
  }

  async close(): Promise<void> {
    if (this.keepAlive) clearInterval(this.keepAlive);
    const sock = this.sock;
    if (!sock) return;
    this.sock = undefined;
    // CloseStream makes Deepgram transcribe what it still holds, send it, then close the
    // connection itself. Hanging up straight away would lose the last words spoken.
    sock.send(JSON.stringify({ type: "CloseStream" }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((r) => (timer = setTimeout(r, this.cfg.closeTimeoutMs ?? 3000)));
    await Promise.race([this.closed, timeout]);
    clearTimeout(timer);
    sock.close();
  }
}
