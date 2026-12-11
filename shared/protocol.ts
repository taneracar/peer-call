// Wire protocol between the browser and the signaling server.
// The server only relays `signal` payloads; it never looks inside SDP or ICE.

export type SignalPayload =
  | { kind: "description"; description: { type: "offer" | "answer" | "rollback" | "pranswer"; sdp?: string } }
  | { kind: "candidate"; candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } | null };

export type ClientMessage =
  | { type: "join"; room: string; name: string; sessionId: string }
  | { type: "signal"; data: SignalPayload }
  | { type: "leave" };

export interface PeerInfo {
  id: string;
  name: string;
}

export type ErrorCode = "room-full" | "bad-message" | "not-in-room" | "bad-room" | "bad-name";

export type ServerMessage =
  | { type: "joined"; self: string; polite: boolean; peer: PeerInfo | null; resumed: boolean }
  | { type: "peer-joined"; peer: PeerInfo }
  | { type: "peer-left"; peerId: string }
  | { type: "signal"; from: string; data: SignalPayload }
  | { type: "error"; code: ErrorCode };

export const MAX_MESSAGE_BYTES = 64 * 1024;
export const ROOM_PATTERN = /^[a-z0-9-]{3,32}$/;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isSignalPayload(v: unknown): v is SignalPayload {
  if (!isObject(v)) return false;
  if (v.kind === "description") {
    const d = v.description;
    return (
      isObject(d) &&
      (d.type === "offer" || d.type === "answer" || d.type === "rollback" || d.type === "pranswer") &&
      (d.sdp === undefined || typeof d.sdp === "string")
    );
  }
  if (v.kind === "candidate") {
    const c = v.candidate;
    return c === null || (isObject(c) && typeof c.candidate === "string");
  }
  return false;
}

/** Parse and validate a client frame. Returns null for anything malformed or oversized. */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(v)) return null;
  switch (v.type) {
    case "join":
      if (typeof v.room !== "string" || typeof v.name !== "string" || typeof v.sessionId !== "string") return null;
      if (v.sessionId.length < 8 || v.sessionId.length > 64) return null;
      return { type: "join", room: v.room, name: v.name, sessionId: v.sessionId };
    case "signal":
      return isSignalPayload(v.data) ? { type: "signal", data: v.data } : null;
    case "leave":
      return { type: "leave" };
    default:
      return null;
  }
}
