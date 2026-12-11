// Turns raw getStats() output into the handful of numbers a person can act on.
// Everything here is pure so it can be tested with plain objects.

export interface StatsSnapshot {
  timestamp: number;
  videoBytesReceived: number;
  audioBytesReceived: number;
  packetsReceived: number;
  packetsLost: number;
  framesPerSecond: number | null;
  frameWidth: number | null;
  frameHeight: number | null;
  jitterMs: number | null;
  rttMs: number | null;
  localCandidateType: string | null;
  remoteCandidateType: string | null;
}

export type Quality = "good" | "fair" | "poor" | "unknown";

export interface CallStats {
  kbpsIn: number;
  lossPercent: number;
  rttMs: number | null;
  jitterMs: number | null;
  fps: number | null;
  resolution: string | null;
  route: string | null;
  quality: Quality;
}

type Stat = Record<string, unknown> & { id: string; type: string; timestamp?: number };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Accepts anything iterable as [id, stat] pairs or as stats, which covers RTCStatsReport and arrays. */
export function toSnapshot(report: Iterable<Stat> | Iterable<[string, Stat]>, now: number): StatsSnapshot {
  const byId = new Map<string, Stat>();
  for (const entry of report as Iterable<Stat | [string, Stat]>) {
    const s = Array.isArray(entry) ? entry[1] : entry;
    byId.set(s.id, s);
  }
  const snap: StatsSnapshot = {
    timestamp: now,
    videoBytesReceived: 0,
    audioBytesReceived: 0,
    packetsReceived: 0,
    packetsLost: 0,
    framesPerSecond: null,
    frameWidth: null,
    frameHeight: null,
    jitterMs: null,
    rttMs: null,
    localCandidateType: null,
    remoteCandidateType: null,
  };
  for (const s of byId.values()) {
    if (s.type === "inbound-rtp") {
      const bytes = num(s.bytesReceived) ?? 0;
      snap.packetsReceived += num(s.packetsReceived) ?? 0;
      snap.packetsLost += Math.max(0, num(s.packetsLost) ?? 0);
      if (s.kind === "video") {
        snap.videoBytesReceived += bytes;
        snap.framesPerSecond = num(s.framesPerSecond);
        snap.frameWidth = num(s.frameWidth);
        snap.frameHeight = num(s.frameHeight);
      } else if (s.kind === "audio") {
        snap.audioBytesReceived += bytes;
        const j = num(s.jitter);
        if (j !== null) snap.jitterMs = Math.round(j * 1000);
      }
    }
    // The pair actually carrying media is the nominated, succeeded one.
    if (s.type === "candidate-pair" && s.nominated === true && s.state === "succeeded") {
      const rtt = num(s.currentRoundTripTime);
      if (rtt !== null) snap.rttMs = Math.round(rtt * 1000);
      const local = byId.get(str(s.localCandidateId) ?? "");
      const remote = byId.get(str(s.remoteCandidateId) ?? "");
      snap.localCandidateType = str(local?.candidateType);
      snap.remoteCandidateType = str(remote?.candidateType);
    }
  }
  return snap;
}

/** Thresholds loosely follow ITU-T G.114 (delay) and common WebRTC guidance for loss. */
export function grade(s: { rttMs: number | null; lossPercent: number; jitterMs: number | null }): Quality {
  if (s.rttMs === null) return "unknown";
  if (s.rttMs > 400 || s.lossPercent > 8 || (s.jitterMs ?? 0) > 80) return "poor";
  if (s.rttMs > 150 || s.lossPercent > 2 || (s.jitterMs ?? 0) > 30) return "fair";
  return "good";
}

/** Rates need two samples; the first sample alone gives counts but no bitrate. */
export function summarize(prev: StatsSnapshot | null, cur: StatsSnapshot): CallStats {
  let kbpsIn = 0;
  let lossPercent = 0;
  if (prev && cur.timestamp > prev.timestamp) {
    const seconds = (cur.timestamp - prev.timestamp) / 1000;
    const bytes =
      cur.videoBytesReceived + cur.audioBytesReceived - (prev.videoBytesReceived + prev.audioBytesReceived);
    kbpsIn = Math.max(0, Math.round((bytes * 8) / 1000 / seconds));
    const received = cur.packetsReceived - prev.packetsReceived;
    const lost = cur.packetsLost - prev.packetsLost;
    // Counters reset when the connection is renegotiated; treat a negative delta as no data.
    if (received >= 0 && lost >= 0 && received + lost > 0) {
      lossPercent = Math.round((lost / (received + lost)) * 1000) / 10;
    }
  }
  const resolution = cur.frameWidth && cur.frameHeight ? `${cur.frameWidth}×${cur.frameHeight}` : null;
  const route =
    cur.localCandidateType && cur.remoteCandidateType
      ? `${cur.localCandidateType} → ${cur.remoteCandidateType}`
      : null;
  return {
    kbpsIn,
    lossPercent,
    rttMs: cur.rttMs,
    jitterMs: cur.jitterMs,
    fps: cur.framesPerSecond,
    resolution,
    route,
    quality: grade({ rttMs: cur.rttMs, lossPercent, jitterMs: cur.jitterMs }),
  };
}
