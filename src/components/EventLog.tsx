import { useStore } from "@nanostores/react";
import { $log } from "../state/stores.ts";

interface Props {
  onRestartIce: () => void;
  onDropSignaling: () => void;
  onRenegotiate: () => void;
  disabled: boolean;
}

export function EventLog({ onRestartIce, onDropSignaling, onRenegotiate, disabled }: Props) {
  const lines = useStore($log);
  const btn =
    "rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs font-medium ring-1 ring-white/10 hover:bg-zinc-700 disabled:opacity-50";
  return (
    <section aria-labelledby="log-h" className="rounded-xl bg-zinc-900 p-4 ring-1 ring-white/10">
      <h2 id="log-h" className="mb-2 text-sm font-semibold">
        Fault lab
      </h2>
      <p className="mb-2 text-xs text-zinc-400">Break the call on purpose and watch it recover.</p>
      <div className="mb-3 flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={onRestartIce} disabled={disabled}>
          Restart ICE
        </button>
        <button type="button" className={btn} onClick={onDropSignaling}>
          Drop signaling
        </button>
        <button type="button" className={btn} onClick={onRenegotiate} disabled={disabled}>
          Renegotiate
        </button>
      </div>
      <ol className="max-h-48 space-y-0.5 overflow-y-auto font-mono text-xs text-zinc-400" data-testid="event-log">
        {lines.map((l) => (
          <li key={l.id}>
            <span className="text-zinc-400">{l.at}</span> {l.text}
          </li>
        ))}
      </ol>
    </section>
  );
}
