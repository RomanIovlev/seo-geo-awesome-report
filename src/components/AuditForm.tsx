import { useState, type FormEvent } from 'react';
import { Alert, Arrow, Bot, Code, Gauge, Logo, Search, Shield, Sparkle } from './report/icons';
import { applyEvent, fmtDate, Progress, runStream, ThemeToggle, toneOf, toneVars, type StepState } from './report/ui';

interface HistoryItem {
  id: string;
  url: string;
  host: string;
  score: number;
  createdAt: string;
  previousId?: string;
}

const FEATURES = [
  { icon: Search, title: 'Findable', text: 'robots.txt, sitemap, redirects, canonicals, noindex traps — everything Google and Bing need to index you.' },
  { icon: Bot, title: 'Quotable by AI', text: 'We test ChatGPT, Perplexity, Claude and Google AI crawlers with real requests, so silent firewall blocks show up.' },
  { icon: Gauge, title: 'Fast & readable', text: 'Mobile speed plus a raw-HTML vs. rendered check: is your content there without JavaScript?' },
  { icon: Code, title: 'Fixes you can paste', text: 'JSON-LD, robots.txt, llms.txt and meta tags generated from your own page — each tied to score points.' },
];

export default function AuditForm({ history, missing, prefillUrl = '' }: { history: HistoryItem[]; missing: boolean; prefillUrl?: string }) {
  const [url, setUrl] = useState(prefillUrl.trim());
  const [off, setOff] = useState({ dr: '', referringDomains: '', backlinks: '', dofollowPct: '' });
  const [steps, setSteps] = useState<Record<string, StepState> | null>(null);
  const [error, setError] = useState(missing ? 'That report could not be found. Run a new audit below.' : '');

  const submit = async (e?: FormEvent, override?: string) => {
    e?.preventDefault();
    const target = (override ?? url).trim();
    if (!target) {
      setError('Enter your website address, e.g. example.com');
      return;
    }
    setError('');
    setSteps({});
    try {
      const id = await runStream('/api/audit', { url: target, offsite: off }, (ev) => setSteps((p) => applyEvent(p ?? {}, ev)));
      location.href = `/report/${id}`;
    } catch (err: any) {
      setError(err?.message || 'Something went wrong. Please try again.');
      setSteps(null);
    }
  };

  const running = steps !== null;

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
        <a href="/" className="flex items-center gap-2.5 font-semibold tracking-tight"><Logo size={28} /> SEO·GEO Reporter</a>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
        <section className="mx-auto max-w-3xl pb-10 pt-12 text-center sm:pt-20">
          <span className="chip chip-accent mx-auto"><Sparkle size={13} /> SEO + Generative Engine Optimisation</span>
          <h1 className="mt-5 text-4xl font-semibold leading-[1.08] tracking-tight sm:text-6xl">
            Is your website ready for <span style={{ background: 'linear-gradient(135deg,var(--accent),var(--accent-2))', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>Google and ChatGPT?</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-muted">
            Paste a URL. In about 30 seconds you get one score, the fixes that matter most, and code you can copy straight into your site.
          </p>

          <form onSubmit={submit} className="mx-auto mt-9 max-w-2xl" noValidate>
            <div className="card flex flex-col gap-2 !rounded-2xl p-2 sm:flex-row" style={{ boxShadow: '0 20px 60px -24px var(--accent)' }}>
              <label className="sr-only" htmlFor="url">Website URL</label>
              <input
                id="url"
                name="url"
                type="text"
                inputMode="url"
                autoComplete="url"
                autoFocus
                spellCheck={false}
                placeholder="yourwebsite.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={running}
                className="h-12 min-w-0 flex-1 rounded-xl bg-transparent px-4 text-base outline-offset-0 placeholder:text-subtle"
              />
              <button type="submit" className="btn btn-primary !h-12 !px-6 !text-[15px]" disabled={running}>
                {running ? 'Auditing…' : <>Audit my site <Arrow size={16} /></>}
              </button>
            </div>
            {!running && (
              <details className="mt-3 text-left">
                <summary className="cursor-pointer text-center text-sm text-subtle hover:text-ink">Optional: add backlink numbers from Ahrefs / Moz / Semrush</summary>
                <div className="card-flat mt-2 grid grid-cols-2 gap-3 p-3 sm:grid-cols-4">
                  {([
                    ['dr', 'Domain Rating', '0–100'],
                    ['referringDomains', 'Referring domains', 'count'],
                    ['backlinks', 'Backlinks', 'count'],
                    ['dofollowPct', 'Dofollow %', '0–100'],
                  ] as const).map(([k, label, hint]) => (
                    <label key={k} className="block text-xs text-muted">
                      {label}
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        placeholder={hint}
                        value={off[k]}
                        onChange={(e) => setOff((o) => ({ ...o, [k]: e.target.value }))}
                        className="mt-1 h-9 w-full rounded-lg border border-line bg-surface2 px-2 text-sm"
                      />
                    </label>
                  ))}
                  <p className="col-span-full text-xs text-subtle">We cannot read other sites’ link data ourselves, so this stays blank unless you enter it. It adds an “off-site authority” check next to your on-page score.</p>
                </div>
              </details>
            )}
            {error && (
              <p className="mt-3 flex items-center justify-center gap-2 text-sm" style={{ color: 'var(--bad-ink)' }} role="alert"><Alert size={15} /> {error}</p>
            )}
            {!running && (
              <p className="mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-subtle">
                Try:
                {['astro.build', 'example.com', 'wikipedia.org'].map((d) => (
                  <button key={d} type="button" className="rounded-md px-1.5 py-0.5 text-muted hover:bg-surface2 hover:text-ink" onClick={() => { setUrl(d); submit(undefined, d); }}>{d}</button>
                ))}
              </p>
            )}
          </form>

          {running && <div className="mx-auto mt-8 max-w-md text-left"><Progress steps={steps} /></div>}
        </section>

        {!running && (
          <>
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map((f) => (
                <div key={f.title} className="card-flat p-5">
                  <span className="grid size-9 place-content-center rounded-xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}><f.icon size={18} /></span>
                  <div className="mt-3 font-semibold">{f.title}</div>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{f.text}</p>
                </div>
              ))}
            </section>

            <section className="mx-auto mt-10 flex max-w-3xl flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-subtle">
              <span className="flex items-center gap-1.5"><Shield size={14} /> Public pages only — private networks are blocked</span>
              <span>Score is pure code, never AI</span>
              <span>Re-audit to prove your fixes</span>
            </section>

            {history.length > 0 && (
              <section className="mx-auto mt-14 max-w-3xl">
                <h2 className="mb-3 text-sm font-semibold text-muted">Recent audits</h2>
                <ul className="card-flat divide-y divide-line">
                  {history.map((h) => (
                    <li key={h.id}>
                      <a href={`/report/${h.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-surface2">
                        <span className="tnum grid size-10 shrink-0 place-content-center rounded-xl text-[15px] font-semibold" style={{ background: toneVars[toneOf(h.score)].soft, color: toneVars[toneOf(h.score)].ink }}>{h.score}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{h.host}</span>
                          <span className="block text-xs text-subtle">{fmtDate(h.createdAt)}{h.previousId ? ' · re-audit' : ''}</span>
                        </span>
                        <Arrow size={16} className="text-subtle" />
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
