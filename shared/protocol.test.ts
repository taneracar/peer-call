import { describe, expect, it } from "vitest";
import { MAX_MESSAGE_BYTES, parseClientMessage } from "./protocol.ts";

describe("parseClientMessage", () => {
  it("accepts the three client message types", () => {
    expect(parseClientMessage('{"type":"join","room":"r-1","name":"Ada","sessionId":"abcdefgh"}')).toEqual({
      type: "join",
      room: "r-1",
      name: "Ada",
      sessionId: "abcdefgh",
    });
    expect(parseClientMessage('{"type":"leave"}')).toEqual({ type: "leave" });
    const cand = { kind: "candidate", candidate: { candidate: "candidate:1 1 udp 1 1.2.3.4 5 typ host", sdpMid: "0" } };
    expect(parseClientMessage(JSON.stringify({ type: "signal", data: cand }))).toEqual({ type: "signal", data: cand });
    expect(parseClientMessage('{"type":"signal","data":{"kind":"candidate","candidate":null}}')).not.toBeNull();
  });

  it.each([
    ["not json", "{"],
    ["an array", "[]"],
    ["an unknown type", '{"type":"shout"}'],
    ["a join without a session id", '{"type":"join","room":"r-1","name":"Ada"}'],
    ["a short session id", '{"type":"join","room":"r-1","name":"Ada","sessionId":"abc"}'],
    ["a description with an unknown type", '{"type":"signal","data":{"kind":"description","description":{"type":"hello"}}}'],
    ["a candidate without a string", '{"type":"signal","data":{"kind":"candidate","candidate":{"candidate":5}}}'],
    ["an unknown signal kind", '{"type":"signal","data":{"kind":"sdp"}}'],
  ])("rejects %s", (_, raw) => {
    expect(parseClientMessage(raw)).toBeNull();
  });

  it("rejects frames over the size cap before parsing", () => {
    const big = JSON.stringify({ type: "signal", data: { kind: "description", description: { type: "offer", sdp: "x".repeat(MAX_MESSAGE_BYTES) } } });
    expect(parseClientMessage(big)).toBeNull();
  });
});
