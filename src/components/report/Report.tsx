import { useEffect, useMemo, useState } from 'react';
import { computeScore, gradeFor } from '../../lib/audit/scoring';
import { SITE_SCOPE_RULES } from '../../lib/audit/taxonomy';
import { GROUPS_OF, GROUP_META, PILLAR_META, PILLAR_WEIGHTS, type Pillar, type Snapshot } from '../../lib/audit/types';
import { Alert, Arrow, Check, Chevron, Code, Download, Eye, Logo, PillarIcon, Refresh, Trend, X } from './icons';
import { Overview, sortTodo } from './Overview';
import { Technical } from './Technical';
import { applyEvent, fmtDate, Progress, runStream, ScoreGauge, ShareButton, ThemeToggle, toneOf, toneVars, type StepState } from './ui';

type Mode = 'overview' | 'technical';

// ---------- pillars ----------
function GroupRow({ name, score, est, rules, pages, fixed }: { name: string; score: number | null; est?: boolean; rules: Snapshot['rules']; pages: number; fixed: Set<string> }) {
  const [open, setOpen] = useState(false);
  const tone = score == null ? 'ok' : toneOf(score);
  const todo = rules.filter((r) => !fixed.has(r.id) && (r.status === 'fail' || r.status === 'warn')).sort((a, b) => b.gain - a.gain);
  return (
    <li>
      <button className="flex w-full items-center gap-2 rounded-md py-0.5 text-left text-[12px] hover:bg-surface3/60" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={!todo.length} title={todo.length ? `${todo.length} thing(s) to fix in this area` : 'Nothing to fix here'}>
        <Chevron size={11} className={'shrink-0 text-subtle transition-transform ' + (todo.length ? '' : 'opacity-30')} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
        <span className="min-w-0 flex-1 truncate text-muted">{name}{est && <span className="chip chip-warn ml-1.5 !h-4 !px-1.5 !text-[10px] align-middle" title="PageSpeed unavailable — estimated from a throttled local run">est.</span>}</span>
        {todo.length > 0 && <span className="tnum text-[10.5px] text-subtle">{todo.length}</span>}
        <span className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-surface3" aria-hidden>
          <span className="block h-full rounded-full" style={{ width: `${score ?? 0}%`, background: toneVars[tone].fill }} />
        </span>
        <span className="tnum w-7 shrink-0 text-right font-semibold" style={{ color: score == null ? 'var(--subtle)' : toneVars[tone].ink }}>{score ?? '—'}</span>
      </button>
      {open && (
        <ul className="mb-1.5 ml-4 mt-1 space-y-1 border-l border-line pl-3">
          {todo.map((r) => (
            <li key={r.id} className="flex items-start gap-2 text-[11.5px] leading-snug">
              <span className="mt-1 size-1.5 shrink-0 rounded-full" style={{ background: r.priority === 'P0' || r.status === 'fail' ? 'var(--bad)' : 'var(--warn)' }} aria-hidden />
              <span className="min-w-0 flex-1 text-muted">{r.title}</span>
              {r.affected.length > 1 && pages > 1 && !SITE_SCOPE_RULES.has(r.id) && <span className="tnum shrink-0 text-subtle">{r.affected.length}/{pages} pages</span>}
              <span className="tnum shrink-0 font-semibold" style={{ color: 'var(--good-ink)' }}>+{r.gain < 0.1 ? '<0.1' : r.gain}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Pillars({ snapshot, view, mode, fixed }: { snapshot: Snapshot; view: ReturnType<typeof computeScore>; mode: Mode; fixed: Set<string> }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:gap-3 md:grid-cols-3">
      {(Object.keys(PILLAR_META) as Pillar[]).map((p) => {
        const sc = view.pillars[p];
        const Icon = PillarIcon[p];
        const tone = sc == null ? 'ok' : toneOf(sc);
        const issues = snapshot.rules.filter((r) => r.pillar === p && !fixed.has(r.id) && (r.status === 'fail' || r.status === 'warn')).length;
        const caps = view.pillarCaps.filter((c) => c.pillar === p);
        const failedGates = snapshot.rules.filter((r) => r.pillar === p && r.gate && !fixed.has(r.id) && r.score !== null && r.score < 0.99);
        const penalty = view.gatePenalty[p];
        return (
          <div key={p} className="rounded-xl border border-line bg-surface2 p-3.5 sm:p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="grid size-7 shrink-0 place-content-center rounded-lg" style={{ background: toneVars[tone].soft, color: toneVars[tone].ink }}><Icon size={15} /></span>
                <span className="text-[14px] font-semibold leading-tight">{mode === 'technical' ? PILLAR_META[p].technical : PILLAR_META[p].name}</span>
              </div>
              <span className="tnum shrink-0 text-2xl font-semibold leading-none" style={{ color: sc == null ? 'var(--subtle)' : toneVars[tone].ink }}>{sc ?? '—'}</span>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface3" role="progressbar" aria-valuenow={sc ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={PILLAR_META[p].name}>
              <div className="h-full rounded-full" style={{ width: shown ? `${sc ?? 0}%` : 0, background: toneVars[tone].fill, transition: 'width .9s cubic-bezier(.2,.8,.2,1)' }} />
            </div>
            <div className="mt-2.5 min-h-[34px] text-[12px] leading-snug text-subtle">
              {mode === 'technical' ? `${Math.round(PILLAR_WEIGHTS[p] * 100)}% of overall · ${issues} to fix` : PILLAR_META[p].question}
            </div>
            <ul className="mt-3 space-y-1.5 border-t border-line pt-3">
              {GROUPS_OF[p].map((g) => <GroupRow key={g} name={GROUP_META[g].name} score={view.groups[g]} est={g === 'speed' && snapshot.telemetryStatus === 'partial'} rules={snapshot.rules.filter((r) => r.group === g)} pages={snapshot.pages.length} fixed={fixed} />)}
            </ul>
            {(penalty > 0 || caps.length > 0) && (
              <div className="mt-3 space-y-1.5 text-[11.5px] leading-snug">
                {penalty > 0 && (
                  <p className="text-muted" title="Baseline checks never add points when they pass, but each one that fails subtracts from this pillar.">
                    <span className="chip chip-warn tnum mr-1.5 !h-4 !px-1.5 !text-[10.5px]">−{Math.round(penalty)}</span>
                    Basics failing: {failedGates.map((r) => r.title.toLowerCase()).slice(0, 3).join(' · ')}{failedGates.length > 3 ? ` +${failedGates.length - 3}` : ''}
                  </p>
                )}
                {caps.map((c) => (
                  <p key={c.cap + c.reason} className="text-muted">
                    <span className="chip chip-bad tnum mr-1.5 !h-4 !px-1.5 !text-[10.5px]">max {c.cap}</span>
                    Held back (would be {c.from}): {c.reason}.
                  </p>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------- hero ----------
function Hero({ snapshot, view, fixed, mode }: { snapshot: Snapshot; view: ReturnType<typeof computeScore>; fixed: Set<string>; mode: Mode }) {
  const grade = gradeFor(view.overall);
  const simulating = fixed.size > 0;
  const top = useMemo(() => sortTodo(snapshot.rules).sort((a, b) => b.gain - a.gain).slice(0, 3), [snapshot.rules]);
  const origin = snapshot.score;
  return (
    <div className="card fade-up p-5 sm:p-7">
      <div className="flex flex-col items-center gap-6 md:flex-row md:items-center md:gap-8">
        <ScoreGauge score={view.overall} capped={view.capped} label={simulating ? 'projected' : 'out of 100'} />
        <div className="min-w-0 flex-1 text-center md:text-left">
          <div className="flex flex-wrap items-center justify-center gap-2 md:justify-start">
            <span className={'chip ' + toneVars[grade.tone].chip}>{grade.label}</span>
            {simulating && <span className="chip chip-neutral tnum">Now {origin.overall} → {view.overall} ({view.overall - origin.overall >= 0 ? '+' : ''}{view.overall - origin.overall})</span>}
          </div>
          <h1 className="mt-2.5 text-[26px] font-semibold leading-tight tracking-tight sm:text-3xl">
            <span className="break-all">{snapshot.host}</span> scores {view.overall}/100
          </h1>
          <p className="mt-1.5 max-w-xl text-[15px] leading-relaxed text-muted">{grade.blurb}</p>
          {top.length > 0 && !simulating && (
            <div className="mt-4 hidden md:block">
              <div className="eyebrow mb-1.5">Biggest wins available</div>
              <ul className="space-y-1.5">
                {top.map((r) => (
                  <li key={r.id} className="flex items-baseline gap-2 text-sm">
                    <span className="chip chip-good tnum !h-5 shrink-0 !text-[11px]">+{r.gain}</span>
                    <span className="truncate text-muted">{r.summary}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {view.capped && (
        <div className="mt-6 flex gap-3 rounded-xl border p-4" style={{ background: 'var(--bad-soft)', borderColor: 'var(--bad)' }} role="alert">
          <Alert size={20} className="mt-0.5 shrink-0" style={{ color: 'var(--bad-ink)' }} />
          <div className="text-sm leading-relaxed">
            <div className="font-semibold" style={{ color: 'var(--bad-ink)' }}>Score capped at 40 — a blocker overrides everything else</div>
            <p className="mt-0.5 text-muted">
              Without it this site would score <strong className="text-ink">{view.uncapped}</strong>. Fix: {view.capReasons.map((t, i) => <span key={i}>{i > 0 ? ' · ' : ''}<em className="not-italic font-medium text-ink">{t}</em></span>)}.
            </p>
          </div>
        </div>
      )}

      {(view.unmeasured?.length ?? 0) > 0 && (
        <p className="mt-4 text-[12.5px] leading-relaxed text-subtle">
          <span className="font-semibold text-muted">Not in this score (could not be measured): </span>
          {view.unmeasured!.map((u) => u.title).join(' · ')}.
        </p>
      )}

      {snapshot.telemetryStatus === 'partial' && (
        <div className="mt-6 flex gap-3 rounded-xl border p-4" style={{ background: 'var(--warn-soft)', borderColor: 'var(--warn)' }} role="note">
          <Alert size={20} className="mt-0.5 shrink-0" style={{ color: 'var(--warn-ink)' }} />
          <div className="text-sm leading-relaxed">
            <div className="font-semibold" style={{ color: 'var(--warn-ink)' }}>Speed numbers are estimates</div>
            <p className="mt-0.5 text-muted">
              Google PageSpeed was unavailable, so loading speed, blocking time and accessibility come from our own throttled lab run (Slow 4G, 4× slower CPU) and basic HTML checks. Add a <span className="mono">PAGESPEED_API_KEY</span> and re-audit for official numbers — the Speed &amp; Core Web Vitals score may move.
            </p>
          </div>
        </div>
      )}

      <div className="mt-6"><Pillars snapshot={snapshot} view={view} mode={mode} fixed={fixed} /></div>
    </div>
  );
}

// ---------- diff ----------
function DiffBanner({ snapshot }: { snapshot: Snapshot }) {
  const d = snapshot.diff;
  const [open, setOpen] = useState(false);
  if (!d) return null;
  const up = d.scoreDelta > 0;
  const flat = d.scoreDelta === 0;
  return (
    <div className="card-flat fade-up overflow-hidden" style={{ borderColor: up ? 'var(--good)' : flat ? undefined : 'var(--bad)' }}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-content-center rounded-xl" style={{ background: up ? 'var(--good-soft)' : 'var(--surface-3)', color: up ? 'var(--good-ink)' : 'var(--muted)' }}><Trend size={20} /></span>
          <div>
            <div className="eyebrow">Re-audit result</div>
            <div className="tnum flex items-baseline gap-2 text-2xl font-semibold">
              {d.previousScore} <Arrow size={18} className="self-center text-subtle" /> {snapshot.score.overall}
              <span className="text-base" style={{ color: up ? 'var(--good-ink)' : flat ? 'var(--muted)' : 'var(--bad-ink)' }}>{d.scoreDelta > 0 ? '+' : ''}{d.scoreDelta}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="chip chip-good"><Check size={12} /> {d.fixed.length} fixed</span>
          <span className="chip chip-warn"><Alert size={12} /> {d.stillFailing.length} still failing</span>
          <span className={'chip ' + (d.regressions.length ? 'chip-bad' : 'chip-neutral')}><X size={12} /> {d.regressions.length} new issue{d.regressions.length === 1 ? '' : 's'}</span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <a className="btn btn-sm btn-ghost" href={`/report/${d.previousId}`}>Previous report</a>
          <button className="btn btn-sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>Details <Chevron size={14} style={{ transform: open ? 'rotate(90deg)' : undefined }} /></button>
        </div>
      </div>
      {open && (
        <div className="grid gap-4 border-t border-line p-4 sm:grid-cols-3 sm:p-5">
          {([
            ['Fixed', d.fixed, 'var(--good-ink)', Check],
            ['Still failing', d.stillFailing, 'var(--warn-ink)', Alert],
            ['New regressions', d.regressions, 'var(--bad-ink)', X],
          ] as const).map(([title, list, color, Icon]) => (
            <div key={title}>
              <div className="eyebrow mb-2" style={{ color }}>{title} ({list.length})</div>
              {list.length === 0 ? <p className="text-sm text-subtle">None</p> : (
                <ul className="space-y-1.5 text-sm">{list.map((x) => <li key={x.id} className="flex gap-2"><Icon size={14} className="mt-1 shrink-0" style={{ color }} />{x.title}</li>)}</ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- simulator bar ----------
function SimulatorBar({ snapshot, view, fixed, reset }: { snapshot: Snapshot; view: ReturnType<typeof computeScore>; fixed: Set<string>; reset: () => void }) {
  if (!fixed.size) return null;
  const before = snapshot.score.overall;
  const delta = view.overall - before;
  const removesCap = snapshot.score.capped && !view.capped;
  return (
    <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      <div className="card fade-up flex w-full max-w-2xl flex-wrap items-center gap-x-5 gap-y-2 !rounded-2xl px-4 py-3 backdrop-blur" style={{ background: 'color-mix(in srgb, var(--surface) 92%, transparent)' }} role="status" aria-live="polite">
        <div className="flex items-center gap-3">
          <span className="tnum text-xl font-semibold text-muted">{before}</span>
          <Arrow size={18} className="text-subtle" />
          <span className="tnum text-3xl font-semibold leading-none" style={{ color: toneVars[toneOf(view.overall)].ink }}>{view.overall}</span>
          <span className="chip chip-good tnum">+{delta}</span>
        </div>
        <div className="min-w-0 flex-1 text-[12.5px] leading-snug text-muted">
          Projected after {fixed.size} fix{fixed.size === 1 ? '' : 'es'}.{removesCap && <strong className="text-ink"> Removes the score cap.</strong>}
        </div>
        <button className="btn btn-sm" onClick={reset}>Reset</button>
      </div>
    </div>
  );
}

// ---------- root ----------
export default function Report({ snapshot }: { snapshot: Snapshot }) {
  const [mode, setMode] = useState<Mode>('overview');
  const [fixed, setFixed] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [run, setRun] = useState<Record<string, StepState> | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    try {
      const h = location.hash.replace('#', '');
      const stored = localStorage.getItem('mode');
      if (h === 'technical' || h === 'overview') setMode(h);
      else if (stored === 'technical') setMode('technical');
    } catch {
      /* ignore */
    }
  }, []);

  const switchMode = (m: Mode) => {
    setMode(m);
    try {
      localStorage.setItem('mode', m);
      history.replaceState(null, '', '#' + m);
    } catch {
      /* ignore */
    }
  };

  const view = useMemo(() => (fixed.size ? computeScore(snapshot.rules, fixed) : snapshot.score), [fixed, snapshot]);

  const downloadSnapshot = (id: string) => {
    const a = document.createElement('a');
    a.href = `/api/snapshot/${id}`;
    a.download = `audit-${snapshot.host}-${id}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const reaudit = async () => {
    setErr('');
    setRun({});
    try {
      const id = await runStream('/api/reaudit', { id: snapshot.id }, (e) => setRun((p) => applyEvent(p ?? {}, e)));
      location.href = `/report/${id}${location.hash || ''}`;
    } catch (e: any) {
      setErr(e?.message || 'Re-audit failed.');
      setRun(null);
    }
  };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line backdrop-blur" style={{ background: 'color-mix(in srgb, var(--bg) 82%, transparent)' }}>
        <div className="mx-auto flex max-w-6xl items-center gap-x-2 px-3 py-2.5 sm:gap-x-4 sm:px-6">
          <a href="/" className="flex items-center gap-2.5 font-semibold tracking-tight"><Logo size={26} /><span className="hidden sm:inline">SEO·GEO Reporter</span></a>
          <div className="hidden min-w-0 items-center gap-2 text-xs text-subtle lg:flex">
            <span className="mono truncate rounded-md bg-surface2 px-2 py-1 text-muted">{snapshot.url}</span>
            <span>{fmtDate(snapshot.createdAt)} · {(snapshot.durationMs / 1000).toFixed(0)}s</span>
          </div>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <div className="seg" role="group" aria-label="Report view">
              <button aria-pressed={mode === 'overview'} onClick={() => switchMode('overview')}><Eye size={15} /> Overview</button>
              <button aria-pressed={mode === 'technical'} onClick={() => switchMode('technical')}><Code size={15} /> Technical</button>
            </div>
            <button className="btn btn-primary" onClick={reaudit} disabled={!!run}><Refresh size={15} className={run ? 'spin' : ''} /> <span className="hidden sm:inline">Re-audit</span></button>
            <button className="btn btn-ghost" onClick={() => downloadSnapshot(snapshot.id)}><Download size={15} /> Full export</button>
            <ShareButton url={snapshot.url} />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 pb-36 pt-6 sm:px-6">
        {err && <div className="card-flat flex items-center gap-2 p-3 text-sm" style={{ borderColor: 'var(--bad)', color: 'var(--bad-ink)' }} role="alert"><Alert size={16} /> {err}</div>}
        <DiffBanner snapshot={snapshot} />
        <Hero snapshot={snapshot} view={view} fixed={fixed} mode={mode} />
        {mode === 'overview' ? (
          <Overview
            snapshot={snapshot}
            fixed={fixed}
            setFixed={setFixed}
            onViewCode={(id) => {
              switchMode('technical');
              setFocus({ id, n: Date.now() });
              window.scrollTo({ top: 0 });
            }}
          />
        ) : (
          <Technical snapshot={snapshot} focus={focus} />
        )}
        <footer className="pt-6 text-center text-xs text-subtle">
          Deterministic scoring · {snapshot.pages.length} pages sampled · snapshot <span className="mono">{snapshot.id}</span>
        </footer>
      </main>

      <SimulatorBar snapshot={snapshot} view={view} fixed={fixed} reset={() => setFixed(new Set())} />

      {run && (
        <div className="fixed inset-0 z-50 grid place-content-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-[min(92vw,460px)]"><Progress steps={run} /></div>
        </div>
      )}
    </div>
  );
}
