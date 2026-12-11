import { atom } from "nanostores";
import type { CallStats } from "../rtc/stats.ts";
import type { SignalStatus } from "../rtc/signalClient.ts";

// Small, independent pieces of call state that many components read.
// The call phase itself lives in the XState actor; these are the facts around it.

export interface ChatLine {
  id: number;
  from: "me" | "peer";
  text: string;
}

export interface LogLine {
  id: number;
  at: string;
  text: string;
}

export const $signal = atom<SignalStatus>("offline");
export const $mic = atom(true);
export const $cam = atom(true);
export const $remoteMedia = atom<{ mic: boolean; cam: boolean }>({ mic: true, cam: true });
export const $stats = atom<CallStats | null>(null);
export const $chat = atom<ChatLine[]>([]);
export const $log = atom<LogLine[]>([]);
export const $localStream = atom<MediaStream | null>(null);
export const $remoteStream = atom<MediaStream | null>(null);
export const $role = atom<"polite" | "impolite" | null>(null);
export const $negotiation = atom({ offers: 0, answers: 0, ignored: 0, rollbacks: 0, iceRestarts: 0 });

let seq = 0;

export function log(text: string): void {
  const at = new Date().toLocaleTimeString([], { hour12: false });
  $log.set([{ id: ++seq, at, text }, ...$log.get()].slice(0, 40));
}

export function addChat(from: ChatLine["from"], text: string): void {
  $chat.set([...$chat.get(), { id: ++seq, from, text }].slice(-100));
}

export function resetStores(): void {
  $signal.set("offline");
  $mic.set(true);
  $cam.set(true);
  $remoteMedia.set({ mic: true, cam: true });
  $stats.set(null);
  $chat.set([]);
  $log.set([]);
  $localStream.set(null);
  $remoteStream.set(null);
  $role.set(null);
  $negotiation.set({ offers: 0, answers: 0, ignored: 0, rollbacks: 0, iceRestarts: 0 });
}
