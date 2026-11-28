import type { BotResult } from '../../lib/audit/types';
import { Alert, Check, Minus, X } from './icons';

function BotStatus({ b }: { b: BotResult }) {
  if (b.verdict === 'allowed') {
    return <span className="chip chip-good"><Check size={12} /> Allowed</span>;
  }
  if (b.kind === 'training') {
    return <span className="chip chip-neutral"><Minus size={12} /> {b.verdict === 'waf_blocked' ? 'Blocked by firewall' : 'Opted out'}</span>;
  }
  if (b.verdict === 'robots_blocked') return <span className="chip chip-bad"><X size={12} /> Blocked by robots.txt</span>;
  return <span className="chip chip-bad"><Alert size={12} /> Blocked by firewall{b.probeStatus ? ` (${b.probeStatus})` : ''}</span>;
}

function Group({ title, hint, bots }: { title: string; hint: string; bots: BotResult[] }) {
  return (
    <div className="card-flat overflow-hidden">
      <div className="border-b border-line px-4 py-3">
        <div className="text-sm font-semibold">{title}</div>
        <div className="text-xs text-muted">{hint}</div>
      </div>
      <ul className="divide-y divide-line">
        {bots.map((b) => (
          <li key={b.name} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="mono text-[13px] font-semibold">{b.name}</div>
              <div className="truncate text-xs text-subtle">{b.vendor} · {b.purpose}</div>
            </div>
            <BotStatus b={b} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BotMatrix({ bots }: { bots: BotResult[] }) {
  const search = bots.filter((b) => b.kind === 'search');
  const training = bots.filter((b) => b.kind === 'training');
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Group title="AI answer engines" hint="These decide whether you can be cited in AI answers. They should be allowed." bots={search} />
      <Group title="AI model training" hint="Optional. Blocking these does not stop you being cited." bots={training} />
    </div>
  );
}

/** Dense technical table with probe codes. */
export function BotTable({ bots }: { bots: BotResult[] }) {
  return (
    <div className="card-flat overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-[13px]">
        <thead>
          <tr className="border-b border-line text-xs text-subtle">
            <th className="px-4 py-2.5 font-semibold">Bot token</th>
            <th className="px-3 py-2.5 font-semibold">Type</th>
            <th className="px-3 py-2.5 font-semibold">robots.txt</th>
            <th className="px-3 py-2.5 font-semibold">Live probe</th>
            <th className="px-3 py-2.5 font-semibold">Verdict</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {bots.map((b) => (
            <tr key={b.name}>
              <td className="mono px-4 py-2.5 font-semibold">{b.name}</td>
              <td className="px-3 py-2.5 text-muted">{b.kind === 'search' ? 'Retrieval / citation' : 'Training'}</td>
              <td className="mono px-3 py-2.5 text-muted">{b.robots === 'blocked' ? 'Disallow' : b.explicitInRobots ? 'Allow (explicit)' : 'Allow (default)'}</td>
              <td className="mono px-3 py-2.5 text-muted">{b.probeStatus === null ? 'n/a (control token)' : `HTTP ${b.probeStatus}${b.probeBlocked ? ' ⛔' : ''}`}</td>
              <td className="px-3 py-2.5"><BotStatus b={b} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
