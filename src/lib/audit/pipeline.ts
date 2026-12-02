// Orchestrates the 3 MVP steps: Collect → Score & fix → Persist. Emits progress for the UI.
import { launchBrowser, renderPage, type RenderResult } from './browser';
import { checkBots } from './bots';
import { discover, pickSample, probeFavicon, probeSitemapUrls } from './discovery';
import { countWords, extractSignals, jsonLdEntities, socialProfile } from './extract';
import { buildFix } from './fixes';
import { summarizeA11y } from './a11y';
import { crawlGraph } from './graph';
import { checkLinks } from './links';
import { assertPublicHost, normalizeUrl, pool, safeFetch, urlKey } from './net';
import { fetchPsi } from './psi';
import { localIntent, RULES, type Ctx } from './rules';
import { scorePages } from './pagescore';
import { computeScore, ruleGain } from './scoring';
import { synthesize } from './ai';
import { newId, saveSnapshot } from './store';
import type {
  AuditDiff, LocalPerf, OffsiteInput, PageSnapshot, PsiResult, RuleResult, Snapshot, SocialCheck, StepId, StreamEvent,
} from './types';

export type Emit = (e: StreamEvent) => void;

const LOCAL_RE = /(LocalBusiness|Restaurant|Store|Dentist|Physician|Attorney|Plumber|Electrician|HairSalon|BeautySalon|AutoRepair|RealEstateAgent|Hotel|Bakery|CafeOrCoffeeShop|FoodEstablishment|HealthAndBeautyBusiness|ProfessionalService|PostalAddress)/;

/** Extra pages to render besides the target. 9 → a 10-page audit; override with SAMPLE_PAGES (1–14). */
function sampleSize(): number {
  const n = Number(process.env.SAMPLE_PAGES);
  return Number.isFinite(n) && n >= 1 ? Math.min(14, Math.floor(n)) : 9;
}

/** Keep only sane, bounded numbers from the optional off-site form. */
export function cleanOffsite(x: unknown): OffsiteInput | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  const num = (v: unknown, max: number) => (v === '' || v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? undefined : Math.min(max, Math.round(Number(v) * 10) / 10));
  const out: OffsiteInput = { dr: num(o.dr, 100), referringDomains: num(o.referringDomains, 1e7), backlinks: num(o.backlinks, 1e9), dofollowPct: num(o.dofollowPct, 100) };
  return Object.values(out).some((v) => v !== undefined) ? out : undefined;
}

/** Probe each distinct social profile. Only a definite 404/410 counts as dead: platforms routinely block bots with 403/429/999 or a login wall. */
async function verifySocial(urls: string[]): Promise<SocialCheck[]> {
  const list = [...new Set(urls)].slice(0, 10);
  return pool(list, 4, async (url) => {
    const platform = socialProfile(url)?.platform ?? 'Other';
    let r = await safeFetch(url, { method: 'GET', readBody: false, timeoutMs: 8000, maxRedirects: 4 });
    if (r.status === 0 && !/timed out/i.test(r.error || '')) r = await safeFetch(url, { method: 'GET', readBody: false, timeoutMs: 8000, maxRedirects: 4, ua: 'Mozilla/5.0 (compatible; SEO-GEO-Reporter/1.0)' });
    const loginWall = /\/(?:login|accounts\/login|signin|checkpoint)/i.test(r.finalUrl);
    const verdict: SocialCheck['verdict'] = r.status === 404 || r.status === 410 ? 'dead' : r.status >= 200 && r.status < 300 && !loginWall ? 'ok' : 'unverified';
    return { url, platform, status: r.status, verdict };
  });
}

export async function runAudit(input: { url: string; previous?: Snapshot; offsite?: OffsiteInput }, emit: Emit): Promise<Snapshot> {
  const t0 = Date.now();
  const prev = input.previous;
  const notes: string[] = [];
  const step = (s: StepId, label: string, state: 'start' | 'done' | 'skip', detail?: string) => emit({ type: 'step', step: s, label, state, detail });

  const target = normalizeUrl(input.url);
  await assertPublicHost(target.hostname);
  // A re-audit keeps the off-site numbers unless the user supplies new ones.
  const offsite = cleanOffsite(input.offsite) ?? prev?.offsite;

  // PageSpeed runs in the background for the whole audit.
  step('perf', 'Measuring real-world speed (PageSpeed)', 'start');
  const psiPromise = fetchPsi(target.toString());

  // ---------- 1. Discovery ----------
  step('discover', 'Reading robots.txt, sitemap and llms.txt', 'start');
  const first = await safeFetch(target.toString(), { timeoutMs: 15_000 });
  if (first.status === 0) {
    throw new Error(`We could not reach ${target.hostname}: ${first.error || 'no response'}. Check the address and try again.`);
  }
  const finalUrl = first.finalUrl;
  const origin = new URL(finalUrl).origin;
  const rawSignals = first.status >= 200 && first.status < 300 ? extractSignals(first.body, finalUrl) : null;

  const disc = await discover(origin);
  const sampled = prev
    ? prev.discovery.sampled
    : pickSample(finalUrl, rawSignals?.internalLinks ?? [], disc.sitemapUrls, sampleSize());
  step('discover', 'Reading robots.txt, sitemap and llms.txt', 'done', `${disc.sitemaps.filter((s) => s.valid).length ? 'Sitemap found' : 'No sitemap'} · ${sampled.length} extra page(s) sampled`);

  // ---------- 2. Collect: browser render + raw fetch + bots ----------
  step('fetch', 'Loading pages in a real mobile browser', 'start');
  step('bots', 'Testing AI crawler access', 'start');

  const botsPromise = checkBots(finalUrl, disc.robots.url, disc.robots.text, { status: first.status }).then((b) => {
    step('bots', 'Testing AI crawler access', 'done', `${b.filter((x) => x.verdict !== 'allowed').length} blocked`);
    return b;
  });

  const handle = await launchBrowser();
  if (!handle) notes.push('No Chrome/Chromium/Edge browser was found, so JavaScript-rendered checks (raw-vs-rendered parity, local speed metrics) were skipped. Run `npx playwright install chromium` or set CHROMIUM_PATH.');

  const urls = [finalUrl, ...sampled.filter((u) => urlKey(u) !== urlKey(finalUrl))];
  const renders = new Map<string, RenderResult>();
  const pages: PageSnapshot[] = [];
  let psi: PsiResult = { ok: false, error: 'PageSpeed was not run.' };
  let throttled: RenderResult | null = null;
  try {
    const built = await pool(urls, 3, async (u, i) => {
      const isPrimary = i === 0;
      const raw = isPrimary ? first : await safeFetch(u, { timeoutMs: 15_000 });
      const ok = raw.status >= 200 && raw.status < 300;
      let rendered: RenderResult | null = null;
      if (ok && handle) {
        rendered = await renderPage(handle.browser, raw.finalUrl, { axe: true });
        renders.set(u, rendered);
      }
      const renderedHtml = rendered && !rendered.error && rendered.html ? rendered.html : null;
      const rawWords = ok ? countWords(raw.body) : 0;
      const renderedWords = renderedHtml ? countWords(renderedHtml) : null;
      const parity = renderedWords && renderedWords > 0 ? Math.min(1, rawWords / renderedWords) : renderedWords === 0 ? 1 : null;
      const sigHtml = renderedHtml ?? (ok ? raw.body : null);
      const page: PageSnapshot = {
        url: u,
        finalUrl: raw.finalUrl,
        isPrimary,
        status: raw.status,
        hops: raw.hops,
        ttfbMs: raw.ttfbMs,
        headers: pickHeaders(raw.headers),
        xRobots: raw.headers['x-robots-tag'] || '',
        rawWords,
        renderedWords,
        parity,
        signals: sigHtml ? extractSignals(sigHtml, raw.finalUrl) : null,
        signalSource: renderedHtml ? 'rendered' : ok ? 'raw' : 'none',
        axe: rendered?.axe,
        error: raw.error || rendered?.error,
        runtime: rendered?.runtime,
      };
      return page;
    });
    pages.push(...built);

    // ---------- PSI (browser stays open: if PageSpeed failed we need it for a throttled lab run) ----------
    psi = await psiPromise;
    step('perf', 'Measuring real-world speed (PageSpeed)', psi.ok ? 'done' : 'skip', psi.ok ? `LCP ${((psi.lcpMs ?? 0) / 1000).toFixed(1)}s` : psi.error);
    if (!psi.ok && handle && pages[0]?.status >= 200 && pages[0].status < 300) {
      // An unthrottled laptop browser is 3–5× faster than a mid-range phone on 4G, so it must never stand in for PageSpeed.
      step('perf', 'Estimating mobile speed locally (Slow 4G, 4× CPU)', 'start');
      throttled = await renderPage(handle.browser, urls[0], { throttle: true });
      step('perf', 'Estimating mobile speed locally (Slow 4G, 4× CPU)', throttled.error ? 'skip' : 'done', throttled.error ?? (throttled.lcpMs != null ? `LCP ~${(throttled.lcpMs / 1000).toFixed(1)}s` : undefined));
    }
  } finally {
    await handle?.browser.close().catch(() => {});
  }
  const primary = pages[0];
  const telemetryStatus: Snapshot['telemetryStatus'] = psi?.ok ? 'complete' : 'partial';
  if (psi && !psi.ok) {
    notes.push(`${psi.error || 'PageSpeed unavailable.'} Speed figures are a local estimate (throttled to Slow 4G with a 4× slower CPU) and TBT/accessibility use our own checks — treat them as indicative.`);
  }

  // Everything below is network-only and independent, so run it together.
  const known = new Map(pages.map((p) => [urlKey(p.finalUrl), p.status] as [string, number]));
  for (const p of pages) known.set(urlKey(p.url), p.status);
  const linkCandidates = pages.flatMap((p) => (p.signals?.internalLinks ?? []).slice(0, 40).map((url) => ({ url, from: p.finalUrl })));
  const declaresIcon = pages.some((p) => p.signals?.icons.length);
  const profileUrls = [
    ...pages.flatMap((p) => p.signals?.socialLinks ?? []),
    // Profiles declared as sameAs in schema count too — a dead one there is worse than a dead footer link.
    ...pages.flatMap((p) => (p.signals ? jsonLdEntities(p.signals.jsonld) : [])).flatMap((e) => [].concat(e.sameAs ?? []) as string[]).map((u) => socialProfile(String(u))?.url).filter((u): u is string => !!u),
  ];
  const [links, favicon, sitemapProbes, social, bots, graph] = await Promise.all([
    checkLinks(linkCandidates, known),
    declaresIcon ? Promise.resolve(undefined) : probeFavicon(origin),
    probeSitemapUrls(disc.sitemaps, new Set(pages.map((p) => urlKey(p.url)))),
    verifySocial(profileUrls),
    botsPromise,
    crawlGraph(finalUrl, disc.sitemapUrls),
  ]);
  disc.favicon = favicon;
  disc.sitemapProbes = sitemapProbes;
  const renderedCount = pages.filter((p) => p.signalSource === 'rendered').length;
  step('fetch', 'Loading pages in a real mobile browser', 'done', `${pages.length} page(s) · ${links.checked} links checked${handle ? '' : ' · browser unavailable'}`);

  const pr = renders.get(urls[0]);
  const labBase = throttled && !throttled.error ? throttled : null;
  const localPerf: LocalPerf | null = labBase
    ? { lcpMs: labBase.lcpMs, cls: labBase.cls, loadMs: labBase.loadMs, tbtMs: labBase.tbtMs, throttled: true, note: 'Measured in a local mobile-emulated browser throttled to Slow 4G with a 4× slower CPU — an estimate, not Lighthouse-grade.' }
    : pr && !pr.error
      ? { lcpMs: pr.lcpMs, cls: pr.cls, loadMs: pr.loadMs, tbtMs: pr.tbtMs, throttled: false, note: 'Measured in a local mobile-emulated browser without network throttling — indicative only; real phones are slower.' }
      : null;

  // ---------- 3. Score ----------
  step('score', 'Scoring and writing fixes', 'start');
  const ctx: Ctx = {
    url: finalUrl,
    origin,
    isHome: new URL(primary.finalUrl).pathname.replace(/\/+$/, '') === '',
    primary,
    pages,
    discovery: { ...disc, sampled },
    bots,
    baseline: { status: first.status, ms: first.totalMs },
    psi,
    localPerf,
    links,
    insecureRequests: pr?.insecureRequests ?? 0,
    social,
    offsite,
    graph,
  };

  const rules = evaluateRules(ctx);
  const score = computeScore(rules);
  const pageResults = scorePages(ctx);
  step('score', 'Scoring and writing fixes', 'done', `${score.overall}/100`);

  // Schema says so, OR the copy names a place + (address / phone / in-person / named practitioner).
  const isLocalBusiness =
    localIntent(ctx).likely ||
    pages.some(
      (p) => p.signals && (p.signals.microdataTypes.some((t) => LOCAL_RE.test(t)) || jsonLdEntities(p.signals.jsonld).some((e) => [].concat(e['@type'] ?? []).some((t: string) => LOCAL_RE.test(t)) || e.address)),
    );

  // ---------- AI (optional) ----------
  let ai = null as Snapshot['ai'];
  let aiStatus: Snapshot['aiStatus'];
  if (prev) {
    ai = prev.ai;
    aiStatus = prev.ai ? { state: 'carried', message: 'AI suggestions carried over from the previous audit. Run a fresh audit to regenerate them.' } : prev.aiStatus;
    step('ai', 'Writing AI suggestions', 'skip', 'Re-audit reuses previous suggestions');
  } else {
    step('ai', 'Writing AI suggestions', 'start');
    const r = await synthesize(ctx, rules);
    ai = r.ai;
    aiStatus = r.status;
    step('ai', 'Writing AI suggestions', r.status.state === 'ok' ? 'done' : 'skip', r.status.state === 'ok' ? r.status.model : r.status.message);
    if (ai?.jsonldGraph) {
      const rule = rules.find((x) => x.id === 's.structured');
      if (rule && rule.status !== 'pass') {
        rule.code.push({ label: 'AI-enhanced JSON-LD (adds page type + grounded FAQ)', lang: 'html', where: 'inside <head> — use instead of the draft above', code: `<script type="application/ld+json">\n${JSON.stringify(ai.jsonldGraph, null, 2)}\n</script>` });
      }
    }
  }

  const snapshot: Snapshot = {
    version: 1,
    id: newId(),
    createdAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    url: finalUrl,
    host: new URL(finalUrl).hostname,
    previousId: prev?.id,
    discovery: ctx.discovery,
    pages,
    baseline: ctx.baseline,
    bots,
    psi,
    localPerf,
    links,
    rules,
    score,
    pageResults,
    ai,
    aiStatus,
    diff: prev ? diffSnapshots(prev, rules, score.overall) : undefined,
    notes: [...notes, ...(renderedCount === 0 && handle ? ['Pages could not be rendered in the browser; raw HTML was analysed instead.'] : [])],
    isLocalBusiness,
    telemetryStatus,
    social,
    offsite,
    graph,
    a11y: summarizeA11y(pages),
  };
  await saveSnapshot(snapshot);
  return snapshot;
}

function pickHeaders(h: Record<string, string>): Record<string, string> {
  const keep = ['server', 'content-type', 'content-encoding', 'cache-control', 'x-robots-tag', 'strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'x-wix-request-id', 'link', 'x-powered-by', 'cf-ray', 'age'];
  const out: Record<string, string> = {};
  for (const k of keep) if (h[k]) out[k] = h[k].slice(0, 200);
  return out;
}

export function evaluateRules(ctx: Ctx): RuleResult[] {
  const out: RuleResult[] = RULES.map((def) => {
    let ev;
    try {
      ev = def.evaluate(ctx);
    } catch (e: any) {
      ev = { score: null, summary: 'Could not be evaluated.', found: String(e?.message || e) };
    }
    const status: RuleResult['status'] = ev.score === null ? 'na' : ev.score >= 0.99 ? 'pass' : ev.score >= 0.5 ? 'warn' : 'fail';
    const blocking = !!ev.blocking;
    const affected = [...new Set(ev.affected ?? [])].slice(0, 12);
    const needsFix = status === 'warn' || status === 'fail';
    const fix = needsFix ? buildFix(def.id, ctx, affected) : { steps: [], code: [] };
    return {
      id: def.id,
      pillar: def.pillar,
      group: def.group,
      gate: def.gate,
      // P0 is reserved for rules that are actually triggering the hard cap right now.
      priority: blocking ? 'P0' : def.priority === 'P0' ? 'P1' : def.priority,
      weight: ev.weight ?? def.weight,
      score: ev.score === null ? null : Math.round(ev.score * 100) / 100,
      status,
      blocking,
      title: def.title,
      summary: ev.summary,
      why: def.why,
      found: ev.found,
      target: def.target,
      affected,
      steps: fix.steps,
      code: fix.code,
      gain: 0,
      templateIssue: affected.length >= 3 && ctx.pages.length >= 4,
    };
  });
  for (const r of out) r.gain = r.status === 'warn' || r.status === 'fail' ? ruleGain(out, r.id) : 0;
  return out;
}

function diffSnapshots(prev: Snapshot, rules: RuleResult[], score: number): AuditDiff {
  const was = new Map(prev.rules.map((r) => [r.id, r]));
  const bad = (r?: RuleResult) => !!r && (r.status === 'fail' || r.status === 'warn');
  const fixed: AuditDiff['fixed'] = [];
  const stillFailing: AuditDiff['stillFailing'] = [];
  const regressions: AuditDiff['regressions'] = [];
  for (const r of rules) {
    const p = was.get(r.id);
    if (bad(p) && r.status === 'pass') fixed.push({ id: r.id, title: r.title });
    else if (bad(p) && bad(r)) stillFailing.push({ id: r.id, title: r.title, gain: r.gain });
    else if ((p?.status === 'pass' || p?.status === 'na') && bad(r)) regressions.push({ id: r.id, title: r.title });
  }
  return {
    previousId: prev.id,
    previousScore: prev.score.overall,
    previousAt: prev.createdAt,
    scoreDelta: score - prev.score.overall,
    fixed,
    stillFailing: stillFailing.sort((a, b) => b.gain - a.gain),
    regressions,
  };
}
