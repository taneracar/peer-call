import { ROOM_PATTERN, type ServerMessage, type SignalPayload } from "../shared/protocol.ts";

/** Anything that can receive a server message: a WebSocket in production, an array in tests. */
export interface Conn {
  send(msg: ServerMessage): void;
}

interface Member {
  id: string;
  name: string;
  sessionId: string;
  polite: boolean;
  conn: Conn | null; // null while disconnected inside the grace window
  disconnectedAt: number | null;
}

export interface RegistryOptions {
  /** How long a dropped socket keeps its seat, so a quick reconnect does not end the call. */
  graceMs: number;
  newId?: () => string;
}

/**
 * Two-person rooms. Pure state: no sockets, no timers. The caller passes `now`
 * into disconnect/sweep, which keeps the grace-period logic testable.
 */
export class RoomRegistry {
  private rooms = new Map<string, Member[]>();
  private byConn = new Map<Conn, { room: string; member: Member }>();
  private counter = 0;
  private readonly graceMs: number;
  private readonly newId: () => string;
  /** Signals dropped because the peer was missing or mid-reconnect. Exposed for tests and logs. */
  dropped = 0;

  constructor(opts: RegistryOptions) {
    this.graceMs = opts.graceMs;
    this.newId = opts.newId ?? (() => `p${++this.counter}`);
  }

  join(conn: Conn, roomId: string, rawName: string, sessionId: string): void {
    if (this.byConn.has(conn)) this.leave(conn);
    if (!ROOM_PATTERN.test(roomId)) return conn.send({ type: "error", code: "bad-room" });
    const name = rawName.trim();
    if (name.length < 1 || name.length > 32) return conn.send({ type: "error", code: "bad-name" });

    const members = this.rooms.get(roomId) ?? [];

    // Resume: same browser session coming back after a signaling drop.
    const existing = members.find((m) => m.sessionId === sessionId);
    if (existing) {
      if (existing.conn) this.byConn.delete(existing.conn);
      existing.conn = conn;
      existing.disconnectedAt = null;
      this.byConn.set(conn, { room: roomId, member: existing });
      const other = members.find((m) => m !== existing) ?? null;
      conn.send({
        type: "joined",
        self: existing.id,
        polite: existing.polite,
        peer: other ? { id: other.id, name: other.name } : null,
        resumed: true,
      });
      return;
    }

    if (members.length >= 2) return conn.send({ type: "error", code: "room-full" });

    const other = members[0] ?? null;
    // Perfect negotiation needs exactly one polite side. A newcomer takes the
    // opposite role of whoever is already there, so roles stay distinct even
    // after the original first joiner leaves.
    const member: Member = {
      id: this.newId(),
      name,
      sessionId,
      polite: other ? !other.polite : false,
      conn,
      disconnectedAt: null,
    };
    members.push(member);
    this.rooms.set(roomId, members);
    this.byConn.set(conn, { room: roomId, member });

    conn.send({
      type: "joined",
      self: member.id,
      polite: member.polite,
      peer: other ? { id: other.id, name: other.name } : null,
      resumed: false,
    });
    other?.conn?.send({ type: "peer-joined", peer: { id: member.id, name: member.name } });
  }

  signal(conn: Conn, data: SignalPayload): void {
    const entry = this.byConn.get(conn);
    if (!entry) return conn.send({ type: "error", code: "not-in-room" });
    const peer = this.rooms.get(entry.room)?.find((m) => m !== entry.member);
    if (!peer?.conn) {
      this.dropped++;
      return;
    }
    peer.conn.send({ type: "signal", from: entry.member.id, data });
  }

  /** Explicit hang-up: the seat is freed at once. */
  leave(conn: Conn): void {
    const entry = this.byConn.get(conn);
    if (!entry) return;
    this.byConn.delete(conn);
    this.remove(entry.room, entry.member);
  }

  /** Socket closed without a leave: keep the seat for graceMs. */
  disconnect(conn: Conn, now: number): void {
    const entry = this.byConn.get(conn);
    if (!entry) return;
    this.byConn.delete(conn);
    if (entry.member.conn === conn) {
      entry.member.conn = null;
      entry.member.disconnectedAt = now;
    }
  }

  /** Free seats whose grace window has passed. Call periodically. */
  sweep(now: number): void {
    for (const [roomId, members] of this.rooms) {
      for (const m of members) {
        if (m.disconnectedAt !== null && now - m.disconnectedAt >= this.graceMs) this.remove(roomId, m);
      }
    }
  }

  roomSize(roomId: string): number {
    return this.rooms.get(roomId)?.length ?? 0;
  }

  private remove(roomId: string, member: Member): void {
    const members = this.rooms.get(roomId);
    if (!members) return;
    const rest = members.filter((m) => m !== member);
    if (rest.length === 0) this.rooms.delete(roomId);
    else this.rooms.set(roomId, rest);
    for (const m of rest) m.conn?.send({ type: "peer-left", peerId: member.id });
  }
}
