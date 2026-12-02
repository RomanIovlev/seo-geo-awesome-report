// Small shared visual pieces for the technical drill-down: severity / scope / state chips, score badges, mini pillar bars.
import type { ReactNode } from 'react';
import { PILLAR_META, type Pillar } from '../../lib/audit/types';
import { SEVERITY_LABEL, STATE_LABEL, type PageState, type Scope, type Severity } from '../../lib/audit/pages';
import { Alert, Check, Info, Minus, X } from './icons';
import { toneOf, toneVars } from './ui';

export const PILLAR_LETTER: Record<Pillar, string> = { technical: 'T', onpage: 'O', geo: 'G' };
export const PILLAR_ORDER: Pillar[] = ['technical', 'onpage', 'geo'];

/** Severity always travels with an icon and a word, never colour alone. */
export function SeverityChip({ severity, count }: { severity: Severity; count?: number }) {
  const tone = severity === 'critical' ? 'chip-bad' : severity === 'warning' ? 'chip-warn' : 'chip-neutral';
  const Icon = severity === 'critical' ? X : severity === 'warning' ? Alert : Info;
  return (
    <span className={'chip ' + tone} title={`${SEVERITY_LABEL[severity]} severity`}>
      <Icon size={12} /> {SEVERITY_LABEL[severity]}{count !== undefined && <span className="tnum opacity-80">· {count}</span>}
    </span>
  );
}

const SCOPE: Record<Scope, { label: string; cls: string; hint: string }> = {
  site: { label: 'Site-wide', cls: 'chip-neutral', hint: 'A site-level file or setting (robots.txt, sitemap, bots …), not tied to a single page.' },
  template: { label: 'Template-wide', cls: 'chip-accent', hint: 'Fails on half the pages or more — most likely one shared template or layout. Fix it once.' },
  page: { label: 'Page-specific', cls: 'chip-neutral', hint: 'Only some pages are affected — likely an isolated content or setup mistake.' },
};
export function ScopeChip({ scope }: { scope: Scope }) {
  const s = SCOPE[scope];
  return <span className={'chip ' + s.cls} title={s.hint}>{s.label}</span>;
}

export function ScoreBadge({ score, size = 'md' }: { score: number | null; size?: 'md' | 'lg' }) {
  if (score === null) return <span className="chip chip-neutral" title="Not graded: noindex, policy or utility page">n/a</span>;
  const tone = toneVars[toneOf(score)];
  return (
    <span
      className={'tnum inline-grid place-content-center rounded-lg font-semibold ' + (size === 'lg' ? 'min-w-14 px-3 py-1.5 text-3xl' : 'min-w-9 px-2 py-0.5 text-[13.5px]')}
      style={{ background: tone.soft, color: tone.ink }}
      aria-label={`Score ${score} out of 100`}
    >
      {score}
    </span>
  );
}

/** Three tiny bars (Technical · On-page · GEO). */
export function PillarBars({ pillars }: { pillars: Record<Pillar, number | null> }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      {PILLAR_ORDER.map((p) => {
        const v = pillars[p];
        const tone = v === null ? null : toneVars[toneOf(v)];
        return (
          <span key={p} className="inline-flex items-center gap-1" title={`${PILLAR_META[p].name}: ${v ?? 'not measured'}`}>
            <span className="w-2.5 text-[10px] font-semibold text-subtle">{PILLAR_LETTER[p]}</span>
            <span className="block h-1.5 w-8 overflow-hidden rounded-full bg-surface3">
              <span className="block h-full rounded-full" style={{ width: `${v ?? 0}%`, background: tone?.fill ?? 'transparent' }} />
            </span>
          </span>
        );
      })}
    </span>
  );
}

const STATE_CHIP: Record<PageState, string> = { indexable: 'chip-good', redirect: 'chip-warn', error: 'chip-bad', noindex: 'chip-neutral', canonical: 'chip-serious' };
export function StateChip({ state, status, hops }: { state: PageState; status: number; hops?: number }) {
  const Icon = state === 'indexable' ? Check : state === 'error' ? X : state === 'noindex' ? Minus : Alert;
  return (
    <span className={'chip ' + STATE_CHIP[state]} title={state === 'redirect' ? `${hops} redirect hops before the final page` : STATE_LABEL[state]}>
      <Icon size={12} /> <span className="tnum">{status || 'ERR'}</span> <span className="font-medium opacity-90">{STATE_LABEL[state]}</span>
    </span>
  );
}

export function Tile({ label, value, sub, tone, onClick }: { label: string; value: ReactNode; sub?: string; tone?: 'good' | 'warn' | 'bad'; onClick?: () => void }) {
  const color = tone ? `var(--${tone}-ink)` : 'var(--ink)';
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow">{label}</span>
        {tone && <span className="size-1.5 rounded-full" style={{ background: `var(--${tone})` }} aria-hidden />}
      </div>
      <div className="tnum mt-1.5 text-[26px] font-semibold leading-none tracking-tight" style={{ color }}>{value}</div>
      {sub && <div className="mt-1.5 text-[11.5px] leading-snug text-subtle">{sub}</div>}
    </>
  );
  return onClick ? (
    <button className="card-flat p-3.5 text-left transition-colors hover:border-linestrong" onClick={onClick}>{body}</button>
  ) : (
    <div className="card-flat p-3.5">{body}</div>
  );
}

/** Horizontal meter with an optional pass zone (e.g. 30–60 characters for a title). */
export function LengthMeter({ value, max, from, to }: { value: number; max: number; from: number; to: number }) {
  const ok = value >= from && value <= to;
  return (
    <div className="relative mt-1.5 h-1.5 rounded-full bg-surface3" role="img" aria-label={`${value} characters, target ${from} to ${to}`}>
      <span className="absolute inset-y-0 rounded-full" style={{ left: `${(from / max) * 100}%`, width: `${((to - from) / max) * 100}%`, background: 'var(--good-soft)', outline: '1px solid var(--good)', outlineOffset: -1, opacity: 0.8 }} />
      <span className="absolute -top-0.5 h-2.5 w-1 rounded-full" style={{ left: `calc(${Math.min(100, (value / max) * 100)}% - 2px)`, background: ok ? 'var(--good)' : value === 0 ? 'var(--bad)' : 'var(--warn)' }} />
    </div>
  );
}
