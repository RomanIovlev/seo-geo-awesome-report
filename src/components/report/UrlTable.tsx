// Level 3 entry: the filterable URL inventory. Clicking a row opens the page inspector.
import { useMemo, useState } from 'react';
import { applyFilters, isFiltered, NO_FILTERS, STATE_LABEL, type PageRow, type PageState, type UrlFilters } from '../../lib/audit/pages';
import { PILLAR_META, type Pillar } from '../../lib/audit/types';
import { Chevron, Search, X } from './icons';
import { PILLAR_ORDER, PillarBars, ScoreBadge, StateChip } from './viz';
import { Section } from './ui';

type SortKey = 'score' | 'words' | 'issues' | 'url';

function Toggle({ on, label, count, onClick }: { on: boolean; label: string; count: number; onClick: () => void }) {
  return (
    <button aria-pressed={on} onClick={onClick} className={'chip !h-8 cursor-pointer border transition-colors ' + (on ? 'chip-accent !border-accent/40' : 'chip-neutral !border-line hover:!text-ink')}>
      {label} <span className="tnum opacity-70">{count}</span>
    </button>
  );
}

export function UrlTable({ rows, filters, setFilters, onOpen }: { rows: PageRow[]; filters: UrlFilters; setFilters: (f: UrlFilters) => void; onOpen: (r: PageRow) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'score', dir: 1 });
  const patch = (p: Partial<UrlFilters>) => setFilters({ ...filters, ...p });

  const visible = useMemo(() => {
    const list = applyFilters(rows, filters);
    const val = (r: PageRow) => (sort.key === 'score' ? (r.score ?? 999) : sort.key === 'words' ? r.words : sort.key === 'issues' ? r.issues.critical * 100 + r.issues.warning * 10 + r.issues.info : 0);
    return [...list].sort((a, b) => (sort.key === 'url' ? a.short.localeCompare(b.short) * sort.dir : (val(a) - val(b)) * sort.dir || a.short.localeCompare(b.short)));
  }, [rows, filters, sort]);

  const counts = {
    thin: rows.filter((r) => r.thin).length,
    meta: rows.filter((r) => r.missingTitle || r.missingDescription).length,
    runtime: rows.filter((r) => (r.consoleErrors ?? 0) > 0 || (r.failedRequests ?? 0) > 0).length,
  };
  const head = (key: SortKey, label: string, cls = '') => (
    <th className={'px-3 py-2.5 font-semibold ' + cls} aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort((p) => ({ key, dir: p.key === key ? (-p.dir as 1 | -1) : key === 'score' ? 1 : -1 }))}>
        {label}{sort.key === key && <Chevron size={11} style={{ transform: `rotate(${sort.dir === 1 ? 90 : -90}deg)` }} />}
      </button>
    </th>
  );

  return (
    <Section id="urls" title={`URL inventory (${rows.length})`} hint="Every page audited in depth: the audited URL plus pages sampled from your navigation and sitemap (booking, offer, proof and trust pages first). Click a row to inspect it.">
      <div className="mb-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
            <input value={filters.text} onChange={(e) => patch({ text: e.target.value })} placeholder="Filter by URL or title…" aria-label="Filter by URL or title" className="h-8 w-full rounded-lg border border-line bg-surface2 pl-9 pr-3 text-[13px] placeholder:text-subtle" />
          </label>
          <select aria-label="Filter by status" value={filters.state} onChange={(e) => patch({ state: e.target.value as 'all' | PageState })} className="h-8 rounded-lg border border-line bg-surface2 px-2.5 text-[13px]">
            <option value="all">Any status</option>
            {(Object.keys(STATE_LABEL) as PageState[]).map((k) => <option key={k} value={k}>{STATE_LABEL[k]}</option>)}
          </select>
          <select aria-label="Filter by weak pillar" value={filters.weakPillar} onChange={(e) => patch({ weakPillar: e.target.value as 'any' | Pillar })} className="h-8 rounded-lg border border-line bg-surface2 px-2.5 text-[13px]">
            <option value="any">Any pillar score</option>
            {PILLAR_ORDER.map((p) => <option key={p} value={p}>{PILLAR_META[p].name} below 80</option>)}
          </select>
          <Toggle on={filters.thin} label="Thin content" count={counts.thin} onClick={() => patch({ thin: !filters.thin })} />
          <Toggle on={filters.missingMeta} label="Missing metadata" count={counts.meta} onClick={() => patch({ missingMeta: !filters.missingMeta })} />
          <Toggle on={filters.consoleErrors} label="Console / network errors" count={counts.runtime} onClick={() => patch({ consoleErrors: !filters.consoleErrors })} />
        </div>
        {isFiltered(filters) && (
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className="text-muted tnum">Showing {visible.length} of {rows.length}</span>
            {filters.pattern && <span className="chip chip-accent">Issue: {filters.pattern.title} <button aria-label="Remove issue filter" onClick={() => patch({ pattern: null })}><X size={12} /></button></span>}
            {filters.band !== 'all' && <span className="chip chip-accent">Score band: {filters.band} <button aria-label="Remove score filter" onClick={() => patch({ band: 'all' })}><X size={12} /></button></span>}
            <button className="font-semibold text-accent hover:underline" onClick={() => setFilters(NO_FILTERS)}>Clear all</button>
          </div>
        )}
      </div>

      <div className="card-flat overflow-x-auto">
        <table className="w-full min-w-[880px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-line bg-surface2/60 text-xs text-subtle">
              {head('url', 'URL', 'first:px-4')}
              <th className="px-3 py-2.5 font-semibold">Status</th>
              {head('score', 'Score')}
              <th className="px-3 py-2.5 font-semibold" title="Technical · On-page · GEO">T · O · G</th>
              {head('words', 'Words')}
              {head('issues', 'Issues')}
              <th className="px-3 py-2.5 font-semibold" title="Console errors / failed requests during page load">Runtime</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visible.map((r) => (
              <tr key={r.finalUrl} onClick={() => onOpen(r)} className="cursor-pointer transition-colors hover:bg-surface2">
                <td className="max-w-[300px] px-4 py-2.5">
                  <button className="block w-full min-w-0 text-left" onClick={(e) => { e.stopPropagation(); onOpen(r); }} aria-label={`Inspect ${r.short}`}>
                    <span className="flex items-center gap-2">
                      <span className="mono truncate text-[12.5px] font-medium">{r.short}</span>
                      {r.isPrimary && <span className="chip chip-accent !h-5 !text-[10px]">audited URL</span>}
                    </span>
                    <span className="mt-0.5 block truncate text-[11.5px] text-subtle">{r.title || (r.page.signals ? 'No title' : '—')}</span>
                  </button>
                </td>
                <td className="px-3 py-2.5"><StateChip state={r.state} status={r.status} hops={r.hops} /></td>
                <td className="px-3 py-2.5"><ScoreBadge score={r.score} /></td>
                <td className="px-3 py-2.5">{r.score === null ? <span className="text-subtle">—</span> : <PillarBars pillars={r.pillars} />}</td>
                <td className="tnum px-3 py-2.5" style={{ color: r.thin ? 'var(--warn-ink)' : 'var(--muted)' }} title={r.thin ? 'Thin: under 250 words' : undefined}>{r.words}{r.thin && <span className="ml-1.5 chip chip-warn !h-4 !px-1.5 !text-[10px]">thin</span>}</td>
                <td className="px-3 py-2.5">
                  <span className="flex gap-1.5">
                    {r.issues.critical > 0 && <span className="chip chip-bad tnum !h-5 !px-2 !text-[11px]" title="Critical issues">{r.issues.critical}</span>}
                    {r.issues.warning > 0 && <span className="chip chip-warn tnum !h-5 !px-2 !text-[11px]" title="Warnings">{r.issues.warning}</span>}
                    {r.issues.info > 0 && <span className="chip chip-neutral tnum !h-5 !px-2 !text-[11px]" title="Informational">{r.issues.info}</span>}
                    {r.issues.critical + r.issues.warning + r.issues.info === 0 && <span className="text-subtle">{r.score === null ? '—' : 'none'}</span>}
                  </span>
                </td>
                <td className="tnum px-3 py-2.5 text-[12px]">
                  {r.consoleErrors === null ? <span className="text-subtle" title="No browser data for this page">—</span> : (
                    <span className="flex gap-2.5">
                      <span style={{ color: r.consoleErrors ? 'var(--bad-ink)' : 'var(--subtle)' }} title="Console errors / exceptions">{r.consoleErrors} err</span>
                      <span style={{ color: r.failedRequests ? 'var(--warn-ink)' : 'var(--subtle)' }} title="Failed requests">{r.failedRequests} req</span>
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {visible.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-muted">No page matches these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
