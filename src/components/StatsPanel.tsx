import { useStore } from "@nanostores/react";
import { $negotiation, $role, $stats } from "../state/stores.ts";

const QUALITY_STYLE = {
  good: "bg-emerald-500/20 text-emerald-300",
  fair: "bg-amber-500/20 text-amber-300",
  poor: "bg-red-500/20 text-red-300",
  unknown: "bg-zinc-700 text-zinc-300",
} as const;

export function StatsPanel() {
  const stats = useStore($stats);
  const role = useStore($role);
  const n = useStore($negotiation);
  const rows: [string, string, string][] = [
    ["Incoming", stats ? `${stats.kbpsIn} kbps` : "–", "kbps"],
    ["Round trip", stats?.rttMs != null ? `${stats.rttMs} ms` : "–", "rtt"],
    ["Packet loss", stats ? `${stats.lossPercent}%` : "–", "loss"],
    ["Jitter", stats?.jitterMs != null ? `${stats.jitterMs} ms` : "–", "jitter"],
    ["Video", stats?.resolution ? `${stats.resolution} @ ${Math.round(stats.fps ?? 0)} fps` : "–", "video"],
    ["Route", stats?.route ?? "–", "route"],
  ];
  return (
    <section aria-labelledby="stats-h" className="rounded-xl bg-zinc-900 p-4 ring-1 ring-white/10">
      <div className="mb-2 flex items-center justify-between">
        <h2 id="stats-h" className="text-sm font-semibold">
          Connection
        </h2>
        <span
          data-testid="quality"
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${QUALITY_STYLE[stats?.quality ?? "unknown"]}`}
        >
          {stats?.quality ?? "unknown"}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {rows.map(([k, v, id]) => (
          <div key={id} className="contents">
            <dt className="text-zinc-400">{k}</dt>
            <dd className="text-right font-mono tabular-nums" data-testid={`stat-${id}`}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-zinc-400" data-testid="negotiation">
        Role {role ?? "–"} · offers {n.offers} · answers {n.answers} · ignored {n.ignored} · rollbacks {n.rollbacks} · ICE
        restarts {n.iceRestarts}
      </p>
    </section>
  );
}
