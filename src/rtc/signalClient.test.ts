import { describe, expect, it } from "vitest";
import type { ServerMessage } from "../../shared/protocol.ts";
import { SignalClient, backoffMs, type SignalStatus } from "./signalClient.ts";

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  receive(m: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

function make() {
  FakeSocket.all = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const statuses: SignalStatus[] = [];
  const messages: ServerMessage[] = [];
  const client = new SignalClient({
    url: "ws://test/signal",
    room: "room-1",
    name: "Ada",
    sessionId: "session-1234",
    onMessage: (m) => messages.push(m),
    onStatus: (s) => statuses.push(s),
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => timers.splice(0),
    random: () => 0,
  });
  return { client, timers, statuses, messages };
}

describe("backoffMs", () => {
  it("doubles from 250 ms and caps at 4 s, plus up to 20% jitter", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map((a) => backoffMs(a, () => 0))).toEqual([250, 500, 1000, 2000, 4000, 4000, 4000]);
    expect(backoffMs(0, () => 1)).toBe(300);
  });
});

describe("SignalClient", () => {
  it("joins on open and hands server messages on", () => {
    const { client, statuses, messages } = make();
    client.connect();
    FakeSocket.all[0]!.open();
    expect(FakeSocket.all[0]!.sent).toEqual([{ type: "join", room: "room-1", name: "Ada", sessionId: "session-1234" }]);
    FakeSocket.all[0]!.receive({ type: "peer-left", peerId: "p2" });
    expect(messages).toEqual([{ type: "peer-left", peerId: "p2" }]);
    expect(statuses).toEqual(["connecting", "online"]);
  });

  it("reconnects with backoff and rejoins with the same session id", () => {
    const { client, timers, statuses } = make();
    client.connect();
    FakeSocket.all[0]!.open();
    FakeSocket.all[0]!.close();
    expect(statuses.at(-1)).toBe("offline");
    expect(timers.map((t) => t.ms)).toEqual([250]);

    timers.shift()!.fn();
    FakeSocket.all[1]!.close(); // fails again before opening
    expect(timers.map((t) => t.ms)).toEqual([500]);
    timers.shift()!.fn();
    FakeSocket.all[2]!.open();
    expect(FakeSocket.all[2]!.sent[0]).toMatchObject({ type: "join", sessionId: "session-1234" });

    // A successful open resets the backoff.
    FakeSocket.all[2]!.close();
    expect(timers.map((t) => t.ms)).toEqual([250]);
  });

  it("does not send while the socket is down", () => {
    const { client } = make();
    client.connect();
    expect(client.send({ type: "leave" })).toBe(false);
  });

  it("sends leave on hang-up and stops reconnecting", () => {
    const { client, timers } = make();
    client.connect();
    const ws = FakeSocket.all[0]!;
    ws.open();
    client.close();
    expect(ws.sent.at(-1)).toEqual({ type: "leave" });
    expect(timers).toHaveLength(0);
    expect(FakeSocket.all).toHaveLength(1);
  });
});
