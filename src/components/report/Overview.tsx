import { useMemo, useState, type ReactNode } from 'react';
import type { AiResult, AiStatus, Pillar, RuleResult, Snapshot } from '../../lib/audit/types';
import { PILLAR_META } from '../../lib/audit/types';
import { buildRoadmap } from '../../lib/audit/roadmap';
import { BotMatrix } from './Bots';
import { Alert, Arrow, Check, Chevron, Code, Copy, Download, External, PillarIcon, Sparkle } from './icons';
import { SITE_SCOPE_RULES } from '../../lib/audit/taxonomy';
import { splitByImpact } from '../../lib/audit/impact';
import { Section } from './ui';

const PRIORITY_ORDER = { P0: 0, P1: 1, P2: 2 } as const;

export function sortTodo(rules: RuleResult[]): RuleResult[] {
  return rules
    .filter((r) => r.status === 'fail' || r.status === 'warn')
    .sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || b.gain - a.gain);
}

// ---------- developer brief ----------
export function buildBrief(s: Snapshot, todo: RuleResult[]): string {
  const lines = [
    `# SEO & AI-visibility fixes for ${s.host}`,
    `Audited ${new Date(s.createdAt).toLocaleDateString()} · score ${s.score.overall}/100${s.score.capped ? ' (capped at 40 by a blocker)' : ''}`,
    `Technical ${s.score.pillars.technical ?? '—'} · On-page ${s.score.pillars.onpage ?? '—'} · AI answers ${s.score.pillars.geo ?? '—'}${s.score.pillarCaps.length ? ` · capped: ${s.score.pillarCaps.map((c) => `${PILLAR_META[c.pillar].name} ≤ ${c.cap} (${c.reason})`).join('; ')}` : ''}`,
    '',
  ];
  if (s.telemetryStatus === 'partial') lines.push('> Speed numbers are a local throttled estimate (PageSpeed was unavailable) — re-check with a PageSpeed key.', '');
  for (const t of buildRoadmap(s.rules)) {
    const items = t.items.filter((r) => todo.some((x) => x.id === r.id));
    if (!items.length) continue;
    lines.push(`## ${t.when}: ${t.title} (→ ${t.scoreAfter}/100)`);
    for (const r of items) {
      lines.push(`- [ ] **${r.title}** [${r.priority}] (+${r.gain} pts)${r.templateIssue ? ' · template-wide: one fix covers all pages' : ''} — ${r.summary}`);
      if (r.found) lines.push(`  - Found: ${r.found}`);
      lines.push(`  - Pass condition: ${r.target}`);
      for (const st of r.steps.slice(0, 3)) lines.push(`  - ${st}`);
    }
    lines.push('');
  }
  lines.push('Copy-paste code for each item is in the Technical view of the report.');
  return lines.join('\n');
}

// ---------- action list ----------
function ActionItem({ rule, pages, checked, onToggle, onViewCode }: { rule: RuleResult; pages: number; checked: boolean; onToggle: () => void; onViewCode: () => void }) {
  const [open, setOpen] = useState(false);
  const Icon = PillarIcon[rule.pillar];
  return (
    <li className={'transition-colors ' + (checked ? 'bg-accent/5' : '')}>
      <div className="flex items-start gap-3 px-4 py-3.5">
        <input type="checkbox" className="chk mt-0.5" checked={checked} onChange={onToggle} aria-label={`Mark as fixed: ${rule.summary}`} />
        <button className="min-w-0 flex-1 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <div className={'text-[14.5px] font-medium leading-snug ' + (checked ? 'text-muted line-through decoration-subtle' : '')}>{rule.summary}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-subtle">
            <Icon size={12} /> {PILLAR_META[rule.pillar].name}
            <span aria-hidden>·</span>
            <span>{rule.title}</span>
            {!SITE_SCOPE_RULES.has(rule.id) && rule.affected.length > 1 && pages > 1 && <span className="chip chip-neutral tnum !h-5 !text-[10.5px]" title="Pages where this problem was found">{rule.affected.length} / {pages} pages</span>}
            {rule.templateIssue && <span className="chip chip-accent !h-5 !text-[10.5px]" title={`One template fix covers ${rule.affected.length} pages`}>High-leverage template fix</span>}
            <span className="chip chip-good tnum !h-5 !text-[11px] sm:hidden">+{rule.gain < 0.1 ? '<0.1' : rule.gain} pts</span>
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          <span className="chip chip-good tnum hidden sm:inline-flex" title="Estimated overall score gain when this is fixed">+{rule.gain < 0.1 ? '<0.1' : rule.gain} pts</span>
          <button className="btn btn-ghost btn-sm !px-1.5 max-sm:!hidden" onClick={() => setOpen((o) => !o)} aria-label={open ? 'Collapse' : 'Expand'}>
            <Chevron size={16} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
          </button>
        </div>
      </div>
      {open && (
        <div className="space-y-3 px-4 pb-4 text-sm sm:pl-[3.1rem]">
          <p className="leading-relaxed text-muted"><span className="font-semibold text-ink">Why it matters: </span>{rule.why}</p>
          {rule.steps.length > 0 && (
            <div>
              <div className="eyebrow mb-1">What to do</div>
              <ul className="list-disc space-y-1 pl-5 leading-relaxed marker:text-subtle">
                {rule.steps.slice(0, 4).map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </div>
          )}
          {rule.code.length > 0 && (
            <button className="btn btn-sm" onClick={onViewCode}><Code size={14} /> Show the code for your developer <Arrow size={14} /></button>
          )}
        </div>
      )}
    </li>
  );
}

/** One titled card of action items; `collapsible` hides the list behind its header. */
function ActionGroup({ dot, title, hint, badge, collapsible, defaultOpen = true, children }: { dot: string; title: string; hint: string; badge?: string; collapsible?: boolean; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const head = (
    <>
      <span className="size-2 shrink-0 rounded-full" style={{ background: dot }} />
      <span className="text-sm font-semibold">{title}</span>
      {badge && <span className="chip chip-good tnum !h-5 !text-[11px]">{badge}</span>}
      <span className="min-w-0 flex-1 text-xs text-subtle sm:basis-auto">{hint}</span>
      {collapsible && <Chevron size={14} className="shrink-0 text-subtle" style={{ transform: open ? 'rotate(90deg)' : undefined }} />}
    </>
  );
  return (
    <div className="card-flat overflow-hidden">
      {collapsible ? (
        <button className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface2 px-4 py-2.5 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open} style={open ? undefined : { borderBottomColor: 'transparent' }}>{head}</button>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface2 px-4 py-2.5">{head}</div>
      )}
      {open && <ul className="divide-y divide-line">{children}</ul>}
    </div>
  );
}

export function ActionList({ snapshot, fixed, setFixed, onViewCode }: { snapshot: Snapshot; fixed: Set<string>; setFixed: (s: Set<string>) => void; onViewCode: (id: string) => void }) {
  const [pillar, setPillar] = useState<Pillar | 'all'>('all');
  const [group, setGroup] = useState<'impact' | 'roadmap'>('impact');
  const [copied, setCopied] = useState(false);
  const todoAll = useMemo(() => sortTodo(snapshot.rules), [snapshot.rules]);
  const todo = pillar === 'all' ? todoAll : todoAll.filter((r) => r.pillar === pillar);
  const split = useMemo(() => splitByImpact(todo, snapshot.rules), [todo, snapshot.rules]);
  const roadmap = useMemo(() => buildRoadmap(snapshot.rules), [snapshot.rules]);

  const toggle = (id: string) => {
    const n = new Set(fixed);
    n.has(id) ? n.delete(id) : n.add(id);
    setFixed(n);
  };
  const copyBrief = async () => {
    try {
      await navigator.clipboard.writeText(buildBrief(snapshot, todoAll));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  if (!todoAll.length) {
    return (
      <div className="card-flat p-6 text-center">
        <div className="mx-auto mb-2 grid size-10 place-content-center rounded-full" style={{ background: 'var(--good-soft)', color: 'var(--good-ink)' }}><Check size={20} /></div>
        <div className="font-semibold">Nothing left to fix</div>
        <p className="text-sm text-muted">Every measurable check passes. Re-audit after your next release to stay there.</p>
      </div>
    );
  }

  return (
    <Section
      title="What to fix, in order"
      hint="Ranked by how many points each fix adds to your score. Tick items as you plan them — the preview at the bottom shows where you would land."
      right={
        <div className="flex flex-wrap items-center gap-2">
          <div className="seg" role="group" aria-label="Group fixes by">
            <button aria-pressed={group === 'impact'} onClick={() => setGroup('impact')}>By impact</button>
            <button aria-pressed={group === 'roadmap'} onClick={() => setGroup('roadmap')}>Roadmap</button>
          </div>
          <button className="btn btn-sm" onClick={copyBrief}>{copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy brief for developer</>}</button>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap gap-1.5">
        {(['all', ...(Object.keys(PILLAR_META) as Pillar[])] as const).map((p) => {
          const n = p === 'all' ? todoAll.length : todoAll.filter((r) => r.pillar === p).length;
          return (
            <button key={p} onClick={() => setPillar(p)} aria-pressed={pillar === p} className={'chip !h-7 cursor-pointer border ' + (pillar === p ? 'chip-accent !border-accent/40' : 'chip-neutral !border-line hover:!text-ink')}>
              {p === 'all' ? 'All' : PILLAR_META[p].name} <span className="tnum opacity-70">{n}</span>
            </button>
          );
        })}
      </div>
      {group === 'roadmap' ? (
        <div className="space-y-4">
          {roadmap.map((t) => {
            const items = t.items.filter((r) => pillar === 'all' || r.pillar === pillar);
            if (!items.length) return null;
            return (
              <div key={t.id} className="card-flat overflow-hidden">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface2 px-4 py-2.5">
                  <span className="chip chip-accent !h-5 !text-[10.5px]">{t.when}</span>
                  <span className="text-sm font-semibold">{t.title}</span>
                  <span className="text-xs text-subtle">{t.blurb}</span>
                  <span className="tnum ml-auto text-xs text-muted" title="Score if every item up to and including this step is done">→ {t.scoreAfter}/100 {t.gain > 0 && <span style={{ color: 'var(--good-ink)' }}>(+{t.gain})</span>}</span>
                </div>
                <ul className="divide-y divide-line">
                  {items.map((r) => <ActionItem key={r.id} rule={r} pages={snapshot.pages.length} checked={fixed.has(r.id)} onToggle={() => toggle(r.id)} onViewCode={() => onViewCode(r.id)} />)}
                </ul>
              </div>
            );
          })}
        </div>
      ) : (
      <div className="space-y-4">
        {split.blockers.length > 0 && (
          <ActionGroup dot="var(--bad)" title="Blocking you — fix first" hint="Until these are fixed your whole score is capped at 40.">
            {split.blockers.map((r) => <ActionItem key={r.id} rule={r} pages={snapshot.pages.length} checked={fixed.has(r.id)} onToggle={() => toggle(r.id)} onViewCode={() => onViewCode(r.id)} />)}
          </ActionGroup>
        )}
        {split.top.length > 0 && (
          <ActionGroup dot="var(--good)" title="Biggest wins" badge={`+${split.topGain} pts`} hint={`${split.top.length} fix${split.top.length === 1 ? '' : 'es'} carry most of the points still available.`}>
            {split.top.map((r) => <ActionItem key={r.id} rule={r} pages={snapshot.pages.length} checked={fixed.has(r.id)} onToggle={() => toggle(r.id)} onViewCode={() => onViewCode(r.id)} />)}
          </ActionGroup>
        )}
        {split.rest.length > 0 && (
          <ActionGroup
            key={split.top.length === 0 ? 'all' : 'rest'}
            dot="var(--subtle)"
            collapsible
            defaultOpen={split.top.length === 0 && split.blockers.length === 0}
            title={split.top.length || split.blockers.length ? `Smaller improvements (${split.rest.length})` : `Improvements (${split.rest.length})`}
            badge={`+${split.restGain} pts together`}
            hint="Each is worth about half a point or less — do them when you are in the file anyway."
          >
            {split.rest.map((r) => <ActionItem key={r.id} rule={r} pages={snapshot.pages.length} checked={fixed.has(r.id)} onToggle={() => toggle(r.id)} onViewCode={() => onViewCode(r.id)} />)}
          </ActionGroup>
        )}
      </div>
      )}
    </Section>
  );
}

// ---------- AI insights ----------
export function AiInsights({ ai, status }: { ai: AiResult | null; status: AiStatus }) {
  if (!ai) {
    return (
      <div className="card-flat flex items-start gap-3 p-4">
        <span className="mt-0.5 grid size-8 shrink-0 place-content-center rounded-lg bg-surface3 text-subtle"><Sparkle size={16} /></span>
        <div>
          <div className="text-sm font-semibold">AI writing suggestions {status.state === 'disabled' ? 'are switched off' : 'unavailable'}</div>
          <p className="mt-0.5 text-sm text-muted">{status.message}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="mb-2 flex items-center gap-2"><Sparkle size={16} style={{ color: 'var(--accent-2)' }} /><span className="text-sm font-semibold">How an AI assistant sees this page</span></div>
        <p className="text-[15px] leading-relaxed">{ai.geoVerdict}</p>
        {(ai.strengths.length > 0 || ai.gaps.length > 0) && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {ai.strengths.length > 0 && (
              <div>
                <div className="eyebrow mb-1.5" style={{ color: 'var(--good-ink)' }}>Working for you</div>
                <ul className="space-y-1.5 text-sm">{ai.strengths.map((t, i) => <li key={i} className="flex gap-2"><Check size={14} className="mt-1 shrink-0" style={{ color: 'var(--good-ink)' }} />{t}</li>)}</ul>
              </div>
            )}
            {ai.gaps.length > 0 && (
              <div>
                <div className="eyebrow mb-1.5" style={{ color: 'var(--warn-ink)' }}>Missing</div>
                <ul className="space-y-1.5 text-sm">{ai.gaps.map((t, i) => <li key={i} className="flex gap-2"><Alert size={14} className="mt-1 shrink-0" style={{ color: 'var(--warn-ink)' }} />{t}</li>)}</ul>
              </div>
            )}
          </div>
        )}
      </div>

      {ai.rewrites.length > 0 && (
        <div>
          <div className="mb-2 text-sm font-semibold">Suggested wording <span className="font-normal text-subtle">— answer-first drafts built from your own page text</span></div>
          <div className="grid gap-3 lg:grid-cols-2">
            {ai.rewrites.map((r, i) => (
              <div key={i} className="card-flat p-4">
                <div className="text-xs text-subtle line-through decoration-subtle/60">{r.heading}</div>
                <div className="mt-1 text-[15px] font-semibold leading-snug">{r.rewrittenHeading}</div>
                <p className="mt-2 text-sm leading-relaxed text-muted">{r.answer}</p>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-subtle" title={r.basedOn}>Based on: “{r.basedOn}”</span>
                  <CopyMini text={`${r.rewrittenHeading}\n\n${r.answer}`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {ai.faq.length > 0 && (
        <div className="card-flat p-4">
          <div className="mb-2 text-sm font-semibold">Questions your page already answers</div>
          <dl className="space-y-3 text-sm">
            {ai.faq.map((f, i) => (<div key={i}><dt className="font-medium">{f.q}</dt><dd className="mt-0.5 text-muted">{f.a}</dd></div>))}
          </dl>
        </div>
      )}
      <p className="text-xs text-subtle">{status.message}</p>
    </div>
  );
}

function CopyMini({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button className="btn btn-sm shrink-0" onClick={async () => { try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* ignore */ } }}>
      {ok ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
    </button>
  );
}

// ---------- next steps ----------
function useChecked(key: string): [Set<string>, (id: string) => void] {
  const [set, setSet] = useState<Set<string>>(() => {
    if (typeof localStorage === 'undefined') return new Set();
    try {
      return new Set(JSON.parse(localStorage.getItem(key) || '[]'));
    } catch {
      return new Set();
    }
  });
  const toggle = (id: string) => {
    const n = new Set(set);
    n.has(id) ? n.delete(id) : n.add(id);
    setSet(n);
    try {
      localStorage.setItem(key, JSON.stringify([...n]));
    } catch {
      /* ignore */
    }
  };
  return [set, toggle];
}

export function NextSteps({ snapshot }: { snapshot: Snapshot }) {
  const [done, toggle] = useChecked('next:' + snapshot.host);
  const enc = encodeURIComponent(snapshot.url);
  const waf = snapshot.bots.some((b) => b.verdict === 'waf_blocked');
  const items: { id: string; title: string; text: ReactNode; href: string; cta: string; show?: boolean; tag?: string }[] = [
    { id: 'gsc', title: 'Google Search Console', text: 'Verify your domain, submit the sitemap and use URL Inspection → “Request indexing” on fixed pages. The Performance report also shows AI Overviews / AI Mode impressions.', href: 'https://search.google.com/search-console', cta: 'Open Search Console' },
    { id: 'bing', title: 'Bing Webmaster Tools + IndexNow', text: 'Import your site from Search Console, submit the sitemap and enable IndexNow so changes are picked up in minutes. Bing’s index also feeds several AI assistants.', href: 'https://www.bing.com/webmasters', cta: 'Open Bing Webmaster' },
    { id: 'rich', title: 'Rich Results Test', text: 'Paste your new JSON-LD before and after publishing to confirm Google reads it with zero errors.', href: `https://search.google.com/test/rich-results?url=${enc}`, cta: 'Test this URL' },
    { id: 'psi', title: 'PageSpeed Insights', text: 'See the full Lighthouse report with field data and a per-issue breakdown for speed fixes.', href: `https://pagespeed.web.dev/analysis?url=${enc}`, cta: 'Open full report' },
    { id: 'gbp', title: 'Google Business Profile', text: snapshot.isLocalBusiness ? 'We found local-business signals on your site. Claim and complete your profile — name, address, phone, hours — and keep it identical to your website.' : 'Only relevant if you serve customers in a physical area. Claim your profile so maps and local AI answers use correct details.', href: 'https://business.google.com', cta: 'Open Business Profile', tag: snapshot.isLocalBusiness ? 'Recommended' : 'If you serve local customers' },
    { id: 'cf', title: 'Cloudflare AI Crawl Control', text: 'Your firewall is rejecting AI search crawlers. In Cloudflare: Security → Bots → AI Crawl Control → set OAI-SearchBot, ChatGPT-User, PerplexityBot and Claude-SearchBot to Allow.', href: 'https://dash.cloudflare.com/?to=/:account/:zone/ai-crawl-control', cta: 'Open Cloudflare', show: waf, tag: 'Action needed' },
  ];
  const shown = items.filter((i) => i.show !== false);
  return (
    <Section title="After you deploy" hint="Fixes only count once search engines and AI tools re-crawl you. A short checklist:">
      <div className="card-flat divide-y divide-line">
        {shown.map((it) => (
          <div key={it.id} className="flex flex-wrap items-start gap-3 px-4 py-3.5 sm:flex-nowrap">
            <input type="checkbox" className="chk mt-0.5" checked={done.has(it.id)} onChange={() => toggle(it.id)} aria-label={`Done: ${it.title}`} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={'text-sm font-semibold ' + (done.has(it.id) ? 'text-muted line-through' : '')}>{it.title}</span>
                {it.tag && <span className={'chip !h-5 !text-[10.5px] ' + (it.tag === 'Action needed' ? 'chip-bad' : 'chip-accent')}>{it.tag}</span>}
              </div>
              <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{it.text}</p>
            </div>
            <a className="btn btn-sm" href={it.href} target="_blank" rel="noreferrer noopener">{it.cta} <External size={13} /></a>
          </div>
        ))}
        <div className="flex items-center gap-3 bg-surface2 px-4 py-3 text-[13px] text-muted">
          <Trend /> After deploying, hit <strong className="text-ink">Re-audit</strong> at the top: we’ll show what is fixed, what still fails and your new score.
        </div>
      </div>
    </Section>
  );
}
const Trend = () => <span className="grid size-5 place-content-center rounded-full bg-accent/15 text-accent"><Arrow size={12} /></span>;

// ---------- overview root ----------
export function Overview({ snapshot, fixed, setFixed, onViewCode }: { snapshot: Snapshot; fixed: Set<string>; setFixed: (s: Set<string>) => void; onViewCode: (id: string) => void }) {
  const passed = snapshot.rules.filter((r) => r.status === 'pass');
  return (
    <div className="space-y-10">
      <ActionList snapshot={snapshot} fixed={fixed} setFixed={setFixed} onViewCode={onViewCode} />

      <Section title="Can AI assistants use your site?" hint="We knocked on your door as each crawler — both by reading robots.txt and by sending a real request, which catches firewalls that block bots silently.">
        <BotMatrix bots={snapshot.bots} />
      </Section>

      <Section title="AI view of your page" hint="Drafts you can edit — never published for you.">
        <AiInsights ai={snapshot.ai} status={snapshot.aiStatus} />
      </Section>

      {passed.length > 0 && (
        <Section title={`What’s already working (${passed.length})`}>
          <details className="card-flat">
            <summary className="flex items-center justify-between px-4 py-3 text-sm font-medium"><span>Show checks you pass</span><Chevron size={16} /></summary>
            <ul className="grid gap-x-6 gap-y-2 border-t border-line p-4 sm:grid-cols-2">
              {passed.map((r) => (
                <li key={r.id} className="flex gap-2 text-sm"><Check size={15} className="mt-0.5 shrink-0" style={{ color: 'var(--good-ink)' }} />{r.title}</li>
              ))}
            </ul>
          </details>
        </Section>
      )}

      <NextSteps snapshot={snapshot} />
    </div>
  );
}
