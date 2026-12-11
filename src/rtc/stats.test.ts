import { describe, expect, it } from "vitest";
import { grade, summarize, toSnapshot, type StatsSnapshot } from "./stats.ts";

// Shaped like the entries of a Chromium RTCStatsReport (fields trimmed).
function report(over: { videoBytes: number; audioBytes: number; packets: number; lost: number; rtt?: number }) {
  return new Map<string, Record<string, unknown> & { id: string; type: string }>([
    ["IV", { id: "IV", type: "inbound-rtp", kind: "video", bytesReceived: over.videoBytes, packetsReceived: over.packets, packetsLost: over.lost, framesPerSecond: 30, frameWidth: 640, frameHeight: 360 }],
    ["IA", { id: "IA", type: "inbound-rtp", kind: "audio", bytesReceived: over.audioBytes, packetsReceived: 0, packetsLost: 0, jitter: 0.004 }],
    ["CP1", { id: "CP1", type: "candidate-pair", nominated: true, state: "succeeded", currentRoundTripTime: over.rtt ?? 0.012, localCandidateId: "L1", remoteCandidateId: "R1" }],
    ["CP2", { id: "CP2", type: "candidate-pair", nominated: false, state: "waiting", currentRoundTripTime: 9, localCandidateId: "L2", remoteCandidateId: "R1" }],
    ["L1", { id: "L1", type: "local-candidate", candidateType: "host" }],
    ["L2", { id: "L2", type: "local-candidate", candidateType: "relay" }],
    ["R1", { id: "R1", type: "remote-candidate", candidateType: "srflx" }],
    ["OUT", { id: "OUT", type: "outbound-rtp", kind: "video", bytesSent: 999999 }],
  ]);
}

describe("toSnapshot", () => {
  it("reads inbound media and the nominated candidate pair only", () => {
    const s = toSnapshot(report({ videoBytes: 1000, audioBytes: 200, packets: 50, lost: 2 }), 1000);
    expect(s).toEqual({
      timestamp: 1000,
      videoBytesReceived: 1000,
      audioBytesReceived: 200,
      packetsReceived: 50,
      packetsLost: 2,
      framesPerSecond: 30,
      frameWidth: 640,
      frameHeight: 360,
      jitterMs: 4,
      rttMs: 12,
      localCandidateType: "host",
      remoteCandidateType: "srflx",
    });
  });

  it("accepts a plain array of stats and tolerates missing fields", () => {
    const s = toSnapshot([{ id: "x", type: "inbound-rtp", kind: "video" }], 0);
    expect(s.videoBytesReceived).toBe(0);
    expect(s.rttMs).toBeNull();
  });
});

describe("summarize", () => {
  const at = (t: number, o: Parameters<typeof report>[0]): StatsSnapshot => toSnapshot(report(o), t);

  it("needs two samples for a bitrate", () => {
    expect(summarize(null, at(0, { videoBytes: 5000, audioBytes: 0, packets: 10, lost: 0 })).kbpsIn).toBe(0);
  });

  it("computes kbps and loss over the interval, not since the call began", () => {
    const a = at(1000, { videoBytes: 100_000, audioBytes: 10_000, packets: 1000, lost: 100 });
    const b = at(2000, { videoBytes: 162_500, audioBytes: 10_000, packets: 1098, lost: 102 });
    const s = summarize(a, b);
    expect(s.kbpsIn).toBe(500); // 62 500 bytes in 1 s = 500 kbps
    expect(s.lossPercent).toBe(2); // 2 lost of 100 sent in the interval, not 102 of 1200
    expect(s.resolution).toBe("640×360");
    expect(s.route).toBe("host → srflx");
  });

  it("treats counters that went backwards (renegotiation) as no data", () => {
    const a = at(1000, { videoBytes: 900_000, audioBytes: 0, packets: 5000, lost: 50 });
    const b = at(2000, { videoBytes: 1000, audioBytes: 0, packets: 10, lost: 0 });
    const s = summarize(a, b);
    expect(s.kbpsIn).toBe(0);
    expect(s.lossPercent).toBe(0);
  });
});

describe("grade", () => {
  it.each([
    [{ rttMs: null, lossPercent: 0, jitterMs: null }, "unknown"],
    [{ rttMs: 40, lossPercent: 0.5, jitterMs: 5 }, "good"],
    [{ rttMs: 200, lossPercent: 0, jitterMs: 5 }, "fair"],
    [{ rttMs: 40, lossPercent: 3, jitterMs: 5 }, "fair"],
    [{ rttMs: 40, lossPercent: 0, jitterMs: 50 }, "fair"],
    [{ rttMs: 500, lossPercent: 0, jitterMs: 5 }, "poor"],
    [{ rttMs: 40, lossPercent: 10, jitterMs: 5 }, "poor"],
  ] as const)("%o → %s", (input, expected) => {
    expect(grade(input)).toBe(expected);
  });
});
