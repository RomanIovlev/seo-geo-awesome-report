// Client-safe view-models for the technical report: URL inventory, page rows, cross-page issue patterns,
// runtime-error rollup and the site essentials checklist. Everything is derived from the stored snapshot — no network.
import { GROUP_META, type Pillar, type PageResult, type PageSnapshot, type RuleResult, type Snapshot } from './types';
import { SITE_SCOPE_RULES } from './taxonomy';

export type Severity = 'critical' | 'warning' | 'info';
export const SEVERITY_RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Critical', warning: 'Warning', info: 'Info' };

/** Severity of a failing rule: what it blocks (priority) x how badly it fails (status). */
export function severityOf(r: { status: RuleResult['status']; priority: RuleResult['priority']; blocking?: boolean }): Severity {
  if (r.blocking || r.priority === 'P0') return 'critical';
  if (r.status === 'fail') return r.priority === 'P1' ? 'critical' : 'warning';
  if (r.status === 'warn') return r.priority === 'P1' ? 'warning' : 'info';
  return 'info';
}

// ---------- url helpers ----------
export const keyOf = (u: string) => {
  try {
    const x = new URL(u);
    return (x.host.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search).toLowerCase();
  } catch {
    return u.toLowerCase();
  }
};
export const shortUrl = (u: string) => {
  try {
    const x = new URL(u);
    return (x.pathname === '/' ? '/' : x.pathname.replace(/\/$/, '')) + x.search;
  } catch {
    return u;
  }
};
export const hostOf = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, '');
  } catch {
    return '';
  }
};
export const fmtBytes = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

/** Pages that may be short without being "thin" (contact, FAQ, galleries …). */
const SHORT_OK = /(testimonial|review|contact|faq|gallery|thank|booking|book-|calendar|cart|checkout|login|privacy|terms|cookie|disclaimer|free|schedule)/i;
const pathOf = (u: string) => {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
};
const noindexOf = (p: PageSnapshot) => /(^|[\s,])(noindex|none)([\s,]|$)/i.test(`${p.signals?.robotsMeta || ''},${p.xRobots}`);
const hopsOf = (p: PageSnapshot) => Math.max(0, p.hops.length - 1);
const wordsOf = (p: PageSnapshot) => (p.signals ? p.signals.facts.mainWords || (p.renderedWords ?? p.rawWords) : p.renderedWords ?? p.rawWords);

// ---------- page rows (the URL inventory) ----------
export type PageState = 'indexable' | 'redirect' | 'error' | 'noindex' | 'canonical';

export const STATE_LABEL: Record<PageState, string> = {
  indexable: 'Indexable', redirect: 'Redirect chain', error: 'Error', noindex: 'noindex', canonical: 'Canonical elsewhere',
};

export interface PageRow {
  index: number;
  page: PageSnapshot;
  result?: PageResult;
  url: string;
  finalUrl: string;
  short: string;
  isPrimary: boolean;
  state: PageState;
  status: number;
  hops: number;
  /** 0–100, null = not graded (noindex / utility page) */
  score: number | null;
  pillars: Record<Pillar, number | null>;
  words: number;
  thin: boolean;
  missingTitle: boolean;
  missingDescription: boolean;
  title: string;
  inlinks: number;
  outlinks: number;
  /** Console errors + exceptions; null when the browser did not run on this page. */
  consoleErrors: number | null;
  failedRequests: number | null;
  /** Failing rule ids on this page (scored < 0.99). */
  failing: string[];
  issues: Record<Severity, number>;
}

export function buildRows(s: Snapshot): PageRow[] {
  const results = new Map((s.pageResults ?? []).map((r) => [r.finalUrl, r]));
  const meta = new Map(s.rules.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const rows: PageRow[] = [];
  s.pages.forEach((page, index) => {
    if (seen.has(page.finalUrl)) return;
    seen.add(page.finalUrl);
    const result = results.get(page.finalUrl);
    const sig = page.signals;
    const canonicalElsewhere = !!sig?.canonical && keyOf(sig.canonical) !== keyOf(page.finalUrl);
    let state: PageState = 'indexable';
    if (page.status === 0 || page.status >= 400) state = 'error';
    else if (hopsOf(page) > 1) state = 'redirect';
    else if (noindexOf(page)) state = 'noindex';
    else if (canonicalElsewhere) state = 'canonical';

    const failing = (result?.rules ?? []).filter((r) => r.score !== null && r.score < 0.99);
    const issues: Record<Severity, number> = { critical: 0, warning: 0, info: 0 };
    for (const f of failing) {
      const rule = meta.get(f.id);
      if (rule) issues[severityOf({ priority: rule.priority, status: (f.score as number) < 0.5 ? 'fail' : 'warn' })]++;
    }
    const rt = page.runtime;
    const words = wordsOf(page);
    rows.push({
      index, page, result,
      url: page.url, finalUrl: page.finalUrl, short: shortUrl(page.finalUrl), isPrimary: page.isPrimary,
      state, status: page.status, hops: hopsOf(page),
      score: result ? result.score : null,
      pillars: result?.pillars ?? { technical: null, onpage: null, geo: null },
      words,
      thin: !!sig && !page.isPrimary && !SHORT_OK.test(pathOf(page.finalUrl)) && words < 250 && state === 'indexable',
      missingTitle: !!sig && !sig.title,
      missingDescription: !!sig && !sig.description,
      title: sig?.title || '',
      inlinks: result?.inlinks ?? 0,
      outlinks: sig?.externalLinkCount ?? 0,
      consoleErrors: rt ? rt.console.filter((m) => m.kind !== 'warning').reduce((a, m) => a + m.count, 0) : null,
      failedRequests: rt ? rt.failed.length : null,
      failing: failing.map((f) => f.id),
      issues,
    });
  });
  return rows.sort((a, b) => (a.isPrimary ? -1 : b.isPrimary ? 1 : a.finalUrl.localeCompare(b.finalUrl)));
}

// ---------- inventory (3.1) ----------
export interface Inventory {
  discovered: number;
  crawled: number;
  indexable: number;
  redirected: number;
  errors: number;
  noindex: number;
  canonicalised: number;
  /** null = not judged (the crawl budget ended before the whole site was reached). */
  orphans: number | null;
  orphanUrls: string[];
  crawlComplete: boolean;
  scores: { values: { url: string; short: string; score: number }[]; min: number; median: number; max: number; strong: number; needs: number; critical: number };
}

export function buildInventory(s: Snapshot, rows: PageRow[]): Inventory {
  const map = new Map<string, { state: PageState | null; fetched: boolean }>();
  for (const u of s.discovery.sitemapUrls ?? []) map.set(keyOf(u), { state: null, fetched: false });
  for (const n of s.graph?.nodes ?? []) {
    let state: PageState = 'indexable';
    if (n.status === 0 || n.status >= 400) state = 'error';
    else if (n.redirected) state = 'redirect';
    else if (n.noindex) state = 'noindex';
    map.set(keyOf(n.url), { state, fetched: n.status !== 0 });
  }
  for (const r of rows) map.set(keyOf(r.finalUrl), { state: r.state, fetched: true });
  const entries = [...map.values()];
  const count = (st: PageState) => entries.filter((e) => e.state === st).length;

  const graded = rows.filter((r) => r.score !== null).map((r) => ({ url: r.finalUrl, short: r.short, score: r.score as number }));
  const sorted = graded.map((g) => g.score).sort((a, b) => a - b);
  return {
    discovered: map.size,
    crawled: entries.filter((e) => e.fetched).length,
    indexable: count('indexable'),
    redirected: count('redirect'),
    errors: count('error'),
    noindex: count('noindex'),
    canonicalised: count('canonical'),
    orphans: s.graph?.complete ? s.graph.orphans.length : null,
    orphanUrls: s.graph?.orphans ?? [],
    crawlComplete: !!s.graph?.complete,
    scores: {
      values: graded,
      min: sorted[0] ?? 0,
      median: sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : 0,
      max: sorted[sorted.length - 1] ?? 0,
      strong: sorted.filter((v) => v >= 80).length,
      needs: sorted.filter((v) => v >= 50 && v < 80).length,
      critical: sorted.filter((v) => v < 50).length,
    },
  };
}

// ---------- cross-page patterns (3.4) ----------
export type Scope = 'site' | 'template' | 'page';
export interface Pattern {
  id: string;
  rule: RuleResult;
  severity: Severity;
  scope: Scope;
  group: string;
  /** Final URLs of the pages that fail it (empty for site-wide files / settings). */
  urls: string[];
  /** Pages it was judged on. */
  total: number;
  guidance: string;
}

export function buildPatterns(s: Snapshot, rows: PageRow[]): Pattern[] {
  const graded = rows.filter((r) => r.score !== null);
  const out: Pattern[] = [];
  for (const rule of s.rules) {
    const siteWide = SITE_SCOPE_RULES.has(rule.id);
    let urls: string[] = [];
    // Some rules only apply to some pages (speed → the audited URL; the H1 rule → content pages): judge against the pages it applied to.
    const judged = graded.filter((r) => r.result?.rules.some((x) => x.id === rule.id));
    const total = judged.length;
    if (siteWide) {
      if (rule.status !== 'fail' && rule.status !== 'warn') continue;
    } else {
      urls = judged.filter((r) => r.failing.includes(rule.id)).map((r) => r.finalUrl);
      if (!urls.length) continue;
    }
    let scope: Scope = 'page';
    if (siteWide) scope = 'site';
    else if (urls.length >= 2 && urls.length / total >= 0.5) scope = 'template';
    out.push({ id: rule.id, rule, severity: severityOf(rule), scope, group: GROUP_META[rule.group].name, urls, total, guidance: rule.steps[0] || rule.target });
  }
  return out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.urls.length - a.urls.length || b.rule.gain - a.rule.gain);
}

// ---------- runtime errors (3.3) ----------
export interface RuntimeGroup {
  key: string;
  kind: 'error' | 'warning' | 'exception' | 'request';
  /** Readable sample (first occurrence). */
  sample: string;
  source?: string;
  status?: number;
  resource?: string;
  thirdParty: boolean;
  pages: string[];
  occurrences: number;
  scope: 'template' | 'page';
}
export interface RuntimeRollup {
  /** Pages the browser actually loaded (the denominator for template vs page scope). */
  captured: number;
  groups: RuntimeGroup[];
}

/** Collapse volatile parts so the same error on different pages groups together. */
const signature = (t: string) =>
  t.toLowerCase().replace(/https?:\/\/[^\s)'"]+/g, (m) => m.split('?')[0]).replace(/\b[0-9a-f]{8,}\b/g, '…').replace(/\d+/g, '#').slice(0, 140);

export function buildRuntime(s: Snapshot): RuntimeRollup {
  const captured = s.pages.filter((p) => p.runtime).length;
  const site = hostOf(s.url);
  const map = new Map<string, RuntimeGroup>();
  const add = (key: string, base: Omit<RuntimeGroup, 'key' | 'pages' | 'occurrences' | 'scope'>, page: string, n: number) => {
    const g: RuntimeGroup = map.get(key) ?? { key, ...base, pages: [], occurrences: 0, scope: 'page' };
    if (!g.pages.includes(page)) g.pages.push(page);
    g.occurrences += n;
    map.set(key, g);
  };
  for (const p of s.pages) {
    const rt = p.runtime;
    if (!rt) continue;
    for (const m of rt.console) {
      const external = !!m.source && /^https?:/.test(m.source) && hostOf(m.source) !== site;
      add(`${m.kind}|${signature(m.text)}`, { kind: m.kind, sample: m.text, source: m.source, thirdParty: external }, p.finalUrl, m.count);
    }
    for (const f of rt.failed) {
      const res = f.url.split('?')[0];
      add(`req|${f.status}|${res}`, { kind: 'request', sample: f.status ? `HTTP ${f.status}` : f.reason || 'Request failed', status: f.status, resource: res, source: f.type, thirdParty: hostOf(f.url) !== site }, p.finalUrl, 1);
    }
  }
  const need = Math.max(2, Math.ceil(captured / 2));
  const groups = [...map.values()].map((g) => ({ ...g, scope: (g.pages.length >= need ? 'template' : 'page') as RuntimeGroup['scope'] }));
  const rank = { exception: 0, error: 1, request: 2, warning: 3 } as const;
  groups.sort((a, b) => rank[a.kind] - rank[b.kind] || b.pages.length - a.pages.length || b.occurrences - a.occurrences);
  return { captured, groups };
}

// ---------- site essentials (3.2) ----------
export type EssentialState = 'pass' | 'warn' | 'fail' | 'info';
export interface Essential {
  id: string;
  label: string;
  state: EssentialState;
  detail: string;
  ruleIds: string[];
}

export function buildEssentials(s: Snapshot): Essential[] {
  const rule = (id: string) => s.rules.find((r) => r.id === id);
  const stateOf = (...ids: string[]): EssentialState => {
    const rs = ids.map(rule).filter((r): r is RuleResult => !!r && r.status !== 'na');
    if (!rs.length) return 'info';
    if (rs.some((r) => r.status === 'fail')) return 'fail';
    if (rs.some((r) => r.status === 'warn')) return 'warn';
    return 'pass';
  };
  const bots = s.bots.filter((b) => b.kind === 'search');
  const trainingBlocked = s.bots.filter((b) => b.kind === 'training' && b.verdict !== 'allowed').length;
  const d = s.discovery;
  const manifest = s.pages.some((p) => p.signals?.manifest);
  const validMaps = d.sitemaps.filter((m) => m.valid).length;
  const sitemapUrls = d.sitemapUrls ?? [];
  const types = [...new Set(s.pages.flatMap((p) => p.signals?.jsonld.flatMap((b) => b.types) ?? []))];
  const first = s.pages[0];
  const e = (id: string, label: string, state: EssentialState, detail: string, ruleIds: string[]): Essential => ({ id, label, state, detail, ruleIds });
  return [
    e('https', 'HTTPS & certificate', stateOf('c.https'), first?.finalUrl.startsWith('https:') ? 'Served over HTTPS, certificate accepted' : 'Not served over HTTPS', ['c.https']),
    e('index', 'Loads & can be indexed', stateOf('c.status', 'c.noindex', 'c.canonical'), `HTTP ${first?.status ?? '—'} · ${rule('c.noindex')?.found || 'noindex not checked'}`, ['c.status', 'c.noindex', 'c.canonical']),
    e('robots', 'robots.txt & crawler rules', stateOf('c.robots', 'g.bots_search'), `${d.robots.valid ? 'robots.txt found' : 'no robots.txt'} · AI search bots ${bots.filter((b) => b.verdict === 'allowed').length}/${bots.length} allowed · ${trainingBlocked} training bot(s) blocked`, ['c.robots', 'g.bots_search']),
    e('sitemap', 'XML sitemap & URL alignment', stateOf('c.sitemap', 'c.sitemap_parity', 'c.sitemap_errors'), validMaps ? `${validMaps} valid file(s) · ${sitemapUrls.length}${sitemapUrls.length >= 200 ? '+' : ''} URLs` : 'No valid sitemap', ['c.sitemap', 'c.sitemap_parity', 'c.sitemap_errors']),
    e('llms', '/llms.txt', stateOf('g.llms'), d.llms.status === 200 ? `${d.llms.size} bytes${d.llms.quality ? ` · ${d.llms.quality.links} link(s), ${d.llms.quality.brokenLinks.length} broken` : ''}` : 'Not published', ['g.llms']),
    e('favicon', 'Favicon & web manifest', stateOf('o.favicon'), `${rule('o.favicon')?.status === 'fail' ? 'No favicon' : 'Favicon set'} · ${manifest ? 'manifest declared' : 'no web manifest (optional)'}`, ['o.favicon']),
    e('schema', 'Organization schema', stateOf('s.entity', 's.structured'), types.length ? types.slice(0, 4).join(', ') + (types.length > 4 ? ` +${types.length - 4}` : '') : 'No JSON-LD found', ['s.entity', 's.structured']),
    e('trust', 'Legal & trust signals', stateOf('g.trust'), rule('g.trust')?.status === 'pass' ? 'Policies, contact route and business details are visible' : (rule('g.trust')?.summary ?? 'Not checked'), ['g.trust']),
    e('security', 'Security headers', stateOf('c.security_headers'), (rule('c.security_headers')?.found ?? 'Not checked').split(' · ')[0], ['c.security_headers']),
  ];
}

// ---------- inspector helpers ----------
/** Skipped heading levels, e.g. `H1 → H3 “Our services”`. */
export function headingSkips(p: PageSnapshot): string[] {
  const hs = p.signals?.headings ?? [];
  const out: string[] = [];
  for (let i = 1; i < hs.length; i++) {
    if (hs[i].level - hs[i - 1].level > 1) out.push(`H${hs[i - 1].level} → H${hs[i].level} “${hs[i].text.slice(0, 60)}”`);
  }
  return out;
}

/** The exact failing elements for a rule on one page — shown under the finding when it is expanded. */
export function elementsFor(ruleId: string, row: PageRow): string[] {
  const sig = row.page.signals;
  if (!sig) return [];
  switch (ruleId) {
    case 'o.alt':
      return [...new Set([...sig.images.missingAltSamples, ...sig.altQuality.samples])].slice(0, 8);
    case 'o.headings':
      return headingSkips(row.page).slice(0, 8);
    case 'o.h1':
      return sig.h1Count === 0 ? ['No <h1> on the page'] : sig.headings.filter((h) => h.level === 1).map((h) => `<h1> “${h.text.slice(0, 80)}”`);
    case 'c.canonical':
      return [sig.canonical ? `canonical → ${sig.canonical}` : 'No <link rel="canonical">'];
    case 'o.title':
      return [sig.title ? `“${sig.title}” (${sig.title.length} characters)` : 'No <title>'];
    case 'o.description':
      return [sig.description ? `“${sig.description}” (${sig.description.length} characters)` : 'No meta description'];
    case 'p.embeds':
      return sig.videoEmbeds.srcs;
    default:
      return [];
  }
}

export const brokenLinksFrom = (s: Snapshot, row: PageRow) => s.links.broken.filter((b) => b.from === row.finalUrl);

// ---------- filtering (5) ----------
export interface UrlFilters {
  text: string;
  state: 'all' | PageState;
  /** Pages whose pillar score is below 80 */
  weakPillar: 'any' | Pillar;
  thin: boolean;
  missingMeta: boolean;
  consoleErrors: boolean;
  band: 'all' | 'strong' | 'needs' | 'critical';
  /** Pattern the table is narrowed to (its failing pages). */
  pattern: { id: string; title: string; urls: string[] } | null;
}
export const NO_FILTERS: UrlFilters = { text: '', state: 'all', weakPillar: 'any', thin: false, missingMeta: false, consoleErrors: false, band: 'all', pattern: null };

export const bandOf = (score: number | null): 'strong' | 'needs' | 'critical' | null => (score === null ? null : score >= 80 ? 'strong' : score >= 50 ? 'needs' : 'critical');

export function applyFilters(rows: PageRow[], f: UrlFilters): PageRow[] {
  const q = f.text.trim().toLowerCase();
  return rows.filter((r) => {
    if (q && !`${r.finalUrl} ${r.title}`.toLowerCase().includes(q)) return false;
    if (f.state !== 'all' && r.state !== f.state) return false;
    if (f.weakPillar !== 'any' && !((r.pillars[f.weakPillar] ?? 100) < 80)) return false;
    if (f.thin && !r.thin) return false;
    if (f.missingMeta && !(r.missingTitle || r.missingDescription)) return false;
    if (f.consoleErrors && !((r.consoleErrors ?? 0) > 0 || (r.failedRequests ?? 0) > 0)) return false;
    if (f.band !== 'all' && bandOf(r.score) !== f.band) return false;
    if (f.pattern && !f.pattern.urls.includes(r.finalUrl)) return false;
    return true;
  });
}

export const isFiltered = (f: UrlFilters) => JSON.stringify(f) !== JSON.stringify(NO_FILTERS);
