import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ScriptedAdapter, type ScriptLine } from "../src/stt/scripted.js";
import { Roster, type Participant } from "../src/session/roster.js";
import { TurnAssembler } from "../src/pipeline/turns.js";
import type { QaPair, Utterance } from "../src/pipeline/events.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/synthetic-depo.json", import.meta.url), "utf8")) as {
  participants: Participant[];
  speakerMap: Record<string, string>;
  script: ScriptLine[];
  roleFlips: { at: number; examiningSide: "ours" | "theirs" }[];
};

async function replay() {
  const roster = new Roster(fx.participants, "ours");
  for (const [spk, id] of Object.entries(fx.speakerMap)) roster.assignSpeaker(Number(spk), id);
  for (const f of fx.roleFlips) roster.setExamining(f.examiningSide, f.at);

  const asm = new TurnAssembler(roster);
  const utterances: Utterance[] = [];
  const eoq: Utterance[] = [];
  const pairs: QaPair[] = [];
  asm.bus.on("utterance", (u) => utterances.push(u));
  asm.bus.on("endOfQuestion", (u) => eoq.push(u));
  asm.bus.on("qaPair", (p) => pairs.push(p));

  const stt = new ScriptedAdapter(fx.script);
  await stt.connect(
    { sampleRate: 16000, channels: 1, vocabulary: ["Marsh"], diarize: true },
    { onFinal: (s) => asm.onFinal(s), onUtteranceEnd: (t) => asm.onUtteranceEnd(t) },
  );
  stt.play();
  asm.flush();
  return { roster, utterances, eoq, pairs };
}

describe("replay: synthetic remote deposition", () => {
  it("attributes every utterance to a participant", async () => {
    const { utterances } = await replay();
    expect(utterances).toHaveLength(fx.script.length);
    expect(utterances.every((u) => u.participant)).toBe(true);
  });

  it("classifies defense counsel's objection as colloquy, not a question", async () => {
    const { utterances } = await replay();
    const obj = utterances.find((u) => u.text.startsWith("Objection"));
    expect(obj?.kind).toBe("colloquy");
  });

  it("fires end-of-question for the examining side only, following the role switch", async () => {
    const { eoq } = await replay();
    expect(eoq.map((u) => u.participant?.id)).toEqual(["ex", "ex", "ex", "ex", "dc"]);
    expect(eoq.at(-1)?.examiningSide).toBe("theirs");
  });

  it("pairs questions with answers, across an objection and a split answer", async () => {
    const { pairs } = await replay();
    expect(pairs).toHaveLength(4);
    expect(pairs[1]!.question.text).toContain("phone in your hand");
    expect(pairs[1]!.answer.text).toBe("No. My phone was in the cup holder. I never touched it.");
    expect(pairs[3]!.question.participant?.id).toBe("dc");
  });

  it("logs every role-switch flip with a timestamp", async () => {
    const { roster } = await replay();
    expect(roster.flipLog).toEqual([
      { at: 0, examiningSide: "ours" },
      { at: 25, examiningSide: "theirs" },
    ]);
  });
});
