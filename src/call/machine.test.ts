import { describe, expect, it } from "vitest";
import { createActor } from "xstate";
import { callMachine, type CallEvent } from "./machine.ts";

function run(...events: CallEvent[]) {
  const actor = createActor(callMachine).start();
  for (const e of events) actor.send(e);
  return actor.getSnapshot();
}

const toWaiting: CallEvent[] = [{ type: "START" }, { type: "MEDIA_READY" }, { type: "JOINED", hasPeer: false, peerName: null }];
const toConnected: CallEvent[] = [...toWaiting, { type: "PEER_JOINED", peerName: "Grace" }, { type: "ICE", state: "connected" }];

describe("callMachine", () => {
  it("waits alone, then connects when a peer arrives and ICE comes up", () => {
    expect(run(...toWaiting).value).toBe("waiting");
    const s = run(...toConnected);
    expect(s.value).toBe("connected");
    expect(s.context.peerName).toBe("Grace");
  });

  it("goes straight to connecting when someone is already in the room", () => {
    const s = run({ type: "START" }, { type: "MEDIA_READY" }, { type: "JOINED", hasPeer: true, peerName: "Ada" });
    expect(s.value).toBe("connecting");
    expect(s.context.peerName).toBe("Ada");
  });

  it("does not count checking as connected", () => {
    expect(run(...toWaiting, { type: "PEER_JOINED", peerName: "G" }, { type: "ICE", state: "checking" }).value).toBe("connecting");
  });

  it("moves to reconnecting on disconnected/failed and back on recovery, counting each drop", () => {
    let s = run(...toConnected, { type: "ICE", state: "disconnected" });
    expect(s.value).toBe("reconnecting");
    s = run(...toConnected, { type: "ICE", state: "failed" }, { type: "ICE", state: "completed" }, { type: "ICE", state: "disconnected" });
    expect(s.value).toBe("reconnecting");
    expect(s.context.iceRestarts).toBe(2);
  });

  it("returns to waiting and forgets the peer when they leave, from any live state", () => {
    for (const extra of [[], [{ type: "ICE", state: "failed" }]] as CallEvent[][]) {
      const s = run(...toConnected, ...extra, { type: "PEER_LEFT" });
      expect(s.value).toBe("waiting");
      expect(s.context.peerName).toBeNull();
    }
  });

  it("fails with a reason when media is denied or the room is full, and can retry", () => {
    const denied = run({ type: "START" }, { type: "MEDIA_DENIED", reason: "blocked" });
    expect(denied.value).toBe("failed");
    expect(denied.context.error).toBe("blocked");
    const full = run({ type: "START" }, { type: "MEDIA_READY" }, { type: "ROOM_FULL" });
    expect(full.context.error).toMatch(/two people/);
    expect(run({ type: "START" }, { type: "MEDIA_DENIED", reason: "x" }, { type: "START" }).context.error).toBeNull();
  });

  it("ends from any state on hang-up", () => {
    expect(run({ type: "HANG_UP" }).status).toBe("done");
    expect(run(...toConnected, { type: "HANG_UP" }).value).toBe("ended");
  });
});
