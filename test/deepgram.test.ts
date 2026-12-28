import { describe, expect, it, vi } from "vitest";
import { buildDeepgramUrl, DeepgramAdapter, handleDeepgramMessage, type SocketLike } from "../src/stt/deepgram.js";
import type { SttSegment } from "../src/stt/types.js";

const opts = { sampleRate: 16000, channels: 1, vocabulary: ["Marsh", "  ", "Peterbilt"], diarize: true };

describe("buildDeepgramUrl", () => {
  it("requests streaming finals, diarization, endpointing and the case vocabulary", () => {
    const u = new URL(buildDeepgramUrl(opts, {}));
    expect(u.origin + u.pathname).toBe("wss://api.deepgram.com/v1/listen");
    expect(u.searchParams.get("model")).toBe("nova-3");
    expect(u.searchParams.get("diarize")).toBe("true");
    expect(u.searchParams.get("interim_results")).toBe("true");
    expect(u.searchParams.get("utterance_end_ms")).toBe("1000");
    expect(u.searchParams.getAll("keyterm")).toEqual(["Marsh", "Peterbilt"]);
  });

  it("never puts the API key in the URL", () => {
    const urls: string[] = [];
    const a = new DeepgramAdapter({
      apiKey: "secret-key-123",
      socketFactory: (url) => {
        urls.push(url);
        return fakeSocket();
      },
    });
    void a.connect(opts, { onFinal: () => {} });
    expect(urls[0]).not.toContain("secret-key-123");
  });
});

describe("handleDeepgramMessage", () => {
  it("turns a final Results message into a speaker-labelled segment", () => {
    const finals: SttSegment[] = [];
    handleDeepgramMessage(
      JSON.stringify({
        type: "Results",
        is_final: true,
        speech_final: true,
        channel_index: [1, 2],
        channel: {
          alternatives: [
            {
              transcript: "I don't recall.",
              words: [
                { word: "i", punctuated_word: "I", start: 1, end: 1.2, speaker: 1, confidence: 0.98 },
                { word: "don't", punctuated_word: "don't", start: 1.2, end: 1.5, speaker: 1 },
                { word: "recall", punctuated_word: "recall.", start: 1.5, end: 2, speaker: 1 },
              ],
            },
          ],
        },
      }),
      { onFinal: (s) => finals.push(s) },
    );
    expect(finals).toHaveLength(1);
    expect(finals[0]!.text).toBe("I don't recall.");
    expect(finals[0]!.endOfSpeech).toBe(true);
    expect(finals[0]!.words.map((w) => [w.text, w.speaker, w.channel])).toEqual([
      ["I", 1, 1],
      ["don't", 1, 1],
      ["recall.", 1, 1],
    ]);
  });

  it("routes interim results, utterance ends and errors", () => {
    const onPartial = vi.fn(), onUtteranceEnd = vi.fn(), onError = vi.fn(), onFinal = vi.fn();
    const h = { onPartial, onUtteranceEnd, onError, onFinal };
    handleDeepgramMessage(JSON.stringify({ type: "Results", is_final: false, channel: { alternatives: [{ transcript: "Did", words: [{ word: "did", start: 0, end: 0.2 }] }] } }), h);
    handleDeepgramMessage(JSON.stringify({ type: "UtteranceEnd", last_word_end: 3.1 }), h);
    handleDeepgramMessage("not json", h);
    expect(onPartial).toHaveBeenCalledOnce();
    expect(onFinal).not.toHaveBeenCalled();
    expect(onUtteranceEnd).toHaveBeenCalledWith(3.1, undefined);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("DeepgramAdapter", () => {
  it("refuses to start without a key", () => {
    expect(() => new DeepgramAdapter({ apiKey: "" })).toThrow(/keychain/);
  });

  it("sends the key only in the Authorization header, and closes cleanly", async () => {
    const sock = fakeSocket();
    let headers: Record<string, string> = {};
    const a = new DeepgramAdapter({ apiKey: "k", socketFactory: (_u, h) => ((headers = h), sock) });
    const p = a.connect(opts, { onFinal: () => {} });
    sock.fire("open");
    await p;
    expect(headers.Authorization).toBe("Token k");
    a.sendAudio(new Uint8Array([1, 2]));
    await a.close();
    expect(sock.sent.at(-1)).toBe(JSON.stringify({ type: "CloseStream" }));
  });
});

describe("DeepgramAdapter, last words", () => {
  it("delivers words that arrive after CloseStream before close() resolves", async () => {
    const sock = fakeSocket({ autoClose: false });
    const texts: string[] = [];
    const a = new DeepgramAdapter({ apiKey: "k", socketFactory: () => sock });
    const p = a.connect(opts, { onFinal: (s) => texts.push(s.text) });
    sock.fire("open");
    await p;
    const closing = a.close();
    sock.fire("message", JSON.stringify({ type: "Results", is_final: true, channel: { alternatives: [{ transcript: "never touched it.", words: [] }] } }));
    sock.fire("close");
    await closing;
    expect(texts).toEqual(["never touched it."]);
  });

  it("does not wait forever if the service never hangs up", async () => {
    const sock = fakeSocket({ autoClose: false });
    const a = new DeepgramAdapter({ apiKey: "k", socketFactory: () => sock, closeTimeoutMs: 10 });
    const p = a.connect(opts, { onFinal: () => {} });
    sock.fire("open");
    await p;
    await a.close();
  });

  it("reports which channel went quiet", () => {
    const onUtteranceEnd = vi.fn();
    handleDeepgramMessage(JSON.stringify({ type: "UtteranceEnd", channel: [1, 2], last_word_end: 3.1 }), { onFinal: () => {}, onUtteranceEnd });
    expect(onUtteranceEnd).toHaveBeenCalledWith(3.1, 1);
  });
});

function fakeSocket({ autoClose = true } = {}) {
  const cbs: Record<string, ((x?: unknown) => void)[]> = {};
  const s = {
    sent: [] as unknown[],
    on(ev: string, cb: (x?: unknown) => void) {
      (cbs[ev] ??= []).push(cb);
    },
    send(d: unknown) {
      s.sent.push(d);
      if (autoClose && typeof d === "string" && d.includes("CloseStream")) queueMicrotask(() => s.fire("close"));
    },
    close() {},
    fire(ev: string, x?: unknown) {
      for (const cb of cbs[ev] ?? []) cb(x);
    },
  };
  return s as typeof s & SocketLike;
}
