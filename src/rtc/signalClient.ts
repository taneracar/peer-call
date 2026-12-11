import type { ClientMessage, ServerMessage } from "../../shared/protocol.ts";

export type SignalStatus = "connecting" | "online" | "offline";

export interface SignalClientOptions {
  url: string;
  room: string;
  name: string;
  sessionId: string;
  onMessage: (msg: ServerMessage) => void;
  onStatus: (status: SignalStatus, attempt: number) => void;
  /** Injected for tests. */
  WebSocketImpl?: typeof WebSocket;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  random?: () => number;
}

/** 250 ms, 500 ms, 1 s, 2 s, then 4 s forever, each with up to 20% jitter. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(4000, 250 * 2 ** attempt);
  return Math.round(base * (1 + 0.2 * random()));
}

/**
 * A signaling socket that rejoins by itself. The same sessionId is sent on every
 * join, so the server treats a reconnect as a resume and the peer never sees us
 * leave. Media keeps flowing peer to peer while this socket is down.
 */
export class SignalClient {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private timer: unknown = null;
  private closed = false;
  private readonly o: Required<SignalClientOptions>;

  constructor(opts: SignalClientOptions) {
    this.o = {
      WebSocketImpl: WebSocket,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
      random: Math.random,
      ...opts,
    };
  }

  connect(): void {
    if (this.closed) return;
    this.o.onStatus("connecting", this.attempt);
    const ws = new this.o.WebSocketImpl(this.o.url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.o.onStatus("online", 0);
      this.send({ type: "join", room: this.o.room, name: this.o.name, sessionId: this.o.sessionId });
    };
    ws.onmessage = (e) => {
      try {
        this.o.onMessage(JSON.parse(String(e.data)) as ServerMessage);
      } catch {
        // A frame we cannot parse is ignored; the server never sends one on purpose.
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closed) return;
      this.o.onStatus("offline", this.attempt);
      const delay = backoffMs(this.attempt, this.o.random);
      this.attempt++;
      this.timer = this.o.setTimer(() => this.connect(), delay);
    };
  }

  send(msg: ClientMessage): boolean {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** Fault lab: kill the socket as a network drop would. Reconnect logic takes over. */
  drop(): void {
    this.ws?.close();
  }

  /** Hang up for good. */
  close(): void {
    this.closed = true;
    if (this.timer !== null) this.o.clearTimer(this.timer);
    this.send({ type: "leave" });
    this.ws?.close();
    this.ws = null;
  }
}
