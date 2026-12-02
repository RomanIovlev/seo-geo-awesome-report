import { useEffect, useRef, useState, type ReactNode } from 'react';
import { gradeFor } from '../../lib/audit/scoring';
import type { RuleResult, StepId, StreamEvent } from '../../lib/audit/types';
import { Alert, Check, Copy, Minus, Moon, Sun, X } from './icons';

// ---------- tone helpers ----------
export type Tone = 'good' | 'ok' | 'warn' | 'bad';

export const toneVars: Record<Tone, { fill: string; ink: string; soft: string; chip: string }> = {
  good: { fill: 'var(--good)', ink: 'var(--good-ink)', soft: 'var(--good-soft)', chip: 'chip-good' },
  ok: { fill: 'var(--accent)', ink: 'var(--accent)', soft: 'var(--accent-soft)', chip: 'chip-accent' },
  warn: { fill: 'var(--warn)', ink: 'var(--warn-ink)', soft: 'var(--warn-soft)', chip: 'chip-warn' },
  bad: { fill: 'var(--bad)', ink: 'var(--bad-ink)', soft: 'var(--bad-soft)', chip: 'chip-bad' },
};

export const toneOf = (score: number): Tone => gradeFor(score).tone;

export const PRIORITY_LABEL = { P0: 'Critical', P1: 'Important', P2: 'Nice to have' } as const;
export const PRIORITY_CHIP = { P0: 'chip-bad', P1: 'chip-warn', P2: 'chip-neutral' } as const;

export function StatusChip({ status }: { status: RuleResult['status'] }) {
  if (status === 'pass') return <span className="chip chip-good"><Check size={12} /> Passed</span>;
  if (status === 'warn') return <span className="chip chip-warn"><Alert size={12} /> Improve</span>;
  if (status === 'fail') return <span className="chip chip-bad"><X size={12} /> Failing</span>;
  return <span className="chip chip-neutral"><Minus size={12} /> Not measured</span>;
}

// ---------- count-up ----------
export function useCountUp(target: number, ms = 900): number {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      setV(Math.round(a + (target - a) * e));
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

// ---------- score gauge ----------
export function ScoreGauge({ score, size = 176, capped, label }: { score: number; size?: number; capped?: boolean; label?: string }) {
  const tone = toneOf(score);
  const shown = useCountUp(score);
  const r = 54;
  const circ = 2 * Math.PI * r;
  const arc = circ * 0.75; // 270° gauge
  const pct = Math.max(0, Math.min(100, score)) / 100;
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(t);
  }, []);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`Score ${score} out of 100, ${gradeFor(score).label}`}>
      <svg viewBox="0 0 128 128" width={size} height={size} style={{ transform: 'rotate(135deg)' }}>
        <circle cx="64" cy="64" r={r} fill="none" stroke="var(--surface-3)" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${arc} ${circ}`} />
        <circle
          cx="64" cy="64" r={r} fill="none" stroke={toneVars[tone].fill} strokeWidth="10" strokeLinecap="round"
          strokeDasharray={`${mounted ? arc * pct : 0} ${circ}`}
          style={{ transition: 'stroke-dasharray 1s cubic-bezier(.2,.8,.2,1), stroke .3s', filter: `drop-shadow(0 0 8px ${toneVars[tone].fill}55)` }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="tnum font-semibold leading-none tracking-tight" style={{ fontSize: size * 0.3 }}>{shown}</div>
        <div className="mt-1 text-[11px] font-semibold uppercase tracking-widest text-subtle">{label ?? 'out of 100'}</div>
        {capped && <div className="mt-1.5 chip chip-bad !h-5 !text-[10px]">CAPPED</div>}
      </div>
    </div>
  );
}

// ---------- code block ----------
export function CodeBlock({ code, label, where, lang }: { code: string; label?: string; where?: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className="min-w-0">
      {(label || where) && (
        <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          {label && <div className="text-[13px] font-semibold">{label}</div>}
          {where && <div className="text-xs text-subtle">{where}</div>}
        </div>
      )}
      <div className="code">
        <div className="absolute right-2 top-2 z-10 flex items-center gap-2">
          {lang && <span className="text-[10.5px] font-semibold uppercase tracking-wider text-subtle">{lang}</span>}
          <button className="btn btn-sm" onClick={copy} aria-label="Copy code">
            {copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}
          </button>
        </div>
        <pre><code>{code}</code></pre>
      </div>
    </div>
  );
}

// ---------- share ----------
export function ShareButton({ url, label = 'Share', className = '' }: { url: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const shareUrl = new URL('/', window.location.origin);
    shareUrl.searchParams.set('url', url);
    const finalUrl = shareUrl.toString();
    try {
      await navigator.clipboard.writeText(finalUrl);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = finalUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <button className={'btn btn-sm ' + className} onClick={copy} aria-label="Copy link to run a new audit for this site">
      {copied ? <><Check size={14} /> Copied!</> : <><Copy size={14} /> {label}</>}
    </button>
  );
}

// ---------- theme toggle ----------
export function ThemeToggle() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  useEffect(() => {
    setTheme((document.documentElement.dataset.theme as 'dark' | 'light') || 'dark');
  }, []);
  const flip = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch {
      /* ignore */
    }
    setTheme(next);
  };
  return (
    <button className="btn btn-ghost !px-2.5" onClick={flip} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title="Toggle theme">
      {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

// ---------- streaming runner ----------
export async function runStream(endpoint: string, body: unknown, onEvent: (e: StreamEvent) => void): Promise<string> {
  const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.body) throw new Error('No response from the server.');
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let id = '';
  let err = '';
  const handle = (line: string) => {
    if (!line.trim()) return;
    try {
      const e = JSON.parse(line) as StreamEvent;
      if (e.type === 'result') id = e.id;
      if (e.type === 'error') err = e.message;
      onEvent(e);
    } catch {
      /* ignore partial */
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    lines.forEach(handle);
  }
  handle(buf);
  if (err) throw new Error(err);
  if (!id) throw new Error('The audit ended unexpectedly. Please try again.');
  return id;
}

// ---------- progress ----------
const STEPS: { id: StepId; label: string; sub: string }[] = [
  { id: 'discover', label: 'Finding your pages', sub: 'robots.txt · sitemap · llms.txt' },
  { id: 'fetch', label: 'Opening pages like a phone would', sub: 'Raw HTML vs. rendered page, headings, schema, links' },
  { id: 'bots', label: 'Knocking on the door as AI crawlers', sub: 'ChatGPT, Perplexity, Claude, Google & more' },
  { id: 'perf', label: 'Measuring speed', sub: 'PageSpeed Insights + local lab' },
  { id: 'score', label: 'Scoring & writing fixes', sub: '3 pillars, every fix tied to points' },
  { id: 'ai', label: 'AI suggestions', sub: 'Answer-first rewrites & schema (optional)' },
];

export interface StepState {
  state: 'pending' | 'start' | 'done' | 'skip';
  detail?: string;
}

export function applyEvent(prev: Record<string, StepState>, e: StreamEvent): Record<string, StepState> {
  if (e.type !== 'step') return prev;
  return { ...prev, [e.step]: { state: e.state, detail: e.detail } };
}

export function Progress({ steps }: { steps: Record<string, StepState> }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="card-flat p-5" role="status" aria-live="polite">
      <div className="mb-4 flex items-center justify-between">
        <div className="text-[15px] font-semibold">Auditing your site…</div>
        <div className="tnum text-sm text-subtle">{secs}s</div>
      </div>
      <ol className="space-y-3">
        {STEPS.map((s) => {
          const st = steps[s.id]?.state ?? 'pending';
          return (
            <li key={s.id} className="flex items-start gap-3">
              <span
                className="mt-0.5 grid size-5 shrink-0 place-content-center rounded-full"
                style={{
                  background: st === 'done' ? 'var(--good-soft)' : st === 'start' ? 'var(--accent-soft)' : 'var(--surface-3)',
                  color: st === 'done' ? 'var(--good-ink)' : st === 'start' ? 'var(--accent)' : 'var(--subtle)',
                }}
              >
                {st === 'done' ? <Check size={12} /> : st === 'skip' ? <Minus size={12} /> : st === 'start' ? <span className="spin block size-3 rounded-full border-2 border-current border-t-transparent" /> : <span className="block size-1.5 rounded-full bg-current" />}
              </span>
              <div className="min-w-0">
                <div className={'text-sm font-medium ' + (st === 'pending' ? 'text-subtle' : '')}>{s.label}</div>
                <div className="truncate text-xs text-subtle">{steps[s.id]?.detail || s.sub}</div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function Section({ title, hint, right, children, id }: { title: string; hint?: string; right?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-24">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
