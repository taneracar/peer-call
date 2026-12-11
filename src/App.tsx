import { useStore } from "@nanostores/react";
import { useSelector } from "@xstate/react";
import { useEffect, useState } from "react";
import { CallSession } from "./call/session.ts";
import type { CallPhase } from "./call/machine.ts";
import { Chat } from "./components/Chat.tsx";
import { EventLog } from "./components/EventLog.tsx";
import { JoinForm } from "./components/JoinForm.tsx";
import { StatsPanel } from "./components/StatsPanel.tsx";
import { VideoTile } from "./components/VideoTile.tsx";
import { $cam, $localStream, $mic, $remoteMedia, $remoteStream, $signal, resetStores } from "./state/stores.ts";

declare global {
  interface Window {
    __peerCall?: CallSession;
  }
}

function signalUrl(): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/signal`;
}

function iceServers(): RTCIceServer[] {
  // Optional STUN/TURN list, e.g. VITE_ICE_SERVERS='[{"urls":"stun:stun.example.org"}]'.
  try {
    const raw = import.meta.env.VITE_ICE_SERVERS as string | undefined;
    return raw ? (JSON.parse(raw) as RTCIceServer[]) : [];
  } catch {
    return [];
  }
}

export function randomRoom(random: () => number = Math.random): string {
  return `call-${Math.floor(random() * 36 ** 6)
    .toString(36)
    .padStart(6, "0")}`;
}

export function App() {
  const [session, setSession] = useState<CallSession | null>(null);
  const [initialRoom] = useState(() => new URLSearchParams(location.search).get("room") ?? randomRoom());
  const [lastError, setLastError] = useState<string | null>(null);

  const join = (room: string, name: string) => {
    resetStores();
    setLastError(null);
    const url = new URL(location.href);
    url.searchParams.set("room", room);
    history.replaceState(null, "", url);
    const s = new CallSession({ room, name, signalUrl: signalUrl(), iceServers: iceServers() });
    window.__peerCall = s;
    setSession(s);
    void s.start();
  };

  const leave = (error: string | null) => {
    setLastError(error);
    setSession(null);
  };

  return (
    <div className="min-h-dvh bg-zinc-950 text-zinc-100">
      <header className="border-b border-white/10 px-4 py-3">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <h1 className="font-semibold">
            peer-call <span className="font-normal text-zinc-400">· WebRTC, two people, no SFU</span>
          </h1>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-4">
        {session ? (
          <CallView key={session.actor.id} session={session} onLeave={leave} />
        ) : (
          <JoinForm initialRoom={initialRoom} error={lastError} onJoin={join} />
        )}
      </main>
    </div>
  );
}

const PHASE_TEXT: Record<CallPhase, string> = {
  idle: "Starting",
  media: "Asking for camera and microphone",
  joining: "Joining room",
  waiting: "Waiting for someone to join. Share this page's link.",
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Connection dropped, reconnecting",
  failed: "Could not join",
  ended: "Call ended",
};

function CallView({ session, onLeave }: { session: CallSession; onLeave: (error: string | null) => void }) {
  const phase = useSelector(session.actor, (s) => s.value as CallPhase);
  const peerName = useSelector(session.actor, (s) => s.context.peerName);
  const error = useSelector(session.actor, (s) => s.context.error);
  const signal = useStore($signal);
  const mic = useStore($mic);
  const cam = useStore($cam);
  const remoteMedia = useStore($remoteMedia);
  const local = useStore($localStream);
  const remote = useStore($remoteStream);
  const live = phase === "connected" || phase === "reconnecting";

  useEffect(() => {
    if (phase === "failed") onLeave(error);
    if (phase === "ended") onLeave(null);
  }, [phase, error, onLeave]);

  const ctrl = "rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-white/10";

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
          <span
            data-testid="phase"
            data-phase={phase}
            className={`rounded-full px-3 py-1 font-medium ${
              phase === "connected"
                ? "bg-emerald-500/20 text-emerald-300"
                : phase === "reconnecting"
                  ? "bg-amber-500/20 text-amber-300"
                  : "bg-zinc-800 text-zinc-300"
            }`}
          >
            {PHASE_TEXT[phase]}
            {peerName && (phase === "connecting" || live) ? ` · ${peerName}` : ""}
          </span>
          <span data-testid="signal" data-signal={signal} className="rounded-full bg-zinc-800 px-3 py-1 text-zinc-400">
            signaling {signal}
          </span>
        </div>

        <div className="relative">
          <VideoTile
            testId="remote-video"
            stream={remote}
            label={peerName ?? "Waiting"}
            camOff={!remoteMedia.cam}
            micOff={!remoteMedia.mic}
            className="aspect-video w-full"
          />
          <div className="absolute right-3 bottom-3 w-28 sm:w-44">
            <VideoTile
              testId="local-video"
              stream={local}
              label="You"
              muted
              mirrored
              camOff={!cam}
              micOff={!mic}
              className="aspect-video w-full shadow-lg"
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Call controls">
          <button type="button" aria-pressed={!mic} onClick={() => session.toggleMic()} className={`${ctrl} ${mic ? "bg-zinc-800" : "bg-red-600"}`}>
            {mic ? "Mute" : "Unmute"}
          </button>
          <button type="button" aria-pressed={!cam} onClick={() => session.toggleCam()} className={`${ctrl} ${cam ? "bg-zinc-800" : "bg-red-600"}`}>
            {cam ? "Stop camera" : "Start camera"}
          </button>
          <button type="button" onClick={() => session.hangUp()} className={`${ctrl} bg-red-600 text-white hover:bg-red-500`}>
            Leave
          </button>
        </div>
      </div>

      <aside className="space-y-4">
        <StatsPanel />
        <Chat onSend={(t) => session.sendChat(t)} disabled={!live} />
        <EventLog
          disabled={!live}
          onRestartIce={() => session.restartIce()}
          onDropSignaling={() => session.dropSignaling()}
          onRenegotiate={() => session.renegotiate()}
        />
      </aside>
    </div>
  );
}
