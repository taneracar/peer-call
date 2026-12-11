import { createActor } from "xstate";
import type { ServerMessage } from "../../shared/protocol.ts";
import { PerfectNegotiator, type NegotiationEvent } from "../rtc/negotiator.ts";
import { SignalClient } from "../rtc/signalClient.ts";
import { summarize, toSnapshot, type StatsSnapshot } from "../rtc/stats.ts";
import {
  $cam,
  $localStream,
  $mic,
  $negotiation,
  $remoteMedia,
  $remoteStream,
  $role,
  $signal,
  $stats,
  addChat,
  log,
} from "../state/stores.ts";
import { callMachine } from "./machine.ts";

type ChannelMessage = { t: "chat"; text: string } | { t: "media"; mic: boolean; cam: boolean };

export interface SessionOptions {
  room: string;
  name: string;
  signalUrl: string;
  iceServers?: RTCIceServer[];
  getMedia?: () => Promise<MediaStream>;
}

const NEGOTIATION_LOG: Record<NegotiationEvent["kind"], string> = {
  "offer-sent": "sent offer",
  "offer-skipped": "skipped offer: negotiation already in progress",
  "answer-sent": "sent answer",
  "offer-ignored": "glare: ignored their offer (impolite side)",
  rollback: "glare: rolled back our offer (polite side)",
  "candidate-dropped": "dropped a candidate for an ignored offer",
  error: "negotiation error",
};

/**
 * One call from join to hang-up. Owns the media, the signaling socket and the
 * current RTCPeerConnection; reports facts to the XState actor and the stores.
 */
export class CallSession {
  readonly actor = createActor(callMachine);
  private readonly signal: SignalClient;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private negotiator: PerfectNegotiator | null = null;
  private polite = false;
  /** Peer joined after us: we answer their first offer instead of racing them with ours. */
  private awaitingOffer = false;
  private local: MediaStream | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSnap: StatsSnapshot | null = null;
  private readonly opts: SessionOptions;

  constructor(opts: SessionOptions) {
    this.opts = opts;
    this.actor.start();
    this.signal = new SignalClient({
      url: opts.signalUrl,
      room: opts.room,
      name: opts.name,
      sessionId: crypto.randomUUID(),
      onMessage: (m) => this.onServer(m),
      onStatus: (s, attempt) => {
        $signal.set(s);
        if (s === "offline") log(`signaling lost, retry ${attempt + 1}`);
      },
    });
  }

  async start(): Promise<void> {
    this.actor.send({ type: "START" });
    try {
      const getMedia =
        this.opts.getMedia ??
        (() => navigator.mediaDevices.getUserMedia({ audio: true, video: { width: 640, height: 360 } }));
      this.local = await getMedia();
      $localStream.set(this.local);
      this.actor.send({ type: "MEDIA_READY" });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      const reason =
        name === "NotAllowedError"
          ? "Camera and microphone access was blocked. Allow it in the address bar and try again."
          : name === "NotFoundError"
            ? "No camera or microphone was found."
            : `Could not start media: ${String(err)}`;
      this.actor.send({ type: "MEDIA_DENIED", reason });
      return;
    }
    this.signal.connect();
  }

  private onServer(msg: ServerMessage): void {
    switch (msg.type) {
      case "joined":
        this.polite = msg.polite;
        $role.set(msg.polite ? "polite" : "impolite");
        if (msg.resumed) {
          log("signaling resumed; call kept its seat");
          if (msg.peer && !this.pc) {
            this.actor.send({ type: "PEER_JOINED", peerName: msg.peer.name });
            this.createPeer();
          } else if (!msg.peer && this.pc) {
            this.teardownPeer();
            this.actor.send({ type: "PEER_LEFT" });
          }
          return;
        }
        log(`joined as ${this.polite ? "polite" : "impolite"} peer`);
        this.actor.send({ type: "JOINED", hasPeer: msg.peer !== null, peerName: msg.peer?.name ?? null });
        if (msg.peer) this.createPeer();
        return;
      case "peer-joined":
        log(`${msg.peer.name} joined; waiting for their offer`);
        this.teardownPeer();
        this.actor.send({ type: "PEER_JOINED", peerName: msg.peer.name });
        this.awaitingOffer = true;
        return;
      case "peer-left":
        log("peer left");
        this.teardownPeer();
        this.actor.send({ type: "PEER_LEFT" });
        return;
      case "signal":
        if (!this.pc && this.awaitingOffer && msg.data.kind === "description" && msg.data.description.type === "offer") {
          this.createPeer({ mediaAfterOffer: true });
        }
        void this.negotiator?.handle(msg.data);
        return;
      case "error":
        log(`server error: ${msg.code}`);
        if (msg.code === "room-full") {
          this.actor.send({ type: "ROOM_FULL" });
          this.signal.close();
          this.stopLocal();
        }
        return;
    }
  }

  /**
   * mediaAfterOffer: add tracks and the data channel only once the first remote
   * offer is applied. Both sides offering at the very first negotiation is legal
   * under perfect negotiation, but Chromium was seen to stall ICE gathering on
   * the polite side when its rollback lands while its first setLocalDescription
   * is still running. Letting the newcomer offer first avoids that race; later
   * glare (ICE restarts, renegotiation) still goes through the collision rules.
   */
  private createPeer({ mediaAfterOffer = false } = {}): void {
    this.awaitingOffer = false;
    const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers ?? [] });
    this.pc = pc;
    this.negotiator = new PerfectNegotiator(
      pc,
      this.polite,
      (data) => this.signal.send({ type: "signal", data }),
      (e) => {
        log(NEGOTIATION_LOG[e.kind] + (e.detail ? `: ${e.detail}` : ""));
        this.publishCounts();
      },
    );

    const addMedia = () => {
      // Negotiated channel with a fixed id: both sides open it, nobody waits on ondatachannel.
      const dc = pc.createDataChannel("chat", { negotiated: true, id: 0 });
      this.dc = dc;
      dc.onopen = () => this.sendMediaState();
      dc.onmessage = (e) => this.onChannel(String(e.data));
      // After a remote offer, addTrack reuses the offered transceivers, so the answer is sendrecv.
      for (const track of this.local?.getTracks() ?? []) pc.addTrack(track, this.local!);
    };
    if (mediaAfterOffer) {
      this.negotiator.beforeAnswer = () => {
        this.negotiator!.beforeAnswer = null;
        addMedia();
      };
    } else {
      addMedia();
    }

    const remote = new MediaStream();
    $remoteStream.set(remote);
    pc.ontrack = (e) => {
      remote.addTrack(e.track);
      // A new object so subscribers re-render and re-attach srcObject.
      $remoteStream.set(new MediaStream(remote.getTracks()));
    };

    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const state = pc.iceConnectionState;
      log(`ice: ${state}`);
      this.actor.send({ type: "ICE", state });
      if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
      if (state === "failed") this.restartIce("ice failed");
      if (state === "disconnected") {
        // Disconnected often heals by itself; give it two seconds before restarting.
        this.disconnectTimer = setTimeout(() => {
          if (this.pc === pc && pc.iceConnectionState === "disconnected") this.restartIce("still disconnected");
        }, 2000);
      }
    };

    this.lastSnap = null;
    this.statsTimer = setInterval(() => void this.pollStats(pc), 1000);
  }

  private async pollStats(pc: RTCPeerConnection): Promise<void> {
    if (this.pc !== pc) return;
    const report = await pc.getStats();
    const snap = toSnapshot(report as unknown as Iterable<[string, never]>, performance.now());
    $stats.set(summarize(this.lastSnap, snap));
    this.lastSnap = snap;
  }

  private onChannel(raw: string): void {
    let msg: ChannelMessage;
    try {
      msg = JSON.parse(raw) as ChannelMessage;
    } catch {
      return;
    }
    if (msg.t === "chat" && typeof msg.text === "string") addChat("peer", msg.text.slice(0, 500));
    if (msg.t === "media") $remoteMedia.set({ mic: !!msg.mic, cam: !!msg.cam });
  }

  private sendChannel(msg: ChannelMessage): boolean {
    if (this.dc?.readyState !== "open") return false;
    this.dc.send(JSON.stringify(msg));
    return true;
  }

  private sendMediaState(): void {
    this.sendChannel({ t: "media", mic: $mic.get(), cam: $cam.get() });
  }

  private publishCounts(): void {
    if (!this.negotiator) return;
    $negotiation.set({ ...$negotiation.get(), ...this.negotiator.counts });
  }

  private teardownPeer(): void {
    if (this.statsTimer) clearInterval(this.statsTimer);
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
    this.statsTimer = null;
    this.dc?.close();
    this.pc?.close();
    this.pc = null;
    this.dc = null;
    this.negotiator = null;
    this.awaitingOffer = false;
    $remoteStream.set(null);
    $stats.set(null);
    $remoteMedia.set({ mic: true, cam: true });
  }

  private stopLocal(): void {
    for (const t of this.local?.getTracks() ?? []) t.stop();
    this.local = null;
    $localStream.set(null);
  }

  // ---- controls -------------------------------------------------------------

  toggleMic(): void {
    const on = !$mic.get();
    for (const t of this.local?.getAudioTracks() ?? []) t.enabled = on;
    $mic.set(on);
    this.sendMediaState();
  }

  toggleCam(): void {
    const on = !$cam.get();
    // enabled=false sends black frames without renegotiating; the peer is told over the data channel.
    for (const t of this.local?.getVideoTracks() ?? []) t.enabled = on;
    $cam.set(on);
    this.sendMediaState();
  }

  sendChat(text: string): boolean {
    const clean = text.trim().slice(0, 500);
    if (!clean) return false;
    if (!this.sendChannel({ t: "chat", text: clean })) return false;
    addChat("me", clean);
    return true;
  }

  hangUp(): void {
    this.signal.close();
    this.teardownPeer();
    this.stopLocal();
    this.actor.send({ type: "HANG_UP" });
    log("hung up");
  }

  // ---- fault lab --------------------------------------------------------------

  restartIce(reason = "manual"): void {
    if (!this.pc) return;
    log(`ice restart (${reason})`);
    $negotiation.set({ ...$negotiation.get(), iceRestarts: $negotiation.get().iceRestarts + 1 });
    this.pc.restartIce();
  }

  dropSignaling(): void {
    log("fault lab: dropping signaling socket");
    this.signal.drop();
  }

  renegotiate(): void {
    void this.negotiator?.makeOffer();
  }

  /** Read-only view for end-to-end tests. */
  debug() {
    return {
      phase: this.actor.getSnapshot().value,
      ice: this.pc?.iceConnectionState ?? null,
      signalingState: this.pc?.signalingState ?? null,
      polite: this.polite,
      counts: $negotiation.get(),
    };
  }
}
