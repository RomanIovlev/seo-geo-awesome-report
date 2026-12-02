// Level 3: single-URL page inspector (drawer). Crawl metadata, page score vs site average, metadata / structure / GEO, runtime logs, prioritised fixes.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  brokenLinksFrom, elementsFor, fmtBytes, hostOf, keyOf, severityOf, shortUrl, STATE_LABEL, type Pattern, type PageRow, type Severity, SEVERITY_RANK,
} from '../../lib/audit/pages';
import { GROUP_META, GROUPS_OF, PILLAR_META, type Snapshot } from '../../lib/audit/types';
import { Alert, Arrow, Check, Chevron, External, Info, Minus, X } from './icons';
import { PILLAR_ORDER, LengthMeter, PillarBars, ScoreBadge, ScopeChip, SeverityChip, StateChip } from './viz';
import { toneOf, toneVars } from './ui';

type Tab = 'fixes' | 'content' | 'runtime';

const GROUP_SHORT: Record<string, string> = {
  hygiene: 'Crawl hygiene', speed: 'Speed', render: 'Rendering', snippet: 'Snippet', structure: 'Structure', depth: 'Depth',
  answers: 'Answers', entity: 'Entity & schema', access: 'Access & trust',
};

// ---------- small building blocks ----------
function Block({ title, hint, children, right }: { title: string; hint?: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h4 className="text-[13.5px] font-semibold">{title}</h4>
          {hint && <p className="mt-0.5 text-[12px] text-subtle">{hint}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-0.5 break-words text-[13px]">{children}</dd>
    </div>
  );
}

function Flag({ ok, label, detail }: { ok: boolean | null; label: string; detail?: string }) {
  const Icon = ok === null ? Minus : ok ? Check : X;
  const cls = ok === null ? 'chip-neutral' : ok ? 'chip-good' : 'chip-bad';
  return <span className={'chip !h-auto py-0.5 ' + cls} title={detail}><Icon size={12} /> {label}</span>;
}

const metricTone = (v: number | null, good: number, bad: number): 'good' | 'warn' | 'bad' | null => (v === null ? null : v <= good ? 'good' : v <= bad ? 'warn' : 'bad');

function Metric({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: 'good' | 'warn' | 'bad' | null }) {
  return (
    <div className="rounded-lg border border-line bg-surface2 p-3">
      <div className="eyebrow">{label}</div>
      <div className="tnum mt-1 text-xl font-semibold leading-none" style={{ color: tone ? `var(--${tone}-ink)` : 'var(--muted)' }}>{value}</div>
      <div className="mt-1 text-[11px] text-subtle">{sub}</div>
    </div>
  );
}

// ---------- header: crawl metadata + scores ----------
function Header({ row, rows, s }: { row: PageRow; rows: PageRow[]; s: Snapshot }) {
  const p = row.page;
  const sig = p.signals;
  const graded = rows.filter((r) => r.score !== null);
  const avg = (pick: (r: PageRow) => number | null) => {
    const v = graded.map(pick).filter((x): x is number => x !== null);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  };
  const siteAvg = avg((r) => r.score);
  let canonical: { ok: boolean | null; text: string } = { ok: null, text: 'Not checked' };
  if (sig) {
    if (!sig.canonical) canonical = { ok: false, text: 'No canonical tag' };
    else if (keyOf(sig.canonical) === keyOf(p.finalUrl)) canonical = { ok: true, text: 'Matches this URL' };
    else canonical = { ok: false, text: `Points elsewhere → ${sig.canonical}` };
  }
  const chain = p.hops.length > 1 ? p.hops : [];
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
        <div className="flex items-center gap-3 sm:flex-col sm:items-start sm:gap-1.5">
          <ScoreBadge score={row.score} size="lg" />
          <div className="text-[11.5px] leading-snug text-subtle">
            {row.score === null ? 'Not graded' : siteAvg === null ? '' : row.score >= siteAvg ? <span style={{ color: 'var(--good-ink)' }}>+{row.score - siteAvg} vs site average ({siteAvg})</span> : <span style={{ color: 'var(--warn-ink)' }}>{row.score - siteAvg} vs site average ({siteAvg})</span>}
          </div>
        </div>
        <ul className="space-y-2.5">
          {PILLAR_ORDER.map((pl) => {
            const v = row.pillars[pl];
            const a = avg((r) => r.pillars[pl]);
            const tone = v === null ? null : toneVars[toneOf(v)];
            return (
              <li key={pl}>
                <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                  <span className="font-medium">{PILLAR_META[pl].name}</span>
                  <span className="tnum"><b style={{ color: tone?.ink }}>{v ?? '—'}</b>{a !== null && v !== null && <span className="ml-2 text-[11px] text-subtle">site avg {a} ({v - a >= 0 ? '+' : ''}{v - a})</span>}</span>
                </div>
                <div className="relative mt-1 h-2 rounded-full bg-surface3" role="progressbar" aria-valuenow={v ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={PILLAR_META[pl].name}>
                  <div className="h-full rounded-full" style={{ width: `${v ?? 0}%`, background: tone?.fill ?? 'transparent' }} />
                  {a !== null && <span className="absolute -top-0.5 h-3 w-0.5 rounded bg-ink opacity-60" style={{ left: `${a}%` }} title={`Site average ${a}`} />}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-subtle">
                  {GROUPS_OF[pl].map((g) => <span key={g} className="tnum" title={row.result?.groups[g] == null ? `${GROUP_META[g].name}: not measured for this page` : GROUP_META[g].name}>{GROUP_SHORT[g]} <b className="font-semibold text-muted">{row.result?.groups[g] ?? '—'}</b></span>)}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-line bg-surface2/60 p-3.5 sm:grid-cols-3">
        <Fact label="Status"><StateChip state={row.state} status={row.status} hops={row.hops} /></Fact>
        <Fact label="Server response"><span className="tnum">{p.ttfbMs ? `${p.ttfbMs} ms` : '—'}</span> <span className="text-[11px] text-subtle">TTFB</span></Fact>
        <Fact label="Links"><span className="tnum">{row.inlinks}</span> in · <span className="tnum">{sig?.internalLinks.length ?? 0}</span> internal out · <span className="tnum">{row.outlinks}</span> external</Fact>
        <Fact label="Canonical">
          <Flag ok={canonical.ok} label={canonical.ok ? 'Match' : canonical.ok === null ? 'n/a' : 'Mismatch'} />
          <div className="mono mt-1 break-all text-[11.5px] text-muted">{canonical.text}</div>
        </Fact>
        <Fact label="Indexing">{sig?.robotsMeta || p.xRobots ? <span className="mono text-[12px]">{sig?.robotsMeta || p.xRobots}</span> : <span className="text-muted">No robots directives</span>}</Fact>
        <Fact label="Rendering">{p.parity === null ? <span className="text-muted">Not rendered</span> : <span className="tnum">{Math.round(p.parity * 100)}% of text in raw HTML <span className="text-[11px] text-subtle">({p.rawWords}/{p.renderedWords} words)</span></span>}</Fact>
      </dl>

      {chain.length > 0 && (
        <div className="rounded-xl border border-line bg-surface2/60 p-3.5">
          <div className="eyebrow mb-2">Redirect chain · {row.hops} hop{row.hops === 1 ? '' : 's'}</div>
          <ol className="space-y-1 text-[12px]">
            {chain.map((h, i) => (
              <li key={i} className="flex items-center gap-2"><span className={'chip tnum !h-5 !text-[11px] ' + (h.status >= 300 && h.status < 400 ? 'chip-warn' : h.status >= 400 ? 'chip-bad' : 'chip-good')}>{h.status}</span><span className="mono truncate text-muted">{h.url}</span>{i < chain.length - 1 && <Arrow size={12} className="shrink-0 text-subtle" />}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

// ---------- tab: fixes (4.4) ----------
interface Fix {
  key: string;
  severity: Severity;
  title: string;
  summary: string;
  found?: string;
  elements: string[];
  why?: string;
  steps: string[];
  weight: number;
  pattern?: Pattern;
  ruleId?: string;
}

function buildFixes(row: PageRow, s: Snapshot, patterns: Pattern[]): Fix[] {
  const byId = new Map(s.rules.map((r) => [r.id, r]));
  const fixes: Fix[] = [];
  for (const pr of row.result?.rules ?? []) {
    if (pr.score === null || pr.score >= 0.99) continue;
    const rule = byId.get(pr.id);
    if (!rule) continue;
    fixes.push({
      key: pr.id,
      severity: severityOf({ priority: rule.priority, status: pr.score < 0.5 ? 'fail' : 'warn' }),
      title: rule.title,
      summary: pr.summary || rule.summary,
      found: pr.found,
      elements: elementsFor(pr.id, row),
      why: rule.why,
      steps: rule.steps,
      weight: rule.weight * (1 - pr.score),
      pattern: patterns.find((p) => p.id === pr.id),
      ruleId: pr.id,
    });
  }
  const broken = brokenLinksFrom(s, row);
  if (broken.length) {
    fixes.push({ key: 'broken-links', severity: 'warning', title: 'Broken internal links on this page', summary: `${broken.length} link(s) on this page lead to a page that does not exist.`, elements: broken.map((b) => `${b.status || 'unreachable'} → ${b.url}`), why: 'Dead links frustrate visitors and leak the trust search engines place in your site.', steps: ['Update each link to the live page, or remove it.'], weight: 3 + broken.length });
  }
  const rt = row.page.runtime;
  if (rt?.failed.length) {
    fixes.push({ key: 'failed-assets', severity: 'warning', title: 'Resources that fail to load', summary: `${rt.failed.length} request(s) failed while this page loaded.`, elements: rt.failed.slice(0, 8).map((f) => `${f.status || 'blocked'} ${f.type} → ${f.url}`), why: 'Broken scripts, styles or images make a page look and behave wrong, and slow it down.', steps: ['Restore or replace each failing file, or remove the reference.'], weight: 3 + rt.failed.length });
  }
  const errs = rt?.console.filter((m) => m.kind !== 'warning') ?? [];
  if (errs.length) {
    fixes.push({ key: 'js-errors', severity: 'warning', title: 'JavaScript errors in the console', summary: `${errs.length} distinct error(s) were logged during load.`, elements: errs.slice(0, 6).map((m) => m.text), why: 'Script errors often break interactivity, forms or analytics.', steps: ['Open DevTools → Console on this page and fix the first error; later ones are often side effects.'], weight: 3 + errs.length });
  }
  return fixes.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.weight - a.weight);
}

function FixRow({ fix, total, onShowPages, onOpenRule }: { fix: Fix; total: number; onShowPages: (p: Pattern) => void; onOpenRule: (id: string) => void }) {
  const others = fix.pattern ? fix.pattern.urls.length - 1 : 0;
  return (
    <details className="group border-b border-line last:border-0">
      <summary className="flex items-start gap-3 px-4 py-3 hover:bg-surface2">
        <Chevron size={14} className="chev mt-1 shrink-0 text-subtle" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5"><SeverityChip severity={fix.severity} />{fix.pattern && <ScopeChip scope={fix.pattern.scope} />}</span>
          <span className="mt-1.5 block text-[13.5px] font-semibold leading-snug">{fix.title}</span>
          <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">{fix.summary}</span>
        </span>
      </summary>
      <div className="space-y-3 bg-surface2/50 px-4 py-3.5 pl-10 text-[12.5px]">
        {fix.found && <p className="mono break-words rounded-lg bg-surface3 px-2.5 py-2 text-[12px] leading-relaxed text-muted">{fix.found}</p>}
        {fix.elements.length > 0 && (
          <div>
            <div className="eyebrow mb-1">Exact elements</div>
            <ul className="space-y-1">{fix.elements.map((e, i) => <li key={i} className="mono break-all rounded-md border border-line bg-surface px-2 py-1 text-[11.5px]">{e}</li>)}</ul>
          </div>
        )}
        {fix.why && <p className="leading-relaxed text-muted"><span className="font-semibold text-ink">Why it matters: </span>{fix.why}</p>}
        {fix.steps.length > 0 && <ol className="list-decimal space-y-1 pl-5 leading-relaxed marker:text-subtle">{fix.steps.slice(0, 3).map((st, i) => <li key={i}>{st}</li>)}</ol>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {fix.pattern && others > 0 && (
            <button className="btn btn-sm" onClick={() => onShowPages(fix.pattern!)}>Same issue on {others} other page{others === 1 ? '' : 's'} <Arrow size={13} /></button>
          )}
          {fix.pattern?.scope === 'template' && <span className="text-[11.5px] text-subtle">{fix.pattern.urls.length} / {total} pages — likely one template to change.</span>}
          {fix.ruleId && <button className="btn btn-sm btn-ghost" onClick={() => onOpenRule(fix.ruleId!)}>Code &amp; full check</button>}
        </div>
      </div>
    </details>
  );
}

function FixesTab({ row, s, patterns, total, onShowPages, onOpenRule }: { row: PageRow; s: Snapshot; patterns: Pattern[]; total: number; onShowPages: (p: Pattern) => void; onOpenRule: (id: string) => void }) {
  const fixes = useMemo(() => buildFixes(row, s, patterns), [row, s, patterns]);
  if (row.score === null && !fixes.length) return <div className="rounded-xl border border-line p-5 text-sm text-muted">This page is not graded (noindex, policy or utility page), so no fix list applies.</div>;
  if (!fixes.length) return <div className="flex items-center gap-3 rounded-xl border border-line p-5 text-sm"><span className="grid size-7 place-content-center rounded-full" style={{ background: 'var(--good-soft)', color: 'var(--good-ink)' }}><Check size={15} /></span> Nothing to fix on this page.</div>;
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      {fixes.map((f) => <FixRow key={f.key} fix={f} total={total} onShowPages={onShowPages} onOpenRule={onOpenRule} />)}
    </div>
  );
}

// ---------- tab: content & GEO (4.2) ----------
function MetaField({ label, text, min, max, scale }: { label: string; text: string; min: number; max: number; scale: number }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="eyebrow">{label}</span>
        <span className="tnum text-[11.5px]" style={{ color: text.length >= min && text.length <= max ? 'var(--good-ink)' : text.length ? 'var(--warn-ink)' : 'var(--bad-ink)' }}>{text.length} characters <span className="text-subtle">· target {min}–{max}</span></span>
      </div>
      <p className={'mt-1 break-words text-[13px] leading-snug ' + (text ? '' : 'italic text-subtle')}>{text || 'Missing'}</p>
      <LengthMeter value={text.length} max={scale} from={min} to={max} />
    </div>
  );
}

function ContentTab({ row }: { row: PageRow }) {
  const sig = row.page.signals;
  if (!sig) return <div className="rounded-xl border border-line p-5 text-sm text-muted">The page could not be read, so there is no content to inspect.</div>;
  const alt = sig.altQuality;
  const types = [...new Set(sig.jsonld.flatMap((b) => b.types))];
  const invalid = sig.jsonld.filter((b) => !b.valid);
  const og = ['og:title', 'og:description', 'og:image', 'og:url'] as const;
  const outline = sig.headings.filter((h) => h.level <= 4);
  const trust = [
    ['Privacy policy', sig.legalLinks.privacy], ['Terms', sig.legalLinks.terms], ['Contact page', sig.legalLinks.contact], ['Cookie notice', sig.legalLinks.cookies],
    ['Email shown', sig.emails.length > 0], ['Phone', sig.localHints.phone], ['Address', sig.localHints.address], ['KvK / BTW', sig.localHints.legalIds],
  ] as const;
  const af = sig.answerFirst;
  return (
    <div className="space-y-4">
      <Block title="Metadata" hint="What search results and link previews show.">
        <div className="space-y-4">
          <MetaField label="Title" text={sig.title} min={30} max={60} scale={90} />
          <MetaField label="Meta description" text={sig.description} min={70} max={155} scale={220} />
          <div>
            <div className="eyebrow mb-1.5">Open Graph / social</div>
            <div className="flex flex-wrap gap-1.5">
              {og.map((k) => <Flag key={k} ok={!!sig.og[k]} label={k} detail={sig.og[k]} />)}
              <Flag ok={!!sig.twitter['twitter:card']} label="twitter:card" detail={sig.twitter['twitter:card']} />
            </div>
          </div>
        </div>
      </Block>

      <Block title="Structure & depth" right={<span className="chip chip-neutral tnum">{row.words} words</span>}>
        <div className="space-y-4">
          <div>
            <div className="eyebrow mb-1">H1 · {sig.h1Count}</div>
            {sig.h1Count === 1 ? <p className="text-[13px]">{sig.headings.find((h) => h.level === 1)?.text}</p> : <p className="text-[13px]" style={{ color: 'var(--warn-ink)' }}>{sig.h1Count === 0 ? 'No H1 on the page' : `${sig.h1Count} H1 headings: ${sig.headings.filter((h) => h.level === 1).map((h) => `“${h.text.slice(0, 40)}”`).join(', ')}`}</p>}
          </div>
          <details className="group">
            <summary className="eyebrow inline-flex items-center gap-1 hover:text-ink"><Chevron size={12} className="chev" /> Heading outline ({outline.length})</summary>
            <ul className="mt-2 space-y-0.5 text-[12.5px]">
              {outline.map((h, i) => {
                const skip = i > 0 && h.level - outline[i - 1].level > 1;
                return (
                  <li key={i} className="flex items-baseline gap-2" style={{ paddingLeft: (h.level - 1) * 14 }}>
                    <span className="mono w-6 shrink-0 text-[10.5px] font-semibold" style={{ color: skip ? 'var(--warn-ink)' : 'var(--subtle)' }}>H{h.level}</span>
                    <span className="min-w-0 truncate" title={h.text}>{h.text || <i className="text-subtle">empty</i>}</span>
                    {skip && <span className="chip chip-warn !h-4 !px-1.5 !text-[10px]">skipped level</span>}
                  </li>
                );
              })}
              {outline.length === 0 && <li className="text-subtle">No headings</li>}
            </ul>
          </details>
          <div>
            <div className="flex items-baseline justify-between"><span className="eyebrow">Image alt text</span><span className="tnum text-[12px] text-muted">{alt.total ? `${alt.meaningful} / ${alt.total} images have meaningful alt` : 'no images'}</span></div>
            {alt.total > 0 && (
              <div className="mt-1.5 flex h-2 gap-0.5 overflow-hidden rounded-full bg-surface3">
                <span style={{ width: `${(alt.meaningful / alt.total) * 100}%`, background: 'var(--good)' }} />
                <span style={{ width: `${((alt.total - alt.meaningful) / alt.total) * 100}%`, background: 'var(--warn)' }} />
              </div>
            )}
            {alt.samples.length > 0 && <ul className="mono mt-2 space-y-1 text-[11.5px] text-muted">{alt.samples.slice(0, 4).map((x, i) => <li key={i} className="truncate" title={x}>{x}</li>)}</ul>}
          </div>
        </div>
      </Block>

      <Block title="GEO & schema" hint="How easily an AI assistant can quote and verify this page.">
        <div className="space-y-4">
          <div>
            <div className="eyebrow mb-1.5">Structured data (JSON-LD)</div>
            <div className="flex flex-wrap gap-1.5">
              {types.length ? types.map((t) => <span key={t} className="chip chip-accent mono !h-6 !text-[11px]">{t}</span>) : <span className="text-[13px] text-muted">None found</span>}
              {invalid.map((b, i) => <span key={i} className="chip chip-bad !h-6 !text-[11px]" title={b.error}>invalid block</span>)}
            </div>
          </div>
          <div>
            <div className="flex items-baseline justify-between"><span className="eyebrow">Answer-first sections</span><span className="tnum text-[12px] text-muted">{af.headings ? `${af.answered} / ${af.headings} open with a direct answer` : 'too few headed sections to judge'}</span></div>
            {af.headings > 0 && <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface3"><div className="h-full rounded-full" style={{ width: `${(af.answered / af.headings) * 100}%`, background: af.answered / af.headings >= 0.6 ? 'var(--good)' : 'var(--warn)' }} /></div>}
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[['Facts / figures', sig.facts.numbers], ['Named entities', sig.facts.entities], ['Outbound sources', sig.citations]].map(([l, v]) => (
              <div key={l as string} className="rounded-lg bg-surface2 px-2 py-2"><div className="tnum text-lg font-semibold">{v}</div><div className="text-[10.5px] text-subtle">{l}</div></div>
            ))}
          </div>
          <div>
            <div className="eyebrow mb-1.5">Trust & attribution on this page</div>
            <div className="flex flex-wrap gap-1.5">{trust.map(([l, ok]) => <Flag key={l} ok={ok} label={l} />)}<Flag ok={sig.socialLinks.length > 0} label={`${sig.socialLinks.length} social profile link(s)`} /></div>
            {sig.isArticleLike && <div className="mt-1.5 flex flex-wrap gap-1.5"><Flag ok={!!sig.datePublished} label="datePublished" /><Flag ok={!!sig.dateModified} label="dateModified" /></div>}
          </div>
        </div>
      </Block>
    </div>
  );
}

// ---------- tab: runtime (4.3) ----------
const MODERN = /\.(webp|avif|svg)(\?|$)/i;
function RuntimeTab({ row, s }: { row: PageRow; s: Snapshot }) {
  const rt = row.page.runtime;
  if (!rt) return <div className="flex items-start gap-3 rounded-xl border border-line p-5 text-sm text-muted"><Info size={16} className="mt-0.5 shrink-0" /> No browser telemetry for this page — the audit ran without a browser, the page did not load, or this snapshot predates the check. Re-audit to collect console, network and weight data.</div>;
  const primary = row.isPrimary;
  const psi = s.psi?.ok ? s.psi : null;
  const lcp = primary ? (psi?.lcpMs ?? s.localPerf?.lcpMs ?? rt.perf.lcpMs) : rt.perf.lcpMs;
  const labTbt = s.localPerf?.throttled ? (s.localPerf.tbtMs ?? null) : null;
  const tbt = primary ? (psi?.tbtMs ?? labTbt ?? rt.perf.tbtMs) : rt.perf.tbtMs;
  const cls = primary ? (psi?.cls ?? s.localPerf?.cls ?? rt.perf.cls) : rt.perf.cls;
  const src = primary ? (psi ? 'PageSpeed · mobile lab' : s.localPerf?.throttled ? 'local · Slow 4G, 4× CPU' : 'local · unthrottled') : 'local · unthrottled, indicative';
  const maxBytes = Math.max(1, ...rt.heavy.map((h) => h.bytes));
  const errs = rt.console;
  return (
    <div className="space-y-4">
      <Block title="Performance" hint={`${src}. ${primary ? '' : 'Speed scoring only uses the audited URL; these numbers are for comparison.'}`}>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <Metric label="LCP" value={lcp == null ? '—' : `${(lcp / 1000).toFixed(2)} s`} sub="≤ 2.5 s" tone={metricTone(lcp, 2500, 4000)} />
          <Metric label="TBT" value={tbt == null ? '—' : `${Math.round(tbt)} ms`} sub="≤ 200 ms" tone={metricTone(tbt, 200, 600)} />
          <Metric label="CLS" value={cls == null ? '—' : String(cls)} sub="≤ 0.1" tone={metricTone(cls, 0.1, 0.25)} />
          <Metric label="Page weight" value={fmtBytes(rt.totalBytes)} sub={`${rt.requests} requests`} tone={metricTone(rt.totalBytes / 1_048_576, 2, 4)} />
        </div>
      </Block>

      <Block title="Heaviest assets" hint="Largest files by transferred size. Over 200 KB, or an unmodern image over 100 KB, is worth optimising.">
        {rt.heavy.length === 0 ? <p className="text-sm text-muted">No size data captured.</p> : (
          <ul className="space-y-2.5">
            {rt.heavy.map((h) => {
              const flag = h.bytes >= 200 * 1024 || (h.type === 'image' && !MODERN.test(h.url) && h.bytes >= 100 * 1024);
              return (
                <li key={h.url}>
                  <div className="flex items-baseline justify-between gap-3 text-[12px]">
                    <span className="mono min-w-0 truncate" title={h.url}>{hostOf(h.url) === hostOf(s.url) ? shortUrl(h.url) : h.url.replace(/^https?:\/\//, '')}</span>
                    <span className="tnum shrink-0 font-semibold" style={{ color: flag ? 'var(--warn-ink)' : 'var(--muted)' }}>{fmtBytes(h.bytes)}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface3"><div className="h-full rounded-full" style={{ width: `${(h.bytes / maxBytes) * 100}%`, background: flag ? 'var(--warn)' : 'var(--subtle)' }} /></div><span className="w-14 shrink-0 text-[10.5px] uppercase tracking-wider text-subtle">{h.type}</span></div>
                </li>
              );
            })}
          </ul>
        )}
      </Block>

      <Block title="Console" hint="Errors, exceptions and warnings logged while this page loaded." right={<span className={'chip tnum ' + (errs.some((m) => m.kind !== 'warning') ? 'chip-bad' : 'chip-neutral')}>{errs.length}</span>}>
        {errs.length === 0 ? <p className="flex items-center gap-2 text-sm text-muted"><Check size={14} style={{ color: 'var(--good-ink)' }} /> Console is clean.</p> : (
          <ul className="space-y-2">
            {errs.map((m, i) => (
              <li key={i} className="rounded-lg border border-line bg-surface2 p-2.5">
                <div className="flex items-center gap-2"><span className={'chip !h-5 !text-[10.5px] ' + (m.kind === 'warning' ? 'chip-neutral' : 'chip-bad')}>{m.kind}</span>{m.count > 1 && <span className="tnum text-[11px] text-subtle">×{m.count}</span>}</div>
                <p className="mono mt-1.5 break-words text-[12px] leading-snug">{m.text}</p>
                {m.source && <p className="mono mt-1 break-all text-[11px] text-subtle">{m.source}</p>}
              </li>
            ))}
          </ul>
        )}
      </Block>

      <Block title="Failed requests" hint="Resources that returned an error or never loaded." right={<span className={'chip tnum ' + (rt.failed.length ? 'chip-warn' : 'chip-neutral')}>{rt.failed.length}</span>}>
        {rt.failed.length === 0 ? <p className="flex items-center gap-2 text-sm text-muted"><Check size={14} style={{ color: 'var(--good-ink)' }} /> Every resource loaded.</p> : (
          <ul className="space-y-1.5">
            {rt.failed.map((f) => (
              <li key={f.url} className="flex items-start gap-2 text-[12px]">
                <span className={'chip tnum !h-5 shrink-0 !text-[11px] ' + (f.status >= 500 || f.status === 0 ? 'chip-bad' : 'chip-warn')}>{f.status || 'ERR'}</span>
                <span className="w-14 shrink-0 pt-0.5 text-[10.5px] uppercase tracking-wider text-subtle">{f.type}</span>
                <span className="mono min-w-0 break-all">{f.url}{f.reason && <span className="text-subtle"> · {f.reason}</span>}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>
    </div>
  );
}

// ---------- the drawer ----------
export function Inspector({ row, rows, s, patterns, position, onClose, onStep, onShowPages, onOpenRule }: {
  row: PageRow; rows: PageRow[]; s: Snapshot; patterns: Pattern[]; position: { index: number; total: number };
  onClose: () => void; onStep: (dir: -1 | 1) => void; onShowPages: (p: Pattern) => void; onOpenRule: (id: string) => void;
}) {
  const fixesCount = useMemo(() => buildFixes(row, s, patterns).length, [row, s, patterns]);
  const [tab, setTab] = useState<Tab>('fixes');
  const closeRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setTab('fixes');
    scrollRef.current?.scrollTo({ top: 0 });
  }, [row.finalUrl]);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowDown' && (e.target as HTMLElement).tagName === 'BODY') onStep(1);
      else if (e.key === 'ArrowUp' && (e.target as HTMLElement).tagName === 'BODY') onStep(-1);
    };
    window.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', key);
    };
  }, [onClose, onStep]);

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'fixes', label: 'Fixes', badge: fixesCount },
    { id: 'content', label: 'Content & GEO' },
    { id: 'runtime', label: 'Console & network', badge: (row.consoleErrors ?? 0) + (row.failedRequests ?? 0) || undefined },
  ];
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`Page inspector: ${row.short}`}>
      <div className="drawer-backdrop absolute inset-0 bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <aside className="drawer-in relative flex h-full w-full max-w-[760px] flex-col border-l border-line bg-bg shadow-2xl">
        <header className="flex items-start gap-3 border-b border-line bg-surface px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex-1">
            <div className="eyebrow">Page inspector · {position.index + 1} of {position.total}</div>
            <a href={row.finalUrl} target="_blank" rel="noreferrer noopener" className="mono mt-1 flex items-center gap-1.5 break-all text-[13.5px] font-semibold hover:text-accent hover:underline">
              {row.finalUrl} <External size={13} className="shrink-0" />
            </a>
            {row.title && <p className="mt-0.5 truncate text-[12.5px] text-muted">{row.title}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button className="btn btn-ghost btn-sm !px-2" onClick={() => onStep(-1)} aria-label="Previous page" title="Previous page"><Chevron size={15} style={{ transform: 'rotate(-90deg)' }} /></button>
            <button className="btn btn-ghost btn-sm !px-2" onClick={() => onStep(1)} aria-label="Next page" title="Next page"><Chevron size={15} style={{ transform: 'rotate(90deg)' }} /></button>
            <button ref={closeRef} className="btn btn-sm !px-2" onClick={onClose} aria-label="Close inspector (Esc)"><X size={15} /></button>
          </div>
        </header>
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-5 sm:px-5">
          <Header row={row} rows={rows} s={s} />
          <div className="sticky top-0 z-10 -mx-4 mt-5 border-b border-line bg-bg/90 px-4 backdrop-blur sm:-mx-5 sm:px-5">
            <div className="flex gap-1" role="tablist">
              {tabs.map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={'-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-[13px] font-semibold transition-colors ' + (tab === t.id ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink')}>
                  {t.label}{t.badge ? <span className={'chip tnum !h-5 !px-1.5 !text-[11px] ' + (tab === t.id ? 'chip-accent' : 'chip-neutral')}>{t.badge}</span> : null}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4" role="tabpanel">
            {tab === 'fixes' && <FixesTab row={row} s={s} patterns={patterns} total={rows.filter((r) => r.score !== null).length} onShowPages={onShowPages} onOpenRule={onOpenRule} />}
            {tab === 'content' && <ContentTab row={row} />}
            {tab === 'runtime' && <RuntimeTab row={row} s={s} />}
          </div>
          <p className="mt-6 text-center text-[11px] text-subtle">{STATE_LABEL[row.state]} · scored with the same model as the site (gates, caps, 3 pillars). Site-wide files (robots.txt, sitemap, llms.txt) are not part of a page score.</p>
        </div>
      </aside>
    </div>
  );
}
