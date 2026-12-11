import { describe, expect, it } from "vitest";
import type { SignalPayload } from "../../shared/protocol.ts";
import { PerfectNegotiator, offerCollision, type NegotiablePeer, type NegotiationEvent } from "./negotiator.ts";

describe("offerCollision", () => {
  it.each([
    [{ makingOffer: false, signalingState: "stable", settingRemoteAnswerPending: false }, false],
    [{ makingOffer: true, signalingState: "stable", settingRemoteAnswerPending: false }, true],
    [{ makingOffer: false, signalingState: "have-local-offer", settingRemoteAnswerPending: false }, true],
    // Our answer is being applied: we will be stable a moment from now, so this is not glare.
    [{ makingOffer: false, signalingState: "have-local-offer", settingRemoteAnswerPending: true }, false],
  ] as const)("%o → %s", (state, expected) => {
    expect(offerCollision(state)).toBe(expected);
  });
});

/** A peer connection that follows the signaling state machine and nothing else. */
class FakePeer implements NegotiablePeer {
  signalingState: RTCSignalingState = "stable";
  localDescription: RTCSessionDescription | null = null;
  calls: string[] = [];
  failCandidates = false;
  private listeners: Record<string, ((e: never) => void)[]> = {};

  addEventListener(type: string, cb: (e: never) => void): void {
    (this.listeners[type] ??= []).push(cb);
  }
  fire(type: string, e: unknown = {}): void {
    for (const cb of this.listeners[type] ?? []) cb(e as never);
  }
  async setLocalDescription(): Promise<void> {
    const type = this.signalingState === "have-remote-offer" ? "answer" : "offer";
    this.calls.push(`SLD:${type}`);
    this.localDescription = { type, sdp: `${type}-sdp` } as RTCSessionDescription;
    this.signalingState = type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit): Promise<void> {
    this.calls.push(`SRD:${d.type}`);
    if (d.type === "offer") {
      if (this.signalingState === "have-local-offer") this.calls.push("implicit-rollback");
      this.signalingState = "have-remote-offer";
    } else if (d.type === "answer") {
      if (this.signalingState !== "have-local-offer") throw new Error("answer in wrong state");
      this.signalingState = "stable";
    }
  }
  async addIceCandidate(): Promise<void> {
    if (this.failCandidates) throw new Error("unknown ufrag");
    this.calls.push("addIce");
  }
}

function setup(polite: boolean) {
  const pc = new FakePeer();
  const sent: SignalPayload[] = [];
  const events: NegotiationEvent["kind"][] = [];
  const n = new PerfectNegotiator(pc, polite, (d) => sent.push(d), (e) => events.push(e.kind));
  return { pc, sent, events, n };
}

const remoteOffer: SignalPayload = { kind: "description", description: { type: "offer", sdp: "their-offer" } };

describe("PerfectNegotiator", () => {
  it("sends an offer on negotiationneeded and applies the answer", async () => {
    const { pc, sent, n } = setup(false);
    await n.makeOffer();
    expect(sent).toEqual([{ kind: "description", description: { type: "offer", sdp: "offer-sdp" } }]);
    await n.handle({ kind: "description", description: { type: "answer", sdp: "a" } });
    expect(pc.signalingState).toBe("stable");
  });

  it("answers an offer when there is no collision", async () => {
    const { pc, sent, n } = setup(false);
    await n.handle(remoteOffer);
    expect(pc.calls).toEqual(["SRD:offer", "SLD:answer"]);
    expect(sent.at(-1)).toEqual({ kind: "description", description: { type: "answer", sdp: "answer-sdp" } });
  });

  it("impolite side ignores a colliding offer and keeps its own", async () => {
    const { pc, events, n } = setup(false);
    await n.makeOffer();
    await n.handle(remoteOffer);
    expect(pc.signalingState).toBe("have-local-offer");
    expect(events).toContain("offer-ignored");
    expect(n.counts.ignored).toBe(1);
  });

  it("polite side rolls back its own offer and answers theirs", async () => {
    const { pc, sent, events, n } = setup(true);
    await n.makeOffer();
    await n.handle(remoteOffer);
    expect(pc.calls).toEqual(["SLD:offer", "SRD:offer", "implicit-rollback", "SLD:answer"]);
    expect(events).toContain("rollback");
    expect(sent.at(-1)).toMatchObject({ description: { type: "answer" } });
  });

  it("swallows candidate errors only for an offer it ignored", async () => {
    const impolite = setup(false);
    await impolite.n.makeOffer();
    await impolite.n.handle(remoteOffer);
    impolite.pc.failCandidates = true;
    await impolite.n.handle({ kind: "candidate", candidate: { candidate: "c" } });
    expect(impolite.events).toContain("candidate-dropped");
    expect(impolite.events).not.toContain("error");

    const plain = setup(false);
    plain.pc.failCandidates = true;
    await plain.n.handle({ kind: "candidate", candidate: { candidate: "c" } });
    expect(plain.events).toContain("error");
  });

  it("skips a manual offer while another negotiation is in flight", async () => {
    const { sent, events, n } = setup(false);
    await n.makeOffer();
    await n.makeOffer();
    expect(sent).toHaveLength(1);
    expect(events).toContain("offer-skipped");
  });

  it("runs beforeAnswer after the remote offer and before the answer", async () => {
    const { pc, n } = setup(true);
    n.beforeAnswer = () => pc.calls.push("add-media");
    await n.handle(remoteOffer);
    expect(pc.calls).toEqual(["SRD:offer", "add-media", "SLD:answer"]);
  });

  it("forwards local ICE candidates, including end-of-candidates", () => {
    const { pc, sent } = setup(true);
    pc.fire("icecandidate", { candidate: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 0 } });
    pc.fire("icecandidate", { candidate: null });
    expect(sent).toEqual([
      { kind: "candidate", candidate: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 0 } },
      { kind: "candidate", candidate: null },
    ]);
  });
});
