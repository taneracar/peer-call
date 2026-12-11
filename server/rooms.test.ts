import { describe, expect, it } from "vitest";
import type { ServerMessage } from "../shared/protocol.ts";
import { RoomRegistry, type Conn } from "./rooms.ts";

function conn(): Conn & { inbox: ServerMessage[]; last(): ServerMessage | undefined } {
  const inbox: ServerMessage[] = [];
  return { inbox, send: (m) => inbox.push(m), last: () => inbox.at(-1) };
}

const offer = { kind: "description", description: { type: "offer", sdp: "v=0" } } as const;

describe("RoomRegistry", () => {
  it("gives the first joiner the impolite role and the second the polite one", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const a = conn();
    const b = conn();
    r.join(a, "room-1", "Ada", "session-a1");
    r.join(b, "room-1", "Grace", "session-b1");
    expect(a.inbox[0]).toEqual({ type: "joined", self: "p1", polite: false, peer: null, resumed: false });
    expect(b.inbox[0]).toEqual({ type: "joined", self: "p2", polite: true, peer: { id: "p1", name: "Ada" }, resumed: false });
    expect(a.last()).toEqual({ type: "peer-joined", peer: { id: "p2", name: "Grace" } });
  });

  it("turns a third person away", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    r.join(conn(), "room-1", "Ada", "session-a1");
    r.join(conn(), "room-1", "Grace", "session-b1");
    const c = conn();
    r.join(c, "room-1", "Linus", "session-c1");
    expect(c.inbox).toEqual([{ type: "error", code: "room-full" }]);
    expect(r.roomSize("room-1")).toBe(2);
  });

  it("relays signals only to the other person in the same room", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const [a, b, x] = [conn(), conn(), conn()];
    r.join(a, "room-1", "Ada", "session-a1");
    r.join(b, "room-1", "Grace", "session-b1");
    r.join(x, "room-2", "Other", "session-x1");
    r.signal(a, offer);
    expect(b.last()).toEqual({ type: "signal", from: "p1", data: offer });
    expect(x.inbox).toHaveLength(1); // only its own joined
    expect(a.inbox.filter((m) => m.type === "signal")).toHaveLength(0);
  });

  it("rejects signals from a socket that never joined, and counts signals with no one to receive them", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const stray = conn();
    r.signal(stray, offer);
    expect(stray.last()).toEqual({ type: "error", code: "not-in-room" });
    const a = conn();
    r.join(a, "room-1", "Ada", "session-a1");
    r.signal(a, offer);
    expect(r.dropped).toBe(1);
  });

  it("frees the seat at once on leave and tells the peer", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const [a, b] = [conn(), conn()];
    r.join(a, "room-1", "Ada", "session-a1");
    r.join(b, "room-1", "Grace", "session-b1");
    r.leave(b);
    expect(a.last()).toEqual({ type: "peer-left", peerId: "p2" });
    expect(r.roomSize("room-1")).toBe(1);
  });

  it("gives a newcomer the role opposite to whoever stayed", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const [a, b, c] = [conn(), conn(), conn()];
    r.join(a, "room-1", "Ada", "session-a1"); // impolite
    r.join(b, "room-1", "Grace", "session-b1"); // polite
    r.leave(a); // the impolite one leaves; Grace (polite) stays
    r.join(c, "room-1", "Linus", "session-c1");
    expect(c.inbox[0]).toMatchObject({ type: "joined", polite: false });
  });

  it("keeps the seat through a short socket drop and resumes without telling the peer", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const [a, b] = [conn(), conn()];
    r.join(a, "room-1", "Ada", "session-a1");
    r.join(b, "room-1", "Grace", "session-b1");
    r.disconnect(a, 1000);
    r.sweep(5999);
    expect(b.inbox.some((m) => m.type === "peer-left")).toBe(false);

    const a2 = conn();
    r.join(a2, "room-1", "Ada", "session-a1");
    expect(a2.inbox[0]).toEqual({ type: "joined", self: "p1", polite: false, peer: { id: "p2", name: "Grace" }, resumed: true });
    r.sweep(60_000);
    expect(b.inbox.some((m) => m.type === "peer-left")).toBe(false);

    // Signals flow both ways on the new socket.
    r.signal(b, offer);
    expect(a2.last()).toMatchObject({ type: "signal", from: "p2" });
  });

  it("drops signals for a peer that is mid-reconnect instead of queueing them", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const [a, b] = [conn(), conn()];
    r.join(a, "room-1", "Ada", "session-a1");
    r.join(b, "room-1", "Grace", "session-b1");
    r.disconnect(a, 0);
    r.signal(b, offer);
    expect(r.dropped).toBe(1);
  });

  it("frees the seat once the grace window passes", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const [a, b] = [conn(), conn()];
    r.join(a, "room-1", "Ada", "session-a1");
    r.join(b, "room-1", "Grace", "session-b1");
    r.disconnect(a, 1000);
    r.sweep(6000);
    expect(b.last()).toEqual({ type: "peer-left", peerId: "p1" });
    expect(r.roomSize("room-1")).toBe(1);
  });

  it("deletes a room when the last person leaves", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const a = conn();
    r.join(a, "room-1", "Ada", "session-a1");
    r.leave(a);
    expect(r.roomSize("room-1")).toBe(0);
  });

  it("validates room ids and names", () => {
    const r = new RoomRegistry({ graceMs: 5000 });
    const a = conn();
    r.join(a, "Bad Room!", "Ada", "session-a1");
    r.join(a, "ok-room", "   ", "session-a1");
    r.join(a, "ok-room", "x".repeat(33), "session-a1");
    expect(a.inbox).toEqual([
      { type: "error", code: "bad-room" },
      { type: "error", code: "bad-name" },
      { type: "error", code: "bad-name" },
    ]);
  });
});
