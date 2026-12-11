import { useStore } from "@nanostores/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { $chat } from "../state/stores.ts";

export function Chat({ onSend, disabled }: { onSend: (text: string) => boolean; disabled: boolean }) {
  const lines = useStore($chat);
  const [text, setText] = useState("");
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [lines]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (onSend(text)) setText("");
  };

  return (
    <section aria-labelledby="chat-h" className="flex flex-col rounded-xl bg-zinc-900 p-4 ring-1 ring-white/10">
      <h2 id="chat-h" className="mb-2 text-sm font-semibold">
        Chat <span className="font-normal text-zinc-400">(data channel, peer to peer)</span>
      </h2>
      <ol ref={listRef} aria-live="polite" className="mb-2 max-h-40 min-h-16 space-y-1 overflow-y-auto text-sm" data-testid="chat-log">
        {lines.length === 0 && <li className="text-zinc-400">No messages yet.</li>}
        {lines.map((l) => (
          <li key={l.id} className={l.from === "me" ? "text-sky-300" : "text-zinc-100"}>
            <span className="sr-only">{l.from === "me" ? "You:" : "Peer:"}</span>
            <span aria-hidden className="text-zinc-400">
              {l.from === "me" ? "you › " : "them › "}
            </span>
            {l.text}
          </li>
        ))}
      </ol>
      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Message
        </label>
        <input
          id="chat-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={disabled}
          maxLength={500}
          placeholder={disabled ? "Opens when the call connects" : "Say something"}
          className="min-w-0 flex-1 rounded-lg bg-zinc-800 px-3 py-2 text-sm ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={disabled}
          className="rounded-lg bg-zinc-700 px-3 py-2 text-sm font-medium hover:bg-zinc-600 disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </section>
  );
}
