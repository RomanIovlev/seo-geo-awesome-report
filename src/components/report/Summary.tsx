// Level 1–2 of the technical drill-down: URL inventory + score distribution, site essentials, runtime errors, cross-page issues.
import { useMemo, useState } from 'react';
import {
  bandOf, buildRuntime, shortUrl, type Essential, type Inventory, type PageRow, type Pattern, type RuntimeGroup, type Severity,
} from '../../lib/audit/pages';
import { PILLAR_META, type Pillar, type Snapshot } from '../../lib/audit/types';
import { Alert, Check, Chevron, Info, X } from './icons';
import { PILLAR_ORDER, ScopeChip, SeverityChip, Tile } from './viz';
import { Section, toneVars } from './ui';

// ---------- 3.1 inventory ----------
const BAND = {
  strong: { label: 'Strong', range: '80–100', tone: 'good' as const },
  needs: { label: 'Needs work', range: '50–79', tone: 'warn' as const },
  critical: { label: 'Critical', range: '0–49', tone: 'bad' as const },
};

function StateBar({ inv }: { inv: Inventory }) {
  const parts = [
    { key: 'indexable', label: 'Indexable', n: inv.indexable, color: 'var(--good)' },
    { key: 'canonical', label: 'Canonical elsewhere', n: inv.canonicalised, color: 'var(--serious)' },
    { key: 'redirect', label: 'Redirect chains', n: inv.redirected, color: 'var(--warn)' },
    { key: 'noindex', label: 'noindex', n: inv.noindex, color: 'var(--subtle)' },
    { key: 'error', label: 'Errors (4xx/5xx)', n: inv.errors, color: 'var(--bad)' },
  ].filter((p) => p.n > 0);
  const total = parts.reduce((a, p) => a + p.n, 0);
  if (!total) return null;
  return (
    <div>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={parts.map((p) => `${p.n} ${p.label}`).join(', ')}>
        {parts.map((p) => <span key={p.key} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(p.n / total) * 100}%`, background: p.color }} title={`${p.label}: ${p.n}`} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: p.color }} aria-hidden />{p.label} <span className="tnum font-semibold text-ink">{p.n}</span></li>
        ))}
      </ul>
    </div>
  );
}

/** Every graded page as a dot on a 0–100 track: spread, outliers and the median at a glance. */
function ScoreStrip({ inv, onOpen }: { inv: Inventory; onOpen: (url: string) => void }) {
  const lanes = useMemo(() => {
    const sorted = [...inv.scores.values].sort((a, b) => a.score - b.score);
    const ends: number[] = [];
    return sorted.map((v) => {
      let lane = ends.findIndex((e) => v.score - e >= 4);
      if (lane === -1) lane = ends.length;
      ends[lane] = v.score;
      return { ...v, lane };
    });
  }, [inv.scores.values]);
  const laneCount = Math.max(1, ...lanes.map((l) => l.lane + 1));
  const height = 20 + laneCount * 17;
  if (!lanes.length) return <p className="text-sm text-muted">No page could be graded.</p>;
  return (
    <div>
      <div className="relative mx-2" style={{ height: height + 22 }}>
        <div className="absolute inset-x-0 top-5 flex overflow-hidden rounded-lg" style={{ height }}>
          <span style={{ width: '50%', background: 'var(--bad-soft)' }} />
          <span style={{ width: '30%', background: 'var(--warn-soft)' }} />
          <span style={{ width: '20%', background: 'var(--good-soft)' }} />
        </div>
        <div className="absolute top-0 -translate-x-1/2 text-[11px] font-semibold text-muted" style={{ left: `${inv.scores.median}%` }}>
          median {inv.scores.median}
          <span className="absolute left-1/2 top-4 w-px -translate-x-1/2" style={{ height: height + 6, background: 'var(--ink)', opacity: 0.55 }} aria-hidden />
        </div>
        {lanes.map((l) => {
          const tone = toneVars[BAND[bandOf(l.score)!].tone];
          return (
            <button
              key={l.url}
              onClick={() => onOpen(l.url)}
              title={`${l.short} — ${l.score}`}
              aria-label={`Open ${l.short}, score ${l.score}`}
              className="absolute size-3.5 rounded-full outline-offset-2 transition-transform hover:z-10 hover:scale-125"
              style={{ left: `calc(${l.score}% - 7px)`, top: 25 + l.lane * 17, background: tone.fill, boxShadow: '0 0 0 2px var(--surface)' }}
            />
          );
        })}
        <div className="absolute inset-x-0 bottom-0 flex justify-between text-[10.5px] text-subtle tnum"><span>0</span><span style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)' }}>50</span><span style={{ position: 'absolute', left: '80%', transform: 'translateX(-50%)' }}>80</span><span>100</span></div>
      </div>
    </div>
  );
}

export function InventoryCard({ s, rows, inv, setBand, onOpen }: { s: Snapshot; rows: PageRow[]; inv: Inventory; setBand: (b: 'strong' | 'needs' | 'critical') => void; onOpen: (url: string) => void }) {
  const sc = inv.scores;
  return (
    <div className="card-flat flex flex-col gap-5 p-4 sm:p-5">
      <div>
        <h3 className="text-[15px] font-semibold">URL inventory</h3>
        <p className="mt-0.5 text-[12.5px] text-muted">
          {inv.discovered} URLs known from the sitemap, a link crawl and the sampled pages · {rows.length} audited in depth{inv.crawlComplete ? ' · crawl reached the whole site' : ' · crawl stopped at its page budget'}.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Tile label="Discovered" value={inv.discovered} sub="sitemap + links" />
        <Tile label="Crawled" value={inv.crawled} sub={`${rows.length} audited in depth`} />
        <Tile label="Indexable" value={inv.indexable} sub="200, no noindex" tone={inv.indexable ? 'good' : 'bad'} />
        <Tile label="Redirects" value={inv.redirected} sub="3xx / chains" tone={inv.redirected ? 'warn' : undefined} />
        <Tile label="Errors" value={inv.errors} sub="4xx, 5xx, unreachable" tone={inv.errors ? 'bad' : 'good'} />
        <Tile label="noindex" value={inv.noindex} sub="hidden from search" tone={inv.noindex ? 'warn' : undefined} />
        <Tile label="Canonical elsewhere" value={inv.canonicalised} sub="points elsewhere" tone={inv.canonicalised ? 'warn' : undefined} />
        <Tile label="Orphans" value={inv.orphans ?? '—'} sub={inv.orphans === null ? 'partial crawl: not judged' : 'in sitemap, no links in'} tone={inv.orphans ? 'warn' : undefined} />
      </div>
      <StateBar inv={inv} />

      <div>
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h4 className="text-[13px] font-semibold">Page score distribution</h4>
          <span className="tnum text-[12px] text-muted">min <b className="text-ink">{sc.min}</b> · median <b className="text-ink">{sc.median}</b> · max <b className="text-ink">{sc.max}</b> · {sc.values.length} graded page(s)</span>
        </div>
        <ScoreStrip inv={inv} onOpen={onOpen} />
        <div className="mt-2 flex flex-wrap gap-2">
          {(['strong', 'needs', 'critical'] as const).map((b) => {
            const n = sc[b];
            return (
              <button key={b} disabled={!n} onClick={() => setBand(b)} className={'chip tnum border border-transparent enabled:cursor-pointer enabled:hover:border-linestrong disabled:opacity-50 chip-' + BAND[b].tone} title={`Show the ${n} page(s) scoring ${BAND[b].range}`}>
                {BAND[b].label} {BAND[b].range} · {n}
              </button>
            );
          })}
        </div>
        {sc.values.length < rows.length && <p className="mt-2 text-[11.5px] text-subtle">{rows.length - sc.values.length} page(s) are not graded (noindex or policy / utility pages).</p>}
      </div>

      {inv.orphanUrls.length > 0 && (
        <details className="text-[13px]">
          <summary className="eyebrow inline-flex items-center gap-1 hover:text-ink"><Chevron size={12} className="chev" /> Orphaned sitemap URLs ({inv.orphanUrls.length})</summary>
          <ul className="mono mt-2 space-y-1 text-[12px] text-muted">{inv.orphanUrls.map((u) => <li key={u} className="truncate">{shortUrl(u)}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

// ---------- 3.2 essentials ----------
const ESS = {
  pass: { Icon: Check, bg: 'var(--good-soft)', ink: 'var(--good-ink)', label: 'OK' },
  warn: { Icon: Alert, bg: 'var(--warn-soft)', ink: 'var(--warn-ink)', label: 'Improve' },
  fail: { Icon: X, bg: 'var(--bad-soft)', ink: 'var(--bad-ink)', label: 'Failing' },
  info: { Icon: Info, bg: 'var(--surface-3)', ink: 'var(--muted)', label: 'Info' },
} as const;

export function EssentialsCard({ items, onOpenRule }: { items: Essential[]; onOpenRule: (id: string) => void }) {
  const bad = items.filter((i) => i.state === 'fail' || i.state === 'warn').length;
  return (
    <div className="card-flat flex flex-col p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[15px] font-semibold">Site essentials</h3>
        <span className={'chip tnum ' + (bad ? 'chip-warn' : 'chip-good')}>{bad ? `${bad} to review` : 'All clear'}</span>
      </div>
      <p className="mt-0.5 text-[12.5px] text-muted">The global files and settings every crawler meets first.</p>
      <ul className="mt-3 divide-y divide-line">
        {items.map((it) => {
          const st = ESS[it.state];
          return (
            <li key={it.id}>
              <button className="flex w-full items-start gap-3 rounded-lg px-1 py-2.5 text-left transition-colors hover:bg-surface2" onClick={() => onOpenRule(it.ruleIds[0])} title="Open the underlying check">
                <span className="mt-0.5 grid size-6 shrink-0 place-content-center rounded-full" style={{ background: st.bg, color: st.ink }}><st.Icon size={13} /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-[13.5px] font-medium">{it.label}<span className="sr-only">: {st.label}</span></span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-muted">{it.detail}</span>
                </span>
                <span className="mt-1 hidden shrink-0 text-[11px] font-semibold uppercase tracking-wider sm:block" style={{ color: st.ink }}>{st.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------- 3.3 runtime ----------
const KIND = {
  exception: { label: 'Exception', cls: 'chip-bad' },
  error: { label: 'Console error', cls: 'chip-bad' },
  request: { label: 'Failed request', cls: 'chip-warn' },
  warning: { label: 'Warning', cls: 'chip-neutral' },
} as const;

function RuntimeRow({ g, total, onOpen }: { g: RuntimeGroup; total: number; onOpen: (url: string) => void }) {
  return (
    <details className="group border-b border-line last:border-0">
      <summary className="flex items-start gap-3 px-4 py-3 hover:bg-surface2">
        <Chevron size={14} className="chev mt-1 shrink-0 text-subtle" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className={'chip !h-5 !text-[11px] ' + KIND[g.kind].cls}>{g.status ? `${g.status} ` : ''}{KIND[g.kind].label}</span>
            <ScopeChip scope={g.scope} />
            {g.thirdParty && <span className="chip chip-neutral !h-5 !text-[11px]" title="Comes from a domain you do not control">third-party</span>}
          </span>
          <span className="mono mt-1.5 block break-words text-[12.5px] leading-snug">{g.kind === 'request' ? g.resource : g.sample}</span>
          {g.kind === 'request' && <span className="mt-0.5 block text-[12px] text-muted">{g.sample}{g.source ? ` · ${g.source}` : ''}</span>}
        </span>
        <span className="shrink-0 text-right">
          <span className="tnum block text-[13px] font-semibold">{g.pages.length} / {total}</span>
          <span className="block text-[11px] text-subtle">pages</span>
        </span>
      </summary>
      <div className="space-y-2 bg-surface2/50 px-4 py-3 pl-10 text-[12px] text-muted">
        {g.source && g.kind !== 'request' && <p><span className="text-subtle">Source: </span><span className="mono break-all">{g.source}</span></p>}
        <p className="tnum"><span className="text-subtle">Fired </span>{g.occurrences}× across {g.pages.length} page(s)</p>
        <ul className="flex flex-wrap gap-1.5">
          {g.pages.slice(0, 10).map((u) => <li key={u}><button className="chip chip-neutral mono !h-6 !text-[11px] cursor-pointer hover:!text-ink" onClick={() => onOpen(u)}>{shortUrl(u)}</button></li>)}
          {g.pages.length > 10 && <li className="text-subtle">+{g.pages.length - 10} more</li>}
        </ul>
      </div>
    </details>
  );
}

export function RuntimeSection({ s, onOpen }: { s: Snapshot; onOpen: (url: string) => void }) {
  const rt = useMemo(() => buildRuntime(s), [s]);
  const [all, setAll] = useState(false);
  const errors = rt.groups.filter((g) => g.kind === 'error' || g.kind === 'exception').length;
  const failed = rt.groups.filter((g) => g.kind === 'request').length;
  const third = rt.groups.filter((g) => g.thirdParty).length;
  const shown = all ? rt.groups : rt.groups.slice(0, 6);
  return (
    <Section id="runtime" title="Console & network errors" hint="What a mobile Chrome logged while loading each page — identical messages are grouped, then tagged template-wide or page-specific.">
      {rt.captured === 0 ? (
        <div className="card-flat flex items-start gap-3 p-4 text-sm text-muted"><Info size={16} className="mt-0.5 shrink-0" /> Browser telemetry was not captured for this snapshot (no browser was available, or it was saved before this check existed). Re-audit to collect it.</div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <span className={'chip tnum ' + (errors ? 'chip-bad' : 'chip-good')}>{errors} distinct error{errors === 1 ? '' : 's'}</span>
            <span className={'chip tnum ' + (failed ? 'chip-warn' : 'chip-good')}>{failed} failing resource{failed === 1 ? '' : 's'}</span>
            <span className="chip chip-neutral tnum">{third} third-party</span>
            <span className="chip chip-neutral tnum">{rt.captured} page(s) observed</span>
          </div>
          {rt.groups.length === 0 ? (
            <div className="card-flat flex items-center gap-3 p-4 text-sm"><span className="grid size-7 place-content-center rounded-full" style={{ background: 'var(--good-soft)', color: 'var(--good-ink)' }}><Check size={15} /></span> No console errors, exceptions or failed requests on any audited page.</div>
          ) : (
            <div className="card-flat overflow-hidden">
              {shown.map((g) => <RuntimeRow key={g.key} g={g} total={rt.captured} onOpen={onOpen} />)}
              {rt.groups.length > 6 && <button className="w-full border-t border-line px-4 py-2.5 text-center text-[12.5px] font-semibold text-accent hover:bg-surface2" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${rt.groups.length} groups`}</button>}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

// ---------- 3.4 cross-page issues ----------
export function PatternsSection({ patterns, onShowPages, onOpenRule }: { patterns: Pattern[]; onShowPages: (p: Pattern) => void; onOpenRule: (id: string) => void }) {
  const [pillar, setPillar] = useState<'all' | Pillar>('all');
  const [sev, setSev] = useState<'all' | Severity>('all');
  const [template, setTemplate] = useState(false);
  const [all, setAll] = useState(false);
  const list = patterns.filter((p) => (pillar === 'all' || p.rule.pillar === pillar) && (sev === 'all' || p.severity === sev) && (!template || p.scope === 'template'));
  const shown = all ? list : list.slice(0, 10);
  const count = (f: (p: Pattern) => boolean) => patterns.filter(f).length;
  return (
    <Section id="issues" title="Issues across the site" hint="Every failing check, grouped by pattern and sorted by severity, then by how many pages it touches. Show the affected pages to drill down.">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="seg" role="group" aria-label="Filter by pillar">
          <button aria-pressed={pillar === 'all'} onClick={() => setPillar('all')}>All <span className="tnum text-xs opacity-60">{patterns.length}</span></button>
          {PILLAR_ORDER.map((p) => <button key={p} aria-pressed={pillar === p} onClick={() => setPillar(p)}>{PILLAR_META[p].name} <span className="tnum text-xs opacity-60">{count((x) => x.rule.pillar === p)}</span></button>)}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by severity">
          {(['critical', 'warning', 'info'] as const).map((v) => (
            <button key={v} aria-pressed={sev === v} onClick={() => setSev(sev === v ? 'all' : v)} className={'rounded-full border transition-opacity ' + (sev === v ? 'border-linestrong' : 'border-transparent') + (sev !== 'all' && sev !== v ? ' opacity-50' : '')}>
              <SeverityChip severity={v} count={count((x) => x.severity === v)} />
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted"><input type="checkbox" className="chk !size-4" checked={template} onChange={(e) => setTemplate(e.target.checked)} /> Template-wide only</label>
      </div>
      {list.length === 0 ? (
        <div className="card-flat p-5 text-center text-sm text-muted">No issues match these filters.</div>
      ) : (
        <div className="card-flat overflow-hidden">
          <ul className="divide-y divide-line">
            {shown.map((p) => {
              const pct = p.total ? Math.round((p.urls.length / p.total) * 100) : 0;
              return (
                <li key={p.id} className="grid gap-x-4 gap-y-2 px-4 py-3.5 lg:grid-cols-[minmax(0,1fr)_150px_auto] lg:items-center">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SeverityChip severity={p.severity} />
                      <ScopeChip scope={p.scope} />
                      <span className="text-[11.5px] text-subtle">{PILLAR_META[p.rule.pillar].name} · {p.group}</span>
                    </div>
                    <div className="mt-1.5 text-[14px] font-semibold leading-snug">{p.rule.title}</div>
                    <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-muted">{p.rule.summary}</p>
                    <p className="mt-1 line-clamp-1 text-[12px] text-subtle"><span className="font-semibold text-muted">Fix: </span>{p.guidance}</p>
                  </div>
                  <div className="lg:text-right">
                    {p.scope === 'site' ? (
                      <span className="text-[12px] text-subtle">applies to the whole site</span>
                    ) : (
                      <>
                        <div className="tnum text-[13px] font-semibold">{p.urls.length} <span className="font-normal text-subtle">/ {p.total} pages</span></div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface3 lg:ml-auto lg:w-[110px]" role="img" aria-label={`${pct}% of pages`}><div className="h-full rounded-full" style={{ width: `${pct}%`, background: p.severity === 'critical' ? 'var(--bad)' : p.severity === 'warning' ? 'var(--warn)' : 'var(--subtle)' }} /></div>
                      </>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {p.urls.length > 0 && <button className="btn btn-sm" onClick={() => onShowPages(p)}>Show pages</button>}
                    <button className="btn btn-sm btn-ghost" onClick={() => onOpenRule(p.id)} title="Open the full check with evidence and code">Details</button>
                  </div>
                </li>
              );
            })}
          </ul>
          {list.length > 10 && <button className="w-full border-t border-line px-4 py-2.5 text-center text-[12.5px] font-semibold text-accent hover:bg-surface2" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${list.length} issues`}</button>}
        </div>
      )}
    </Section>
  );
}
