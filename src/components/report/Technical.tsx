import { useEffect, useMemo, useRef, useState } from 'react';
import type { Pillar, RuleResult, Snapshot } from '../../lib/audit/types';
import { GROUPS_OF, GROUP_META, PILLAR_META, PILLAR_WEIGHTS } from '../../lib/audit/types';
import { BotTable } from './Bots';
import { Chevron, Download, PillarIcon } from './icons';
import { RuleDetail, RuleMeta } from './Rule';
import { CodeBlock, Section, StatusChip, toneOf, toneVars } from './ui';

type Filter = 'todo' | 'all' | 'pass' | 'na';

const shortUrl = (u: string) => {
  try {
    const x = new URL(u);
    return (x.pathname === '/' ? '/' : x.pathname.replace(/\/$/, '')) + x.search;
  } catch {
    return u;
  }
};

// ---------- metric tiles ----------
function Tile({ label, value, sub, rule }: { label: string; value: string; sub: string; rule?: RuleResult }) {
  const tone = rule && rule.score !== null ? toneOf(rule.score * 100) : undefined;
  const color = tone ? toneVars[tone].ink : 'var(--muted)';
  return (
    <div className="card-flat p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow">{label}</span>
        {rule && rule.status !== 'na' && <span className="size-2 rounded-full" style={{ background: color }} aria-hidden />}
      </div>
      <div className="tnum mt-1.5 text-[22px] font-semibold leading-none tracking-tight" style={{ color: rule?.status === 'na' || !rule ? 'var(--ink)' : color }}>{value}</div>
      <div className="mt-1.5 text-[11.5px] leading-snug text-subtle">{sub}</div>
    </div>
  );
}

function Metrics({ s }: { s: Snapshot }) {
  const r = (id: string) => s.rules.find((x) => x.id === id);
  const psi = s.psi?.ok ? s.psi : null;
  const lcp = psi?.lcpMs ?? s.localPerf?.lcpMs ?? null;
  const cls = psi?.cls ?? s.localPerf?.cls ?? null;
  const lp = s.localPerf;
  const src = psi ? 'PageSpeed · mobile lab' : lp?.throttled ? 'local estimate · Slow 4G, 4× CPU' : 'local browser · unthrottled';
  const tbt = psi ? (psi.inpMs ?? psi.tbtMs ?? null) : lp?.throttled ? lp.tbtMs ?? null : null;
  const p = s.pages[0];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8">
      <Tile label="LCP" value={lcp == null ? '—' : (lcp / 1000).toFixed(2) + ' s'} sub={`≤ 2.5 s · ${src}`} rule={r('p.lcp')} />
      <Tile label="CLS" value={cls == null ? '—' : String(cls)} sub={`≤ 0.1 · ${src}`} rule={r('p.cls')} />
      <Tile label={psi?.inpMs != null ? 'INP' : 'TBT'} value={tbt == null ? '—' : `${tbt} ms`} sub={psi ? '≤ 200 ms' : tbt == null ? 'needs PageSpeed key' : '≤ 200 ms · lab estimate'} rule={r('p.tbt')} />
      <Tile label="TTFB" value={p?.ttfbMs ? p.ttfbMs + ' ms' : '—'} sub="≤ 800 ms · server" rule={r('p.ttfb')} />
      <Tile label="JS parity" value={p?.parity == null ? '—' : Math.round(p.parity * 100) + '%'} sub={p?.parity == null ? 'browser unavailable' : `${p.rawWords} raw / ${p.renderedWords} rendered words`} rule={r('p.parity')} />
      <Tile label="Lighthouse SEO" value={psi?.seoScore != null ? String(psi.seoScore) : '—'} sub="PageSpeed category" />
      <Tile label="Accessibility" value={s.a11y ? String(s.a11y.score) : psi?.accessibilityScore != null ? String(psi.accessibilityScore) : '—'} sub={s.a11y ? '≥ 90 · axe-core, WCAG 2.2 AA' : '≥ 90 · Lighthouse'} rule={r('p.a11y')} />
      <Tile label="Performance" value={psi?.performanceScore != null ? String(psi.performanceScore) : '—'} sub="Lighthouse mobile" />
    </div>
  );
}

// ---------- rules ----------
function RuleRow({ rule, open, setRef }: { rule: RuleResult; open: boolean; setRef: (el: HTMLDetailsElement | null) => void }) {
  return (
    <details ref={setRef} open={open || undefined} id={'rule-' + rule.id} className="group scroll-mt-28 border-b border-line last:border-0">
      <summary className="flex items-center gap-3 px-4 py-3 hover:bg-surface2">
        <Chevron size={15} className="shrink-0 text-subtle" />
        <div className="w-[104px] shrink-0"><StatusChip status={rule.status} /></div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-medium">{rule.title}</div>
          <div className="mono truncate text-[11.5px] text-subtle">{rule.id} · {rule.found}</div>
        </div>
        {rule.gate
          ? <span className="chip chip-neutral hidden !h-5 shrink-0 !text-[10.5px] sm:inline-flex" title="Baseline check: passing earns no points, failing subtracts from the pillar">gate</span>
          : <span className="hidden shrink-0 text-[11.5px] text-subtle sm:block tnum" title="Weight inside its group">w{rule.weight}</span>}
        {rule.status === 'fail' || rule.status === 'warn' ? (
          <span className="chip chip-good tnum shrink-0">+{rule.gain < 0.1 ? '<0.1' : rule.gain}</span>
        ) : <span className="w-10 shrink-0" />}
      </summary>
      <RuleDetail rule={rule} />
      <div className="border-t border-line bg-surface2/50 px-4 pb-3 sm:px-5"><div className="pt-3"><RuleMeta rule={rule} /></div></div>
    </details>
  );
}

function Rules({ s, focus }: { s: Snapshot; focus: { id: string; n: number } | null }) {
  const focusId = focus?.id ?? null;
  const [filter, setFilter] = useState<Filter>('todo');
  const refs = useRef<Record<string, HTMLDetailsElement | null>>({});

  useEffect(() => {
    if (!focusId) return;
    setFilter((f) => (f === 'pass' || f === 'na' ? 'all' : f));
    const t = setTimeout(() => {
      const el = refs.current[focusId];
      if (el) {
        el.open = true;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    return () => clearTimeout(t);
  }, [focus]);

  const match = (r: RuleResult) =>
    filter === 'all' ? true : filter === 'todo' ? r.status === 'fail' || r.status === 'warn' : filter === 'pass' ? r.status === 'pass' : r.status === 'na';
  const counts = {
    todo: s.rules.filter((r) => r.status === 'fail' || r.status === 'warn').length,
    all: s.rules.length,
    pass: s.rules.filter((r) => r.status === 'pass').length,
    na: s.rules.filter((r) => r.status === 'na').length,
  };
  const labels: Record<Filter, string> = { todo: 'To fix', all: 'All checks', pass: 'Passed', na: 'Not measured' };

  return (
    <Section
      title="All checks"
      hint="Every rule is deterministic code — no AI in the score. Open a row for evidence, pass condition and copy-paste fixes."
      right={
        <div className="seg" role="group" aria-label="Filter checks">
          {(Object.keys(labels) as Filter[]).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{labels[f]} <span className="tnum text-xs opacity-60">{counts[f]}</span></button>
          ))}
        </div>
      }
    >
      <div className="space-y-4">
        {(Object.keys(PILLAR_META) as Pillar[]).map((p) => {
          const rules = s.rules.filter((r) => r.pillar === p && match(r));
          if (!rules.length) return null;
          const Icon = PillarIcon[p];
          const score = s.score.pillars[p];
          return (
            <div key={p} className="card-flat overflow-hidden">
              <div className="flex items-center gap-3 border-b border-line bg-surface2 px-4 py-2.5">
                <Icon size={16} className="text-subtle" />
                <span className="text-sm font-semibold">{PILLAR_META[p].technical}</span>
                <span className="text-xs text-subtle">{Math.round(PILLAR_WEIGHTS[p] * 100)}% of overall</span>
                <span className="tnum ml-auto text-sm font-semibold" style={{ color: score == null ? 'var(--subtle)' : toneVars[toneOf(score)].ink }}>{score ?? '—'}</span>
              </div>
              {(s.score.gatePenalty[p] > 0 || s.score.pillarCaps.some((c) => c.pillar === p)) && (
                <div className="border-b border-line px-4 py-2 text-[12px] text-muted">
                  {s.score.gatePenalty[p] > 0 && <p>Baseline checks (“gate”) failing: −{Math.round(s.score.gatePenalty[p])} points.</p>}
                  {s.score.pillarCaps.filter((c) => c.pillar === p).map((c) => <p key={c.cap + c.reason}>Capped at {c.cap} (would be {c.from}): {c.reason}.</p>)}
                </div>
              )}
              {GROUPS_OF[p].map((g) => {
                const inGroup = rules.filter((r) => r.group === g);
                if (!inGroup.length) return null;
                const gs = s.score.groups[g];
                return (
                  <div key={g}>
                    <div className="flex items-center gap-2 border-b border-line bg-surface2/40 px-4 py-1.5 text-[11.5px]">
                      <span className="font-semibold text-muted">{GROUP_META[g].name}</span>
                      <span className="text-subtle">{Math.round(GROUP_META[g].weight * 100)}% of pillar · {GROUP_META[g].hint}</span>
                      <span className="tnum ml-auto font-semibold" style={{ color: gs == null ? 'var(--subtle)' : toneVars[toneOf(gs)].ink }}>{gs ?? '—'}</span>
                    </div>
                    {inGroup.map((r) => (
                      <RuleRow key={r.id} rule={r} open={focusId === r.id} setRef={(el) => { refs.current[r.id] = el; }} />
                    ))}
                  </div>
                );
              })}
            </div>
          );
        })}
        {!s.rules.some(match) && <div className="card-flat p-6 text-center text-sm text-muted">Nothing in this view.</div>}
      </div>
    </Section>
  );
}

// ---------- pages ----------
function Pages({ s }: { s: Snapshot }) {
  return (
    <Section title={`Pages audited (${s.pages.length})`} hint="Primary URL + sampled pages, chosen from your navigation and sitemap — booking, offer, proof and trust pages first; member profiles, carts and logins are skipped.">
      <div className="card-flat overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-line text-xs text-subtle">
              {['URL', 'Status', 'Hops', 'TTFB', 'Words raw → rendered', 'Parity', 'Title', 'Schema'].map((h) => <th key={h} className="px-3 py-2.5 font-semibold first:px-4">{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {s.pages.map((p) => {
              const types = [...new Set(p.signals?.jsonld.flatMap((b) => b.types) ?? [])];
              const ok = p.status >= 200 && p.status < 300;
              return (
                <tr key={p.url}>
                  <td className="mono max-w-[260px] truncate px-4 py-2.5"><a className="hover:text-accent hover:underline" href={p.finalUrl} target="_blank" rel="noreferrer noopener">{shortUrl(p.finalUrl)}</a>{p.isPrimary && <span className="chip chip-accent ml-2 !h-5 !text-[10px]">primary</span>}</td>
                  <td className="px-3 py-2.5"><span className={'chip ' + (ok ? 'chip-good' : 'chip-bad')}>{p.status || 'ERR'}</span></td>
                  <td className="tnum px-3 py-2.5 text-muted">{Math.max(0, p.hops.length - 1)}</td>
                  <td className="tnum px-3 py-2.5 text-muted">{p.ttfbMs ? p.ttfbMs + ' ms' : '—'}</td>
                  <td className="tnum px-3 py-2.5 text-muted">{p.rawWords} → {p.renderedWords ?? '—'}</td>
                  <td className="tnum px-3 py-2.5" style={{ color: p.parity == null ? 'var(--subtle)' : p.parity >= 0.85 ? 'var(--good-ink)' : 'var(--bad-ink)' }}>{p.parity == null ? '—' : Math.round(p.parity * 100) + '%'}</td>
                  <td className="tnum px-3 py-2.5 text-muted">{p.signals?.title ? p.signals.title.length + ' ch' : '—'}</td>
                  <td className="mono px-3 py-2.5 text-[12px] text-muted">{types.slice(0, 3).join(', ') || '—'}{types.length > 3 ? ` +${types.length - 3}` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ---------- accessibility ----------
const IMPACT_CHIP = { critical: 'chip-bad', serious: 'chip-bad', moderate: 'chip-warn', minor: 'chip-neutral' } as const;
function A11y({ s }: { s: Snapshot }) {
  const a = s.a11y;
  if (!a) return null;
  const alt = a.altQuality;
  return (
    <Section title={`Accessibility (${a.wcagTarget}, axe-core)`} hint={`Run locally in the same browser pass on ${a.pagesChecked} page(s) — no external service. Automated tools find roughly a third of real-world problems: treat a high score as "no obvious failures", not as proof of accessibility.`}>
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        <span className="chip chip-neutral tnum">Score {a.score}/100</span>
        {(['critical', 'serious', 'moderate', 'minor'] as const).map((k) => <span key={k} className={'chip tnum ' + (a.counts[k] ? IMPACT_CHIP[k] : 'chip-neutral')}>{a.counts[k]} {k}</span>)}
        <span className="chip chip-neutral tnum">Alt text {alt.total ? `${alt.meaningful}/${alt.total} meaningful` : 'n/a'}</span>
        {a.mediaAlternatives.embeds > 0 && <span className={'chip tnum ' + (a.mediaAlternatives.withTranscriptOrTrack >= a.mediaAlternatives.embeds ? 'chip-good' : 'chip-warn')}>Video text alternatives {a.mediaAlternatives.withTranscriptOrTrack}/{a.mediaAlternatives.embeds}</span>}
      </div>
      {a.topViolations.length > 0 ? (
        <div className="card-flat divide-y divide-line">
          {a.topViolations.map((v) => (
            <div key={v.id} className="px-4 py-3 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className={'chip !h-5 !text-[10.5px] ' + IMPACT_CHIP[v.impact]}>{v.impact}</span>
                <span className="mono">{v.id}</span>
                <span className="text-subtle">{v.nodeCount} element(s) · {v.pages} page(s)</span>
                {v.scoredUnder && <span className="chip chip-neutral !h-5 !text-[10.5px]" title="Counted once, under that check, so it is not deducted twice">scored under: {v.scoredUnder}</span>}
                <a className="ml-auto text-xs text-accent hover:underline" href={v.helpUrl} target="_blank" rel="noreferrer noopener">How to fix</a>
              </div>
              <p className="mt-1 text-muted">{v.help}</p>
              {v.selectors[0] && <p className="mono mt-1 truncate text-[11.5px] text-subtle">{v.selectors.join('  ·  ')}</p>}
            </div>
          ))}
        </div>
      ) : <div className="card-flat p-4 text-sm text-muted">axe-core found no violations on the audited pages.</div>}
      {a.needsManualReview.length > 0 && <p className="mt-2 text-xs text-subtle">Needs a human to decide: {a.needsManualReview.map((r) => `${r.id} (${r.nodeCount})`).join(', ')} — e.g. text over images, where contrast cannot be computed automatically.</p>}
    </Section>
  );
}

// ---------- link graph ----------
function Graph({ s }: { s: Snapshot }) {
  const g = s.graph;
  if (!g) return null;
  const nodes = [...g.nodes].sort((a, b) => a.depth - b.depth || b.inlinks - a.inlinks).slice(0, 25);
  return (
    <Section title={`Link graph (${g.crawled} pages${g.complete ? ', whole site' : ', first pages only'})`} hint="A light crawl of raw HTML following internal links: how far pages are from the homepage, how many pages link to each, and how much text each has.">
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        {g.clusters.map((k) => <span key={k.segment} className="chip chip-neutral mono">{k.segment} ×{k.pages} · ~{k.avgWords} words</span>)}
        {g.complete && <span className={'chip ' + (g.orphans.length ? 'chip-warn' : 'chip-good')}>{g.orphans.length} orphaned sitemap URL(s)</span>}
        {!g.complete && <span className="chip chip-neutral">crawl budget reached — orphans not judged</span>}
      </div>
      <div className="card-flat overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[13px]">
          <thead><tr className="border-b border-line text-xs text-subtle">{['URL', 'Clicks', 'Linked from', 'Words', 'Status'].map((h) => <th key={h} className="px-3 py-2.5 font-semibold first:px-4">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {nodes.map((n) => (
              <tr key={n.url}>
                <td className="mono max-w-[320px] truncate px-4 py-2">{shortUrl(n.url)}{n.noindex && <span className="chip chip-neutral ml-2 !h-5 !text-[10px]">noindex</span>}</td>
                <td className="tnum px-3 py-2 text-muted">{n.depth}</td>
                <td className="tnum px-3 py-2 text-muted">{n.inlinks}</td>
                <td className="tnum px-3 py-2" style={{ color: n.words >= 0 && n.words < 120 && n.depth > 0 ? 'var(--warn-ink)' : undefined }} title={n.words < 0 ? 'Page too large to read fully' : undefined}>{n.words < 0 ? '—' : n.words}</td>
                <td className="px-3 py-2"><span className={'chip ' + (n.status === 200 ? 'chip-good' : 'chip-bad')}>{n.status || 'ERR'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ---------- discovery ----------
function Discovery({ s }: { s: Snapshot }) {
  const d = s.discovery;
  return (
    <Section title="Discovery files" hint="What crawlers read before they read your pages.">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="card-flat divide-y divide-line text-[13px]">
            <div className="flex items-center justify-between px-4 py-2.5"><span className="mono">/robots.txt</span><span className={'chip ' + (d.robots.valid ? 'chip-good' : 'chip-warn')}>{d.robots.valid ? 'Found' : `HTTP ${d.robots.status || '—'}`}</span></div>
            {d.sitemaps.length === 0 && <div className="px-4 py-2.5 text-muted">No sitemap checked.</div>}
            {d.sitemaps.map((m) => (
              <div key={m.url} className="px-4 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className={'mono truncate ' + (m.parent ? 'pl-3' : '')}>{shortUrl(m.url)}</span>
                  <span className={'chip shrink-0 ' + (m.valid ? 'chip-good' : 'chip-bad')}>{m.valid ? `${m.kind} · ${m.urlCount}` : m.error || `HTTP ${m.status}`}</span>
                </div>
                {!m.valid && (m.contentType || m.snippet) && (
                  <p className="mono mt-1 break-words text-[11.5px] text-subtle">{m.contentType || 'no content-type'}{m.snippet ? ` · “${m.snippet.slice(0, 120)}”` : ''}</p>
                )}
              </div>
            ))}
            {(d.sitemapProbes ?? []).map((pr) => (
              <div key={pr.url} className="flex items-center justify-between gap-3 px-4 py-2 text-muted">
                <span className="mono truncate text-[12px]" title="One URL from a sitemap file, fetched to check it is live and indexable">probe {shortUrl(pr.url)}</span>
                <span className={'chip shrink-0 ' + (pr.status >= 400 || pr.status === 0 || pr.noindex ? 'chip-bad' : 'chip-good')}>{pr.status || 'ERR'}{pr.noindex ? ' · noindex' : ''}</span>
              </div>
            ))}
            <div className="flex items-center justify-between px-4 py-2.5"><span className="mono">/llms.txt</span><span className={'chip ' + (d.llms.status === 200 ? 'chip-good' : 'chip-neutral')}>{d.llms.status === 200 ? `${d.llms.size} bytes${d.llms.quality ? ` · ${d.llms.quality.links} links` : ''}` : 'Not found'}</span></div>
            <div className="flex items-center justify-between px-4 py-2.5"><span className="mono">/llms-full.txt</span><span className="chip chip-neutral">{d.llmsFull.status === 200 ? 'Found' : 'Not published (optional)'}</span></div>
            {d.favicon && <div className="flex items-center justify-between px-4 py-2.5"><span className="mono">/favicon.ico</span><span className={'chip ' + (d.favicon.status === 200 ? 'chip-good' : 'chip-warn')}>{d.favicon.status === 200 ? d.favicon.contentType || 'Found' : `HTTP ${d.favicon.status || '—'}`}</span></div>}
          </div>
        </div>
        {d.robots.text ? (
          <CodeBlock label="robots.txt (as found)" code={d.robots.text.slice(0, 3000)} lang="text" />
        ) : (
          <div className="card-flat grid place-content-center p-6 text-sm text-muted">No robots.txt content.</div>
        )}
      </div>
    </Section>
  );
}

function Schema({ s }: { s: Snapshot }) {
  const withLd = s.pages.filter((p) => p.signals?.jsonld.length);
  return (
    <Section title="Structured data found" hint="JSON-LD blocks extracted from each page (Microdata types listed where present).">
      {withLd.length === 0 ? (
        <div className="card-flat p-5 text-sm text-muted">No JSON-LD found on any audited page.</div>
      ) : (
        <div className="space-y-2">
          {withLd.slice(0, 6).map((p) => (
            <details key={p.url} className="card-flat">
              <summary className="flex items-center gap-3 px-4 py-3 text-sm">
                <Chevron size={15} className="text-subtle" />
                <span className="mono min-w-0 flex-1 truncate">{shortUrl(p.finalUrl)}</span>
                <span className="mono hidden text-xs text-subtle sm:block">{[...new Set(p.signals!.jsonld.flatMap((b) => b.types))].join(' · ')}</span>
              </summary>
              <div className="space-y-3 border-t border-line p-4">
                {p.signals!.jsonld.map((b, i) => (
                  <CodeBlock key={i} label={b.valid ? b.types.join(', ') || 'JSON-LD' : `Invalid: ${b.error}`} code={JSON.stringify(b.data ?? {}, null, 2).slice(0, 6000)} lang="json" />
                ))}
              </div>
            </details>
          ))}
        </div>
      )}
    </Section>
  );
}

export function Technical({ snapshot, focus }: { snapshot: Snapshot; focus: { id: string; n: number } | null }) {
  const notes = snapshot.notes;
  const total = useMemo(() => snapshot.rules.length, [snapshot.rules]);
  return (
    <div className="space-y-10">
      {notes.length > 0 && (
        <div className="card-flat space-y-1 p-4 text-sm" style={{ borderColor: 'var(--warn)' }}>
          <div className="eyebrow" style={{ color: 'var(--warn-ink)' }}>Heads-up</div>
          {notes.map((n, i) => <p key={i} className="text-muted">{n}</p>)}
        </div>
      )}
      <Section title="Vitals & lab data" hint={snapshot.psi?.ok ? 'Google PageSpeed Insights (mobile). Field INP shown when Chrome UX data exists.' : snapshot.localPerf?.note ?? 'No timing data collected.'}>
        <Metrics s={snapshot} />
      </Section>
      <Rules s={snapshot} focus={focus} />
      <Section title="AI bot access" hint="robots.txt evaluation plus a live request using each crawler’s user-agent from your own audit server.">
        <BotTable bots={snapshot.bots} />
      </Section>
      <Pages s={snapshot} />
      <A11y s={snapshot} />
      <Graph s={snapshot} />
      <Discovery s={snapshot} />
      <Schema s={snapshot} />
      <Section title="Raw snapshot" hint={`${total} rules · stored so Re-audit can diff against this exact state.`}>
        <a className="btn" href={`/api/snapshot/${snapshot.id}`} download><Download size={15} /> Download JSON snapshot</a>
      </Section>
    </div>
  );
}
