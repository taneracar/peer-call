import type { SignalPayload } from "../../shared/protocol.ts";

/** The slice of RTCPeerConnection the negotiator touches. A fake can implement it in tests. */
export interface NegotiablePeer {
  readonly signalingState: RTCSignalingState;
  readonly localDescription: RTCSessionDescription | null;
  setLocalDescription(desc?: RTCLocalSessionDescriptionInit): Promise<void>;
  setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void>;
  addIceCandidate(candidate: RTCIceCandidateInit | null): Promise<void>;
  addEventListener(type: "negotiationneeded", cb: () => void): void;
  addEventListener(type: "icecandidate", cb: (e: { candidate: RTCIceCandidate | null }) => void): void;
}

export interface NegotiationEvent {
  kind: "offer-sent" | "offer-skipped" | "answer-sent" | "offer-ignored" | "rollback" | "candidate-dropped" | "error";
  detail?: string;
}

/**
 * Should an incoming offer be dropped? This is the whole collision rule of the
 * "perfect negotiation" pattern: if we are mid-offer (or our state is not stable)
 * an offer from the other side collides with ours, and only the impolite peer
 * gets to ignore it. The polite peer rolls back and answers instead.
 */
export function offerCollision(s: {
  makingOffer: boolean;
  signalingState: RTCSignalingState;
  settingRemoteAnswerPending: boolean;
}): boolean {
  const readyForOffer = !s.makingOffer && (s.signalingState === "stable" || s.settingRemoteAnswerPending);
  return !readyForOffer;
}

/**
 * Perfect negotiation (W3C WebRTC spec, section 10.7) wrapped around one peer
 * connection. Both sides run the same code; `polite` decides who yields on glare.
 */
export class PerfectNegotiator {
  private makingOffer = false;
  private ignoreOffer = false;
  private settingRemoteAnswerPending = false;
  readonly counts = { offers: 0, answers: 0, ignored: 0, rollbacks: 0 };
  /** Runs once a remote offer is applied and before the answer is made. */
  beforeAnswer: (() => void) | null = null;
  private readonly pc: NegotiablePeer;
  private readonly polite: boolean;
  private readonly send: (data: SignalPayload) => void;
  private readonly onEvent: (e: NegotiationEvent) => void;

  constructor(
    pc: NegotiablePeer,
    polite: boolean,
    send: (data: SignalPayload) => void,
    onEvent: (e: NegotiationEvent) => void = () => {},
  ) {
    this.pc = pc;
    this.polite = polite;
    this.send = send;
    this.onEvent = onEvent;
    pc.addEventListener("negotiationneeded", () => void this.makeOffer());
    pc.addEventListener("icecandidate", ({ candidate }) => {
      this.send({
        kind: "candidate",
        candidate: candidate
          ? { candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex }
          : null,
      });
    });
  }

  async makeOffer(): Promise<void> {
    // negotiationneeded only fires in "stable", but makeOffer is also called by hand
    // (renegotiate button). A second offer while one is pending would get two answers.
    if (this.makingOffer || this.pc.signalingState !== "stable") {
      this.onEvent({ kind: "offer-skipped" });
      return;
    }
    try {
      this.makingOffer = true;
      await this.pc.setLocalDescription();
      const d = this.pc.localDescription;
      if (d && d.type === "offer") {
        this.counts.offers++;
        this.send({ kind: "description", description: { type: "offer", sdp: d.sdp } });
        this.onEvent({ kind: "offer-sent" });
      }
    } catch (err) {
      this.onEvent({ kind: "error", detail: String(err) });
    } finally {
      this.makingOffer = false;
    }
  }

  async handle(data: SignalPayload): Promise<void> {
    try {
      if (data.kind === "description") {
        const description = data.description;
        const collision =
          description.type === "offer" &&
          offerCollision({
            makingOffer: this.makingOffer,
            signalingState: this.pc.signalingState,
            settingRemoteAnswerPending: this.settingRemoteAnswerPending,
          });
        this.ignoreOffer = !this.polite && collision;
        if (this.ignoreOffer) {
          this.counts.ignored++;
          this.onEvent({ kind: "offer-ignored" });
          return;
        }
        if (collision) {
          // Polite side: setRemoteDescription(offer) rolls our own offer back implicitly.
          this.counts.rollbacks++;
          this.onEvent({ kind: "rollback" });
        }
        this.settingRemoteAnswerPending = description.type === "answer";
        try {
          await this.pc.setRemoteDescription(description);
        } finally {
          this.settingRemoteAnswerPending = false;
        }
        if (description.type === "offer") {
          this.beforeAnswer?.();
          await this.pc.setLocalDescription();
          const d = this.pc.localDescription;
          if (d) {
            this.counts.answers++;
            this.send({ kind: "description", description: { type: d.type, sdp: d.sdp } });
            this.onEvent({ kind: "answer-sent" });
          }
        }
      } else {
        try {
          await this.pc.addIceCandidate(data.candidate);
        } catch (err) {
          // Candidates for an offer we ignored are expected to fail; anything else is real.
          if (!this.ignoreOffer) throw err;
          this.onEvent({ kind: "candidate-dropped" });
        }
      }
    } catch (err) {
      this.onEvent({ kind: "error", detail: String(err) });
    }
  }
}
