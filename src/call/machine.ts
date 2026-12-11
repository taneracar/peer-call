import { assign, setup } from "xstate";

/**
 * Call phase only. The machine never touches WebRTC; the session feeds it facts
 * (media granted, peer joined, ICE state) and React reads the phase from it.
 */
export type CallEvent =
  | { type: "START" }
  | { type: "MEDIA_READY" }
  | { type: "MEDIA_DENIED"; reason: string }
  | { type: "JOINED"; hasPeer: boolean; peerName: string | null }
  | { type: "PEER_JOINED"; peerName: string }
  | { type: "PEER_LEFT" }
  | { type: "ICE"; state: RTCIceConnectionState }
  | { type: "ROOM_FULL" }
  | { type: "HANG_UP" };

export interface CallContext {
  peerName: string | null;
  error: string | null;
  iceRestarts: number;
}

export const callMachine = setup({
  types: { context: {} as CallContext, events: {} as CallEvent },
  guards: {
    iceUp: ({ event }) => event.type === "ICE" && (event.state === "connected" || event.state === "completed"),
    iceDown: ({ event }) => event.type === "ICE" && (event.state === "disconnected" || event.state === "failed"),
    hasPeer: ({ event }) => event.type === "JOINED" && event.hasPeer,
  },
  actions: {
    setPeer: assign({
      peerName: ({ event }) =>
        event.type === "PEER_JOINED" ? event.peerName : event.type === "JOINED" ? event.peerName : null,
    }),
    clearPeer: assign({ peerName: null }),
    countRestart: assign({ iceRestarts: ({ context }) => context.iceRestarts + 1 }),
  },
}).createMachine({
  id: "call",
  initial: "idle",
  context: { peerName: null, error: null, iceRestarts: 0 },
  on: { HANG_UP: ".ended" },
  states: {
    idle: { on: { START: "media" } },
    media: {
      on: {
        MEDIA_READY: "joining",
        MEDIA_DENIED: { target: "failed", actions: assign({ error: ({ event }) => event.reason }) },
      },
    },
    joining: {
      on: {
        JOINED: [
          { guard: "hasPeer", target: "connecting", actions: "setPeer" },
          { target: "waiting" },
        ],
        ROOM_FULL: { target: "failed", actions: assign({ error: "This room already has two people in it." }) },
      },
    },
    waiting: {
      on: { PEER_JOINED: { target: "connecting", actions: "setPeer" } },
    },
    connecting: {
      on: {
        ICE: [{ guard: "iceUp", target: "connected" }],
        PEER_LEFT: { target: "waiting", actions: "clearPeer" },
      },
    },
    connected: {
      on: {
        ICE: [{ guard: "iceDown", target: "reconnecting", actions: "countRestart" }],
        PEER_LEFT: { target: "waiting", actions: "clearPeer" },
      },
    },
    reconnecting: {
      on: {
        ICE: [{ guard: "iceUp", target: "connected" }],
        PEER_LEFT: { target: "waiting", actions: "clearPeer" },
      },
    },
    failed: { on: { START: { target: "media", actions: assign({ error: null }) } } },
    ended: { type: "final" },
  },
});

export type CallPhase =
  | "idle"
  | "media"
  | "joining"
  | "waiting"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "failed"
  | "ended";
