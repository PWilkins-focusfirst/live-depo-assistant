/**
 * Who is in the deposition, which side they are on, and who is examining now.
 * The role switch (SPEC §3) is the user's explicit statement of which side is
 * questioning; every flip is logged with a timestamp.
 */

export type Side = "ours" | "theirs" | "neutral";
export type Role = "attorney" | "witness" | "reporter" | "other";

export interface Participant {
  id: string;
  name: string;
  role: Role;
  side: Side;
}

export interface RoleFlip {
  /** Seconds from stream start. */
  at: number;
  examiningSide: "ours" | "theirs";
}

export class Roster {
  private speakerMap = new Map<string, string>();
  private flips: RoleFlip[] = [];

  constructor(public readonly participants: Participant[], initialExamining: "ours" | "theirs" = "ours") {
    const ids = new Set<string>();
    for (const p of participants) {
      if (ids.has(p.id)) throw new Error(`Duplicate participant id: ${p.id}`);
      ids.add(p.id);
    }
    this.flips.push({ at: 0, examiningSide: initialExamining });
  }

  /** Map a vendor speaker label (per channel) to a participant. The user can correct this live. */
  assignSpeaker(vendorSpeaker: number, participantId: string, channel = 0): void {
    if (!this.get(participantId)) throw new Error(`Unknown participant: ${participantId}`);
    this.speakerMap.set(`${channel}:${vendorSpeaker}`, participantId);
  }

  participantFor(vendorSpeaker: number | undefined, channel = 0): Participant | undefined {
    if (vendorSpeaker === undefined) return undefined;
    const id = this.speakerMap.get(`${channel}:${vendorSpeaker}`);
    return id ? this.get(id) : undefined;
  }

  get(id: string): Participant | undefined {
    return this.participants.find((p) => p.id === id);
  }

  /** The role switch. */
  setExamining(side: "ours" | "theirs", at: number): void {
    const last = this.flips[this.flips.length - 1];
    if (last && last.examiningSide === side) return;
    this.flips.push({ at, examiningSide: side });
  }

  examiningAt(t: number): "ours" | "theirs" {
    let side: "ours" | "theirs" = this.flips[0]!.examiningSide;
    for (const f of this.flips) if (f.at <= t) side = f.examiningSide;
    return side;
  }

  get flipLog(): readonly RoleFlip[] {
    return this.flips;
  }
}
