// Deterministic rule engine: 3 pillars (technical / on-page / GEO), ~53 checks. Pure code — no network, no AI.
// Which pillar / group a rule scores into, and whether it is a gate, lives in taxonomy.ts.
import { isFreeMail, jsonLdEntities, socialProfile } from './extract';
import { PRIMARY_PAGE_WEIGHT, RULE_TAXONOMY } from './taxonomy';
import { RETRIEVAL_BOTS } from './bots';
import { pageA11yScore, summarizeA11y } from './a11y';
import { MAX_SITEMAP_URLS } from './discovery';
import { urlKey } from './net';
import type {
  BotResult, Discovery, LinkCheck, LinkGraph, LocalPerf, OffsiteInput, PageSignals, PageSnapshot, Pillar, GroupId, Priority, PsiResult, SocialCheck,
} from './types';

export interface Ctx {
  url: string;
  origin: string;
  isHome: boolean;
  primary: PageSnapshot;
  pages: PageSnapshot[];
  discovery: Discovery;
  bots: BotResult[];
  baseline: { status: number; ms: number };
  psi: PsiResult | null;
  localPerf: LocalPerf | null;
  links: LinkCheck;
  /** Runtime http: requests seen on the primary page. */
  insecureRequests: number;
  /** Result of probing the social profiles the site links to. */
  social: SocialCheck[];
  /** Optional numbers the user supplied from an SEO tool. */
  offsite?: OffsiteInput;
  /** Light internal-link crawl (click depth, orphans, thin pages, clusters). */
  graph?: LinkGraph;
}

export interface Ev {
  score: number | null;
  summary: string;
  found: string;
  affected?: string[];
  blocking?: boolean;
  /** Override the rule's static weight for this audit (e.g. when real speed data is missing). */
  weight?: number;
}

export interface RuleSpec {
  id: string;
  priority: Priority;
  weight: number;
  title: string;
  why: string;
  target: string;
  evaluate(c: Ctx): Ev;
}

/** A rule plus where it sits in the scoring model (pillar, group, gate) — attached from taxonomy.ts. */
export interface RuleDef extends RuleSpec {
  pillar: Pillar;
  group: GroupId;
  gate: boolean;
}

// ---------- helpers ----------
const NA = (why: string): Ev => ({ score: null, summary: why, found: 'Not measured' });
const pct = (n: number) => `${Math.round(n * 100)}%`;
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const short = (u: string) => {
  try {
    const x = new URL(u);
    return (x.pathname === '/' ? '/' : x.pathname.replace(/\/$/, '')) + x.search || '/';
  } catch {
    return u;
  }
};

export function okPages(c: Ctx): (PageSnapshot & { signals: PageSignals })[] {
  return c.pages.filter((p): p is PageSnapshot & { signals: PageSignals } => !!p.signals && p.status >= 200 && p.status < 300);
}

/** Pages that exist for the visitor's journey, not for search: policies, carts, logins, member profiles, booking widgets. */
const UTILITY_PATH = /(privacy|terms|voorwaarden|cookie|disclaimer|login|signin|signup|cart|checkout|thank|confirm|unsubscribe|account|\/profile\/|\/members?(?:\/|$)|booking-calendar)/i;
const pathOf = (u: string) => {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
};
/** Pages that are fine being short (contact, FAQ, galleries …) — never graded as "thin". */
const SHORT_OK = /(testimonial|review|contact|faq|gallery|thank|booking|book-|calendar|cart|checkout|login|privacy|terms|cookie|disclaimer|free|schedule)/i;
const isHidden = (p: PageSnapshot) => noindex(p.signals?.robotsMeta || '') || noindex(p.xRobots);

/**
 * Pages whose title / description / headings / answers should be judged: the main page plus indexable, non-utility pages.
 * A page that is deliberately `noindex` or is a policy / checkout page is not competing in search, so grading it as if it were
 * would punish sites for sensible choices.
 */
export function contentPages(c: Ctx): (PageSnapshot & { signals: PageSignals })[] {
  return okPages(c).filter((p) => p.isPrimary || (!isHidden(p) && !UTILITY_PATH.test(pathOf(p.finalUrl))));
}

/**
 * Weighted mean over pages (the audited page counts 1.5×, every other content page 1×). Lists pages that score < 1.
 * `all` = judge every fetched page (speed / crawl hygiene apply to utility pages too); default = content pages only.
 */
function perPage(c: Ctx, fn: (p: PageSnapshot, s: PageSignals) => number | null, all = false) {
  let sum = 0;
  let w = 0;
  const failing: string[] = [];
  let scored = 0;
  for (const p of all ? okPages(c) : contentPages(c)) {
    const v = fn(p, p.signals);
    if (v === null) continue;
    scored++;
    const pw = p.isPrimary ? PRIMARY_PAGE_WEIGHT : 1;
    sum += clamp(v) * pw;
    w += pw;
    if (v < 0.99) failing.push(p.finalUrl);
  }
  return { score: w ? sum / w : null, failing, scored };
}

const lenLabel = (n: number) => `${n} char${n === 1 ? '' : 's'}`;
const pagesLabel = (n: number, total: number) => (total <= 1 ? 'the page' : `${n} of ${total} pages`);

export function entities(c: Ctx) {
  return okPages(c).flatMap((p) => jsonLdEntities(p.signals.jsonld).map((e) => ({ e, url: p.finalUrl })));
}
const typesOf = (e: any): string[] => (Array.isArray(e['@type']) ? e['@type'] : e['@type'] ? [e['@type']] : []);
export const ORG_RE = /^(?:Organization|Corporation|LocalBusiness|NGO|Person|OnlineBusiness|OnlineStore|Store|Restaurant|ProfessionalService|.*Business|.*Store)$/;

const noindex = (s: string) => /(^|[\s,])(noindex|none)([\s,]|$)/i.test(s);

export const LOCAL_TYPE_RE = /^(?:LocalBusiness|Restaurant|Store|Dentist|Physician|Attorney|Plumber|Electrician|HairSalon|BeautySalon|AutoRepair|RealEstateAgent|Hotel|Bakery|CafeOrCoffeeShop|FoodEstablishment|HealthAndBeautyBusiness|ProfessionalService|MedicalBusiness|MedicalClinic|DaySpa|HealthClub|SportsActivityLocation|LegalService|FinancialService)$/;
const uniq = <T,>(a: T[]) => [...new Set(a)];
const hostOf = (c: Ctx) => new URL(c.url).hostname.replace(/^www\./, '').toLowerCase();

/** Official social profiles linked from the site: deduplicated across pages, share buttons removed, dead ones flagged. */
export function profiles(c: Ctx) {
  const check = new Map(c.social.map((s) => [s.url, s]));
  const urls = uniq(okPages(c).flatMap((p) => p.signals.socialLinks));
  const items = urls.map((url) => ({ url, platform: socialProfile(url)?.platform ?? 'Other', verdict: check.get(url)?.verdict ?? ('unverified' as const), status: check.get(url)?.status ?? 0 }));
  const usable = items.filter((i) => i.verdict !== 'dead');
  const dead = items.filter((i) => i.verdict === 'dead');
  // Two different profiles for the same platform usually means a typo or an old account in one place.
  const byPlatform = new Map<string, string[]>();
  for (const i of usable) byPlatform.set(i.platform, [...(byPlatform.get(i.platform) ?? []), i.url]);
  const conflicts = [...byPlatform.entries()].filter(([, v]) => v.length > 1).map(([k, v]) => `${k}: ${v.map((x) => x.replace(/^https:\/\//, '')).join(' vs ')}`);
  // Handle consistency across platforms: a brand that is @acme everywhere is easier to verify than one with a different name on each.
  const byHandle = new Map<string, string[]>();
  for (const i of usable) {
    const raw = i.url.split('/').filter(Boolean).pop() ?? '';
    const key = raw.replace(/^@/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (key.length > 1 && i.platform !== 'Other') byHandle.set(key, [...(byHandle.get(key) ?? []), i.platform]);
  }
  const handleNote = byHandle.size > 1 ? [...byHandle.entries()].map(([h, p]) => `${h} (${p.join(', ')})`).join(' vs ') : '';
  return { items, usable, dead, conflicts, handleNote };
}

/** Evidence that the site serves a physical area / has a named practitioner. */
export function localIntent(c: Ctx) {
  const pages = okPages(c);
  const places = uniq(pages.flatMap((p) => p.signals.localHints.places));
  const people = uniq(pages.flatMap((p) => p.signals.people));
  const phone = pages.some((p) => p.signals.localHints.phone);
  const address = pages.some((p) => p.signals.localHints.address);
  const inPerson = pages.some((p) => p.signals.localHints.inPerson);
  const nl = pages.some((p) => p.signals.localHints.nl) || hostOf(c).endsWith('.nl');
  const evidence = [address, phone, inPerson, people.length > 0].filter(Boolean).length;
  return { likely: places.length > 0 && evidence > 0, places, people, phone, address, inPerson, nl };
}

const gradeLetter = (pct: number) => (pct >= 0.9 ? 'A' : pct >= 0.7 ? 'B' : pct >= 0.5 ? 'C' : pct >= 0.3 ? 'D' : 'F');

/** Security header checklist from the primary response (HSTS 3 · CSP 2 · framing 2 · nosniff 2 · referrer 1 = 10). */
export function securityHeaders(h: Record<string, string>) {
  const csp = h['content-security-policy'] || '';
  const checks = [
    { key: 'Strict-Transport-Security', pts: 3, ok: !!h['strict-transport-security'] },
    { key: 'Content-Security-Policy', pts: 2, ok: !!csp },
    { key: 'X-Frame-Options / frame-ancestors', pts: 2, ok: !!h['x-frame-options'] || /frame-ancestors/i.test(csp) },
    { key: 'X-Content-Type-Options', pts: 2, ok: /nosniff/i.test(h['x-content-type-options'] || '') },
    { key: 'Referrer-Policy', pts: 1, ok: !!h['referrer-policy'] },
  ];
  const pts = checks.filter((x) => x.ok).reduce((a, x) => a + x.pts, 0);
  return { checks, pts, grade: gradeLetter(pts / 10) };
}

/**
 * Speed is only evidence of quality when there is something to load. A near-empty page is fast by default, so the
 * speed rules' weight shrinks (to a quarter) as the main page gets thinner than ~300 words.
 */
function thinScale(c: Ctx, base: number): number {
  const words = c.primary.renderedWords ?? c.primary.rawWords;
  return Math.round(base * Math.max(0.25, Math.min(1, words / 300)) * 10) / 10;
}

/** Where the speed numbers came from — shown next to every vital so nobody mistakes an estimate for field data. */
function labSource(c: Ctx): string {
  if (c.psi?.ok) return 'PageSpeed (Lighthouse mobile)';
  return c.localPerf?.throttled ? 'local lab estimate (Slow 4G, 4× CPU) — PageSpeed unavailable' : 'local browser, unthrottled — indicative only';
}

/** Plain description of what is wrong across a set of per-page lengths. */
function lengthIssues(pages: { len: number; url: string }[], lo: number, hi: number) {
  const missing = pages.filter((p) => p.len === 0);
  const short = pages.filter((p) => p.len > 0 && p.len < lo);
  const long = pages.filter((p) => p.len > hi);
  return { missing, short, long, longest: Math.max(0, ...long.map((p) => p.len)) };
}

// ---------- rules ----------
const RULE_SPECS: RuleSpec[] = [
  // ================= CRAWL & INDEX =================
  {
    id: 'c.status', priority: 'P0', weight: 4,
    title: 'Your page loads successfully',
    why: 'If the page returns an error, search engines and AI tools simply cannot see it.',
    target: 'Final HTTP status 200',
    evaluate(c) {
      const p = c.primary;
      const ok = p.status >= 200 && p.status < 300;
      return {
        score: ok ? 1 : 0,
        blocking: !ok,
        summary: ok ? 'The page loads correctly.' : `The page did not load (${p.status ? 'HTTP ' + p.status : p.error || 'no response'}). Search engines see an error instead of your content.`,
        found: p.status ? `HTTP ${p.status}` : p.error || 'No response',
        affected: ok ? [] : [p.url],
      };
    },
  },
  {
    id: 'c.redirects', priority: 'P1', weight: 3,
    title: 'No unnecessary redirect chains',
    why: 'Every extra redirect slows the page down and can make crawlers give up.',
    target: '≤ 1 redirect hop, no loops',
    evaluate(c) {
      const r = perPage(c, (p) => {
        const hops = Math.max(0, p.hops.length - 1);
        return hops <= 1 ? 1 : hops === 2 ? 0.5 : 0;
      }, true);
      if (r.score === null) return NA('Page could not be fetched.');
      const maxHops = Math.max(...c.pages.map((p) => Math.max(0, p.hops.length - 1)));
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Pages load directly or with a single redirect.' : `Some pages go through ${maxHops} redirects before loading.`,
        found: `Primary: ${Math.max(0, c.primary.hops.length - 1)} hop(s) · worst: ${maxHops}`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'c.https', priority: 'P1', weight: 5,
    title: 'Secure connection (HTTPS) everywhere',
    why: 'Browsers warn visitors about insecure pages and search engines prefer HTTPS.',
    target: 'HTTPS final URL, zero mixed-content requests',
    evaluate(c) {
      const https = c.primary.finalUrl.startsWith('https:');
      const mixed = c.insecureRequests + (c.primary.signals?.mixedContentRefs ?? 0);
      if (!https) return { score: 0, summary: 'The site is not served over HTTPS.', found: c.primary.finalUrl.split('/')[0], affected: [c.primary.finalUrl] };
      if (mixed > 0) return { score: 0.5, summary: `The page is secure, but loads ${mixed} resource(s) over insecure HTTP, which browsers may block.`, found: `${mixed} mixed-content reference(s)`, affected: [c.primary.finalUrl] };
      return { score: 1, summary: 'Secure HTTPS with no mixed content.', found: 'HTTPS, 0 mixed-content' };
    },
  },
  {
    id: 'c.robots', priority: 'P1', weight: 4,
    title: 'robots.txt file is present and points to your sitemap',
    why: 'robots.txt is the first file every crawler reads. A broken one can block your whole site by accident.',
    target: '/robots.txt returns 200, valid text, declares Sitemap:',
    evaluate(c) {
      const r = c.discovery.robots;
      if (r.status >= 500) return { score: 0.1, summary: 'robots.txt returns a server error — Google treats this as "do not crawl anything".', found: `HTTP ${r.status}` };
      if (!r.valid) return { score: 0.4, summary: 'No robots.txt file found. Crawlers will assume everything is allowed, but you cannot guide them.', found: `HTTP ${r.status || 'no response'}` };
      if (!r.sitemaps.length) return { score: 0.8, summary: 'robots.txt exists but does not tell crawlers where your sitemap is.', found: 'No Sitemap: directive' };
      return { score: 1, summary: 'robots.txt is valid and points to the sitemap.', found: `${r.sitemaps.length} Sitemap directive(s)` };
    },
  },
  {
    id: 'c.noindex', priority: 'P0', weight: 5,
    title: 'Pages are allowed to appear in search results',
    why: 'A "noindex" instruction tells Google and Bing to hide the page from results completely.',
    target: 'No noindex in meta robots or X-Robots-Tag',
    evaluate(c) {
      const hit = (p: PageSnapshot) => noindex(p.signals?.robotsMeta || '') || noindex(p.xRobots);
      const pages = okPages(c);
      if (!pages.length) return NA('No page content to inspect.');
      const primaryBad = hit(c.primary);
      const hidden = pages.filter(hit);
      // Hiding a checkout, member profile or booking widget is normal. Only hidden CONTENT pages (and the main page) are a problem.
      const bad = hidden.filter((p) => p.isPrimary || !UTILITY_PATH.test(pathOf(p.finalUrl)));
      const intended = hidden.filter((p) => !bad.includes(p));
      const judged = pages.filter((p) => p.isPrimary || !UTILITY_PATH.test(pathOf(p.finalUrl)));
      const score = 1 - bad.reduce((s, p) => s + (p.isPrimary ? PRIMARY_PAGE_WEIGHT : 1), 0) / judged.reduce((s, p) => s + (p.isPrimary ? PRIMARY_PAGE_WEIGHT : 1), 0);
      const label = (p: PageSnapshot) => `${short(p.finalUrl)}: ${p.signals?.robotsMeta || p.xRobots}`;
      return {
        score,
        blocking: primaryBad,
        summary: bad.length ? (primaryBad ? 'Your main page tells search engines NOT to index it, so it can never rank.' : `${bad.length} content page(s) are hidden from search with "noindex".`) : intended.length ? `Only utility pages are hidden from search (${intended.map((p) => short(p.finalUrl)).join(', ')}) — that is normal.` : 'No page is hidden from search engines.',
        found: [bad.length && bad.map(label).join(' · '), intended.length && `intentional: ${intended.map(label).join(' · ')}`].filter(Boolean).join(' | ') || 'No noindex found',
        affected: bad.map((p) => p.finalUrl),
      };
    },
  },
  {
    id: 'c.canonical', priority: 'P1', weight: 6,
    title: 'Each page names itself as the "official" version',
    why: 'A canonical tag stops duplicate versions of a page competing with each other in search.',
    target: '<link rel="canonical"> present and equal to the page URL',
    evaluate(c) {
      const r = perPage(c, (p, s) => {
        if (!s.canonical) return 0.4;
        return urlKey(s.canonical) === urlKey(p.finalUrl) ? 1 : 0.3;
      });
      if (r.score === null) return NA('No pages to inspect.');
      const missing = okPages(c).filter((p) => !p.signals.canonical).length;
      const mismatch = okPages(c).filter((p) => p.signals.canonical && urlKey(p.signals.canonical) !== urlKey(p.finalUrl)).length;
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Canonical tags are present and consistent.' : `${missing ? missing + ' page(s) have no canonical tag. ' : ''}${mismatch ? mismatch + ' page(s) point their canonical at a different URL.' : ''}`.trim(),
        found: `${missing} missing · ${mismatch} mismatched`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'c.sitemap', priority: 'P1', weight: 7,
    title: 'A valid XML sitemap lists your pages',
    why: 'A sitemap is a map you hand to search engines so new and deep pages are discovered quickly.',
    target: 'Valid <urlset> / <sitemapindex> with ≥ 1 URL',
    evaluate(c) {
      const s = c.discovery.sitemaps;
      const good = s.find((x) => x.valid);
      if (good) {
        const total = s.filter((x) => x.kind === 'urlset').reduce((a, x) => a + x.urlCount, 0);
        return total === 0 && good.kind === 'urlset'
          ? { score: 0.3, summary: 'A sitemap exists but it is empty.', found: `${good.url} — 0 URLs` }
          : { score: 1, summary: `Sitemap found with ${total ? total.toLocaleString() + ' pages' : 'child sitemaps'}.`, found: `${good.url} (${good.kind}${total ? ', ' + total + ' URLs' : ''})` };
      }
      const bad = s.find((x) => x.status === 200);
      if (bad) return { score: 0.3, summary: `A sitemap file exists but is not valid XML (${bad.error || 'unknown problem'}).`, found: `${bad.url}: ${bad.error}` };
      return { score: 0, summary: 'No sitemap found. Search engines must discover your pages by following links only.', found: `Tried: ${s.map((x) => short(x.url)).join(', ') || '/sitemap.xml'}` };
    },
  },
  {
    id: 'c.sitemap_parity', priority: 'P2', weight: 5,
    title: 'Sitemap and real pages agree',
    why: 'Listing broken or hidden pages in your sitemap sends mixed signals and wastes crawl time.',
    target: 'Sitemap URLs return 200 and are indexable; target page is listed',
    evaluate(c) {
      const urls = c.discovery.sitemapUrls;
      if (!urls.length) return NA('No sitemap URLs to compare.');
      const keys = new Set(urls.map(urlKey));
      // Rendered sample pages that the sitemap lists + one cheap probe per sitemap file.
      const bad = (status: number, robots: string, xr: string) => status >= 400 || status === 0 || noindex(robots) || noindex(xr);
      const conflicts: { url: string; status: number; noindex: boolean }[] = c.pages
        .filter((p) => keys.has(urlKey(p.url)) && bad(p.status, p.signals?.robotsMeta || '', p.xRobots))
        .map((p) => ({ url: p.url, status: p.status, noindex: noindex(p.signals?.robotsMeta || '') || noindex(p.xRobots) }));
      for (const pr of c.discovery.sitemapProbes ?? []) {
        if ((pr.status >= 400 || pr.status === 0 || pr.noindex) && !conflicts.some((x) => urlKey(x.url) === urlKey(pr.url))) conflicts.push({ url: pr.url, status: pr.status, noindex: pr.noindex });
      }
      if (conflicts.length) {
        // Graded, not binary: one stray member-profile URL among many healthy ones is untidy, not catastrophic.
        const checkedKeys = new Set([...c.pages.filter((p) => keys.has(urlKey(p.url))).map((p) => urlKey(p.url)), ...(c.discovery.sitemapProbes ?? []).map((p) => urlKey(p.url))]);
        const ratio = conflicts.length / Math.max(conflicts.length, checkedKeys.size);
        return {
          score: clamp(1 - ratio * 1.2) * 0.8,
          summary: `${conflicts.length} of ${checkedKeys.size || conflicts.length} sitemap URL(s) we checked are broken or set to noindex — a direct contradiction.`,
          found: conflicts.map((p) => `${short(p.url)} → ${p.status || 'error'}${p.noindex ? ' noindex' : ''}`).join(' · '),
          affected: conflicts.map((p) => p.url),
        };
      }
      const truncated = urls.length >= MAX_SITEMAP_URLS;
      const inMap = keys.has(urlKey(c.primary.finalUrl)) || keys.has(urlKey(c.url));
      if (!inMap && !truncated) return { score: 0.7, summary: 'The audited page is not listed in your sitemap.', found: `${short(c.url)} not in ${urls.length} sitemap URLs`, affected: [c.url] };
      return { score: 1, summary: 'Sitemap entries match what is actually live and indexable.', found: `${urls.length}${truncated ? '+' : ''} sitemap URLs, no conflicts in sample` };
    },
  },
  {
    id: 'c.sitemap_errors', priority: 'P2', weight: 3,
    title: 'Every sitemap file can be read',
    why: 'If one file inside your sitemap index fails, Google silently skips every URL listed in it.',
    target: 'All child sitemaps return 200 with valid XML',
    evaluate(c) {
      const all = c.discovery.sitemaps;
      if (!all.some((s) => s.valid)) return NA('No working sitemap to diagnose (see the sitemap check).');
      const failed = all.filter((s) => !s.valid);
      const empty = all.filter((s) => s.valid && s.kind === 'urlset' && s.urlCount === 0);
      const note = empty.length ? ` · ${empty.length} empty file(s): ${empty.map((s) => short(s.url)).join(', ')}` : '';
      if (!failed.length) return { score: 1, summary: `All ${all.length} sitemap file(s) are readable.`, found: `${all.length} file(s) OK${note}` };
      return {
        score: Math.max(0.2, 1 - failed.length / Math.max(2, all.length)),
        summary: `${failed.length} sitemap file(s) cannot be read, so the URLs inside are invisible to search engines.`,
        found: failed.map((s) => `${short(s.url)} → ${s.error || 'HTTP ' + s.status}${s.contentType ? ` · ${s.contentType}` : ''}${s.snippet ? ` · “${s.snippet.slice(0, 80)}”` : ''}`).join(' · ') + note,
        affected: failed.map((s) => s.url),
      };
    },
  },
  {
    id: 'c.security_headers', priority: 'P2', weight: 2,
    title: 'Browser security headers are set',
    why: 'Security headers protect visitors from clickjacking and downgrade attacks, and are a visible trust signal in site-quality checks.',
    target: 'HSTS, CSP, X-Frame-Options (or frame-ancestors), X-Content-Type-Options, Referrer-Policy',
    evaluate(c) {
      if (!c.primary.status || !c.primary.finalUrl.startsWith('https:')) return NA('Needs an HTTPS response to inspect.');
      const { checks, pts, grade } = securityHeaders(c.primary.headers);
      const missing = checks.filter((x) => !x.ok).map((x) => x.key);
      return {
        score: pts / 10,
        summary: missing.length ? `Security headers grade ${grade}: missing ${missing.join(', ')}.` : 'All the main security headers are set (grade A).',
        found: `Grade ${grade} (${pts}/10) · ${checks.map((x) => `${x.ok ? '✓' : '✗'} ${x.key}`).join(' · ')}`,
        affected: missing.length ? [c.primary.finalUrl] : [],
      };
    },
  },
  {
    id: 'c.bing_ready', priority: 'P2', weight: 2,
    title: 'Bing can crawl you and learn about changes',
    why: 'Bing’s index feeds Copilot and several other AI assistants. Open Bingbot access, a sitemap with dates, and IndexNow let new or changed pages be picked up in minutes instead of weeks.',
    target: 'Bingbot allowed (robots.txt + live request), sitemap with <lastmod>; IndexNow key file recommended',
    evaluate(c) {
      const b = c.discovery.bing;
      if (!b) return NA('Bingbot check unavailable.');
      const lastmod = c.discovery.sitemaps.some((s) => s.lastmod);
      const sitemap = c.discovery.sitemaps.some((s) => s.valid);
      const access = b.robots === 'blocked' ? 0 : b.probeBlocked ? 0.2 : 1;
      const score = 0.7 * access + 0.15 * (lastmod ? 1 : 0) + 0.15 * (sitemap ? 1 : 0);
      const issues = [
        b.robots === 'blocked' && 'robots.txt blocks Bingbot',
        b.probeBlocked && `a request as Bingbot gets HTTP ${b.probeStatus} (firewall / CDN rule)`,
        !lastmod && sitemap && 'the sitemap has no <lastmod> dates',
        !sitemap && 'there is no sitemap for Bing to read',
      ].filter(Boolean);
      const cf = /cloudflare/i.test(c.primary.headers.server || '') || !!c.primary.headers['cf-ray'];
      return {
        score,
        summary: issues.length ? `Bing readiness: ${issues.join('; ')}.` : 'Bingbot is allowed and the sitemap carries dates.',
        // An IndexNow key file lives at /<key>.txt — its name is the secret, so it cannot be discovered from outside; it is advice, not a measured check.
        found: `Bingbot robots: ${b.robots} · live probe: HTTP ${b.probeStatus || '—'}${b.probeBlocked ? ' (blocked)' : ''} · sitemap lastmod: ${lastmod ? '✓' : '✗'} · IndexNow: not detectable from outside · Cloudflare: ${cf ? 'yes (Crawler Hints available)' : 'no'}`,
        affected: score < 0.99 ? [c.url] : [],
      };
    },
  },
  {
    id: 'c.pages_ok', priority: 'P1', weight: 6,
    title: 'Other sampled pages load successfully',
    why: 'Broken pages waste crawl budget and frustrate visitors who land on them.',
    target: 'All sampled pages return HTTP 200',
    evaluate(c) {
      const others = c.pages.filter((p) => !p.isPrimary);
      if (!others.length) return NA('No additional pages were sampled.');
      const bad = others.filter((p) => !(p.status >= 200 && p.status < 300));
      return {
        score: 1 - bad.length / others.length,
        summary: bad.length ? `${bad.length} of ${others.length} sampled pages returned an error.` : `All ${others.length} sampled pages load correctly.`,
        found: bad.length ? bad.map((p) => `${short(p.url)} → ${p.status || p.error}`).join(' · ') : `${others.length}/${others.length} OK`,
        affected: bad.map((p) => p.url),
      };
    },
  },
  {
    id: 'c.hreflang', priority: 'P2', weight: 3,
    title: 'Language versions are linked correctly',
    why: 'hreflang tells Google which language version to show to which visitor.',
    target: 'Self-referencing hreflang + x-default',
    evaluate(c) {
      const withH = okPages(c).filter((p) => p.signals.hreflang.length);
      if (!withH.length) {
        // No hreflang at all: only a problem when the site visibly links to other language versions.
        const switchers = okPages(c).filter((p) => p.signals.langLinks.length);
        if (!switchers.length) return NA('Single-language site — not applicable.');
        const langs = uniq(switchers.flatMap((p) => p.signals.langLinks)).slice(0, 5);
        return {
          score: 0,
          summary: 'The site links to other language versions but declares no hreflang tags, so Google may treat them as duplicates or show the wrong language.',
          found: `Language links: ${langs.join(', ')} · hreflang tags: none`,
          affected: switchers.map((p) => p.finalUrl),
        };
      }
      const bad = withH.filter((p) => {
        const hs = p.signals.hreflang;
        const self = hs.some((h) => urlKey(h.href) === urlKey(p.finalUrl));
        return !(self && hs.some((h) => h.lang === 'x-default'));
      });
      return {
        score: 1 - bad.length / withH.length,
        summary: bad.length ? 'Language tags are missing a self-reference or an x-default fallback.' : 'Language tags are complete.',
        found: `${bad.length}/${withH.length} pages incomplete`,
        affected: bad.map((p) => p.finalUrl),
      };
    },
  },

  // ================= PERFORMANCE & JS PARITY =================
  {
    id: 'p.parity', priority: 'P1', weight: 9,
    title: 'Content is visible without running JavaScript',
    why: 'Most AI crawlers and many search bots read only the raw HTML. If your text appears only after scripts run, they see an empty page.',
    target: 'Raw-HTML text ≥ 85% of rendered text',
    evaluate(c) {
      const p = c.primary;
      if (p.parity === null || p.renderedWords === null) return NA('Browser rendering was unavailable.');
      const blocking = (p.rawWords < 100 && p.renderedWords >= 400) || (p.parity < 0.5 && p.renderedWords - p.rawWords >= 400);
      const score = p.parity >= 0.85 ? 1 : p.parity >= 0.5 ? 0.3 + ((p.parity - 0.5) / 0.35) * 0.55 : (p.parity / 0.5) * 0.3;
      return {
        score,
        blocking,
        summary: p.parity >= 0.85 ? 'The main text is already in the HTML that crawlers download.' : blocking ? `Most of your content (${pct(1 - p.parity)}) only appears after JavaScript runs. AI crawlers and many bots see a nearly empty page.` : `${pct(1 - p.parity)} of the page text only appears after JavaScript runs.`,
        found: `${p.rawWords} raw words vs ${p.renderedWords} rendered (${pct(p.parity)})`,
        affected: p.parity < 0.85 ? [p.finalUrl] : [],
      };
    },
  },
  {
    id: 'p.lcp', priority: 'P1', weight: 8,
    title: 'Main content appears quickly (LCP)',
    why: 'Slow pages lose visitors and rank lower. Google measures when the biggest element shows up.',
    target: 'Largest Contentful Paint ≤ 2.5 s (mobile)',
    evaluate(c) {
      const ms = c.psi?.ok ? c.psi.lcpMs : c.localPerf?.lcpMs ?? undefined;
      if (ms == null) return NA('No timing data (PageSpeed unavailable, browser unavailable).');
      const src = labSource(c);
      const score = ms <= 2500 ? 1 : ms <= 4000 ? 1 - ((ms - 2500) / 1500) * 0.5 : Math.max(0, 0.5 - ((ms - 4000) / 4000) * 0.5);
      return {
        score,
        weight: thinScale(c, 8),
        summary: ms <= 2500 ? `Main content shows in ${(ms / 1000).toFixed(1)} s — fast.` : `Main content takes ${(ms / 1000).toFixed(1)} s to appear. Google wants under 2.5 s.`,
        found: `${Math.round(ms)} ms · ${src}`,
        affected: ms > 2500 ? [c.primary.finalUrl] : [],
      };
    },
  },
  {
    id: 'p.cls', priority: 'P1', weight: 5,
    title: 'Page layout does not jump around (CLS)',
    why: 'Content that shifts while loading makes visitors tap the wrong thing.',
    target: 'Cumulative Layout Shift ≤ 0.1',
    evaluate(c) {
      const v = c.psi?.ok ? c.psi.cls : c.localPerf?.cls ?? undefined;
      if (v == null) return NA('No layout-shift data.');
      const score = v <= 0.1 ? 1 : v <= 0.25 ? 1 - ((v - 0.1) / 0.15) * 0.5 : Math.max(0, 0.5 - ((v - 0.25) / 0.5) * 0.5);
      return {
        score,
        weight: thinScale(c, 5),
        summary: v <= 0.1 ? 'Layout is stable while loading.' : `The layout shifts while loading (score ${v}). Aim for 0.1 or less.`,
        found: `CLS ${v} · ${labSource(c)}`,
        affected: v > 0.1 ? [c.primary.finalUrl] : [],
      };
    },
  },
  {
    id: 'p.tbt', priority: 'P1', weight: 6,
    title: 'Page responds to taps quickly (INP / TBT)',
    why: 'Heavy scripts freeze the page so taps and clicks feel laggy.',
    target: 'INP ≤ 200 ms (or Total Blocking Time ≤ 200 ms)',
    evaluate(c) {
      if (c.psi?.ok && c.psi.inpMs != null) {
        const v = c.psi.inpMs;
        const score = v <= 200 ? 1 : v <= 500 ? 1 - ((v - 200) / 300) * 0.6 : 0.2;
        return { score, summary: v <= 200 ? 'Real visitors see snappy interactions.' : `Real-user interaction delay is ${v} ms (target ≤ 200).`, found: `INP ${v} ms (field data)`, affected: v > 200 ? [c.primary.finalUrl] : [] };
      }
      // PageSpeed's TBT when we have it; otherwise our own Long-Task estimate from the throttled lab run.
      const fromPsi = c.psi?.ok ? c.psi.tbtMs : undefined;
      const lab = c.localPerf?.throttled ? c.localPerf.tbtMs : null;
      const v = fromPsi ?? lab ?? undefined;
      if (v == null) return NA(c.psi?.ok ? 'No blocking-time data.' : 'Needs PageSpeed (set PAGESPEED_API_KEY) or a local browser for the lab estimate.');
      const score = v <= 200 ? 1 : v <= 600 ? 1 - ((v - 200) / 400) * 0.5 : Math.max(0.1, 0.5 - ((v - 600) / 1800) * 0.4);
      const src = fromPsi != null ? 'lab' : 'lab estimate from Long Tasks, 4× CPU slowdown';
      // A single-run lab estimate on a developer machine is noisy: it counts half as much as a real PageSpeed number.
      return { score, weight: thinScale(c, fromPsi != null ? 6 : 3), summary: v <= 200 ? 'Scripts do not block the page for long.' : `Scripts block the page for about ${v} ms while loading (target ≤ 200).`, found: `TBT ${v} ms (${src})`, affected: v > 200 ? [c.primary.finalUrl] : [] };
    },
  },
  {
    id: 'p.ttfb', priority: 'P2', weight: 2,
    title: 'Server answers promptly',
    why: 'Everything else waits for the server. A slow first byte slows the whole page.',
    target: 'Time to first byte ≤ 800 ms',
    evaluate(c) {
      const t = c.primary.ttfbMs;
      if (!t) return NA('No timing available.');
      return {
        score: t <= 800 ? 1 : t <= 1800 ? 0.5 : 0.2,
        weight: thinScale(c, 2),
        summary: t <= 800 ? `Server responded in ${t} ms.` : `The server took ${t} ms to start responding. Caching or a CDN usually fixes this.`,
        found: `TTFB ${t} ms`,
        affected: t > 800 ? [c.primary.finalUrl] : [],
      };
    },
  },
  {
    id: 'p.viewport', priority: 'P1', weight: 3,
    title: 'Page is set up for mobile screens',
    why: 'Google indexes the mobile version first. Without a viewport tag, phones show a tiny desktop page.',
    target: '<meta name="viewport" content="width=device-width, initial-scale=1">',
    evaluate(c) {
      const r = perPage(c, (_, s) => (/width\s*=\s*device-width/i.test(s.viewport) ? 1 : 0), true);
      if (r.score === null) return NA('No pages to inspect.');
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Mobile viewport is configured.' : `${pagesLabel(r.failing.length, r.scored)} lack a mobile viewport tag.`,
        found: r.failing.length ? `${r.failing.length} without viewport` : 'width=device-width',
        affected: r.failing,
      };
    },
  },
  {
    id: 'p.img_dims', priority: 'P2', weight: 3,
    title: 'Images reserve their space',
    why: 'Images without width and height make the page jump when they load.',
    target: '≥ 90% of <img> have width & height',
    evaluate(c) {
      const r = perPage(c, (_, s) => (s.images.total ? 1 - s.images.missingDimensions / s.images.total >= 0.9 ? 1 : 1 - s.images.missingDimensions / s.images.total : null), true);
      if (r.score === null) return NA('No images found.');
      const miss = okPages(c).reduce((a, p) => a + p.signals.images.missingDimensions, 0);
      const tot = okPages(c).reduce((a, p) => a + p.signals.images.total, 0);
      return {
        score: r.score,
        // Without real-user speed data, image sizing is the best predictor of layout shift we can measure.
        weight: c.psi?.ok ? undefined : 5,
        summary: r.score >= 0.99 ? 'Images declare their size.' : `${miss} of ${tot} images have no width/height, causing layout jumps.`,
        found: `${miss}/${tot} missing dimensions`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'p.img_lcp', priority: 'P2', weight: 3,
    title: 'The first image is not delayed',
    why: 'Lazy-loading the top image makes the main content appear later.',
    target: 'First <img> is not loading="lazy"',
    evaluate(c) {
      const r = perPage(c, (_, s) => (s.images.total ? (s.images.firstIsLazy ? 0 : 1) : null), true);
      if (r.score === null) return NA('No images found.');
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'The top image loads immediately.' : 'The first (top) image is set to lazy-load, which delays the main content.',
        found: `${r.failing.length} page(s) with lazy first image`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'p.img_format', priority: 'P2', weight: 2,
    title: 'Modern, lightweight image formats',
    why: 'WebP/AVIF images are often 30–50% smaller than JPEG/PNG.',
    target: '≥ 60% of images are WebP / AVIF / SVG',
    evaluate(c) {
      const imgs = okPages(c).reduce((a, p) => a + p.signals.images.total, 0);
      const modern = okPages(c).reduce((a, p) => a + p.signals.images.modernFormat, 0);
      if (imgs < 3) return NA('Too few images to judge.');
      const share = modern / imgs;
      return {
        score: Math.min(1, share / 0.6),
        weight: c.psi?.ok ? undefined : 4,
        summary: share >= 0.6 ? 'Most images use modern formats.' : `Only ${pct(share)} of images use WebP/AVIF/SVG.`,
        found: `${modern}/${imgs} modern`,
        affected: share < 0.6 ? okPages(c).filter((p) => p.signals.images.total && p.signals.images.modernFormat / p.signals.images.total < 0.6).map((p) => p.finalUrl) : [],
      };
    },
  },
  {
    id: 'p.embeds', priority: 'P2', weight: 3,
    title: 'Video players load only when needed',
    why: 'A YouTube/Vimeo player loaded up-front downloads hundreds of KB of scripts before the visitor presses play, which is a common cause of slow mobile pages.',
    target: 'Embedded video iframes use loading="lazy" or a click-to-play cover image',
    evaluate(c) {
      const r = perPage(c, (_, s) => (s.videoEmbeds.total ? Math.max(0.2, 1 - 0.3 * s.videoEmbeds.eager) : null), true);
      if (r.score === null) return NA('No embedded video players found.');
      const eager = okPages(c).reduce((a, p) => a + p.signals.videoEmbeds.eager, 0);
      const total = okPages(c).reduce((a, p) => a + p.signals.videoEmbeds.total, 0);
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Video players are deferred.' : `${eager} of ${total} embedded video player(s) load immediately, adding weight before anyone presses play.`,
        found: `${eager}/${total} eager video iframes`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'p.a11y', priority: 'P2', weight: 5,
    title: 'Page is accessible to everyone',
    why: 'Accessible pages work for more people, tend to be easier for machines to read, and since June 2025 the European Accessibility Act makes WCAG-level accessibility a legal expectation for most online services and shops in the EU.',
    target: 'axe-core accessibility score ≥ 85 against WCAG 2.2 AA (no unnamed links/buttons, unlabeled fields or low contrast)',
    evaluate(c) {
      const withAxe = c.pages.filter((p) => p.axe && p.status >= 200 && p.status < 300);
      if (withAxe.length) {
        let sum = 0;
        let w = 0;
        const failing: string[] = [];
        for (const p of withAxe) {
          const sc = (pageA11yScore(p) ?? 0) / 100;
          const pw = p.isPrimary ? PRIMARY_PAGE_WEIGHT : 1;
          sum += sc * pw;
          w += pw;
          if (sc < 0.85) failing.push(p.finalUrl);
        }
        const s100 = summarizeA11y(c.pages)!;
        const score = clamp(sum / w / 0.85); // 85+ counts as a pass: our scoring also counts best-practice advice that Lighthouse does not
        const top = s100.topViolations.slice(0, 3);
        const crit = s100.counts.critical + s100.counts.serious;
        const media = s100.mediaAlternatives;
        return {
          score,
          // Local axe-core is deterministic and does not depend on a PageSpeed quota, so it carries full weight.
          summary: s100.score >= 85 ? `Accessibility score ${s100.score}/100 (WCAG 2.2 AA, axe-core).` : `Accessibility score ${s100.score}/100 against WCAG 2.2 AA — ${crit ? `${crit} serious/critical issue type(s)` : 'only minor issues'}${top.length ? `, mainly: ${top.map((t) => t.help.toLowerCase()).join('; ')}` : ''}.${media.embeds > media.withTranscriptOrTrack ? ` ${media.embeds - media.withTranscriptOrTrack} of ${media.embeds} video(s) have no captions or transcript.` : ''}`,
          found: `axe-core ${s100.score}/100 over ${withAxe.length} page(s) · ${s100.counts.critical} critical · ${s100.counts.serious} serious · ${s100.counts.moderate} moderate · ${s100.counts.minor} minor · top: ${top.map((t) => `${t.id} (${t.nodeCount} on ${t.pages} page${t.pages === 1 ? '' : 's'})`).join(', ') || 'none'}${s100.needsManualReview.length ? ` · needs a human: ${s100.needsManualReview.map((r) => r.id).join(', ')}` : ''}${c.psi?.ok && c.psi.accessibilityScore != null ? ` · Lighthouse ${c.psi.accessibilityScore}` : ''}`,
          affected: failing,
        };
      }
      const s = c.psi?.ok ? c.psi.accessibilityScore : undefined;
      if (s != null) return { score: Math.min(1, s / 90), summary: s >= 90 ? `Accessibility score ${s}/100.` : `Accessibility score is ${s}/100 — target 90+.`, found: `Lighthouse a11y ${s}`, affected: s < 90 ? [c.primary.finalUrl] : [] };
      // No browser and no PageSpeed: fall back to what we can count in the HTML. Colour contrast is NOT measured here.
      const r = perPage(c, (_, p) => {
        const a = p.a11y;
        const points = a.emptyLinks + a.emptyButtons + a.unlabeledInputs + (a.zoomBlocked ? 3 : 0);
        return Math.max(0, 1 - points / 8);
      }, true);
      if (r.score === null) return NA('Needs a browser (axe-core) or the PageSpeed API.');
      const sumOf = (k: 'emptyLinks' | 'emptyButtons' | 'unlabeledInputs') => okPages(c).reduce((a, p) => a + p.signals.a11y[k], 0);
      const zoom = okPages(c).filter((p) => p.signals.a11y.zoomBlocked).length;
      const parts = [
        sumOf('emptyLinks') && `${sumOf('emptyLinks')} link(s) with no accessible name`,
        sumOf('emptyButtons') && `${sumOf('emptyButtons')} button(s) with no accessible name`,
        sumOf('unlabeledInputs') && `${sumOf('unlabeledInputs')} form field(s) without a label`,
        zoom && `pinch-zoom disabled on ${zoom} page(s)`,
      ].filter(Boolean);
      return {
        score: r.score,
        weight: 2, // HTML counters cover a fraction of what axe-core checks (no contrast, no ARIA, no focus) — weigh them accordingly
        summary: r.score >= 0.99 ? 'No basic accessibility problems found in the HTML (contrast is not checked without a browser).' : `Basic accessibility problems: ${parts.join(', ')}.`,
        found: `HTML checks (no axe-core): ${parts.join(' · ') || 'none'}`,
        affected: r.failing,
      };
    },
  },

  // ================= ON-PAGE & SCHEMA =================
  {
    id: 'o.title', priority: 'P1', weight: 8,
    title: 'Page title is present and the right length',
    why: 'The title is the big blue link in Google and the headline AI tools quote.',
    target: '<title> 30–60 characters',
    evaluate(c) {
      const r = perPage(c, (_, s) => {
        const n = s.title.length;
        if (!n) return 0;
        if (n >= 30 && n <= 60) return 1;
        if ((n >= 15 && n < 30) || (n > 60 && n <= 70)) return 0.75;
        return 0.5;
      });
      if (r.score === null) return NA('No pages to inspect.');
      const p = c.primary.signals;
      const pages = contentPages(c);
      const iss = lengthIssues(pages.map((x) => ({ len: x.signals.title.length, url: x.finalUrl })), 30, 60);
      const scope = (n: number) => pagesLabel(n, pages.length);
      const parts = [
        iss.missing.length && `${scope(iss.missing.length)} ${iss.missing.length === 1 && pages.length > 1 ? 'has' : 'have'} no title`,
        iss.short.length && `${scope(iss.short.length)} ${iss.short.length === 1 ? 'has' : 'have'} a title under 30 characters (too vague)`,
        iss.long.length && `${scope(iss.long.length)} ${iss.long.length === 1 ? 'has' : 'have'} a title over 60 characters (longest ${iss.longest}) that search results will cut off`,
      ].filter(Boolean);
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Titles are well sized.' : `${parts.join('; ')}.`,
        found: `${p ? `Primary: “${p.title.slice(0, 100)}” (${lenLabel(p.title.length)})` : 'n/a'} · ${iss.missing.length} missing · ${iss.short.length} short · ${iss.long.length} long`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'o.title_unique', priority: 'P1', weight: 4,
    title: 'Every page has its own title',
    why: 'Identical titles make pages look like duplicates and confuse both people and algorithms.',
    target: 'No duplicate titles across sampled pages',
    evaluate(c) {
      const pages = contentPages(c).filter((p) => p.signals.title);
      if (pages.length < 2) return NA('Needs 2+ pages.');
      const seen = new Map<string, string[]>();
      for (const p of pages) seen.set(p.signals.title.toLowerCase(), [...(seen.get(p.signals.title.toLowerCase()) ?? []), p.finalUrl]);
      const dups = [...seen.values()].filter((v) => v.length > 1).flat();
      return {
        score: 1 - dups.length / pages.length,
        summary: dups.length ? `${dups.length} pages share the same title.` : 'All sampled titles are unique.',
        found: dups.length ? `${dups.length} duplicates` : 'No duplicates',
        affected: dups,
      };
    },
  },
  {
    id: 'o.description', priority: 'P1', weight: 5,
    title: 'Page summary (meta description) is present',
    why: 'This is the text shown under your link in search. A good one wins clicks and gives AI a ready-made summary.',
    target: 'Meta description 70–155 characters',
    evaluate(c) {
      const r = perPage(c, (_, s) => {
        const n = s.description.length;
        if (!n) return 0;
        // A description that just repeats the title adds nothing (Wix and others fall back to it).
        if (s.description.trim().toLowerCase() === s.title.trim().toLowerCase()) return 0.4;
        if (n >= 70 && n <= 155) return 1;
        if ((n >= 50 && n < 70) || (n > 155 && n <= 180)) return 0.75;
        return 0.5;
      });
      if (r.score === null) return NA('No pages to inspect.');
      const p = c.primary.signals;
      const pages = contentPages(c);
      const iss = lengthIssues(pages.map((x) => ({ len: x.signals.description.length, url: x.finalUrl })), 70, 155);
      const same = pages.filter((x) => x.signals.description && x.signals.description.trim().toLowerCase() === x.signals.title.trim().toLowerCase());
      const scope = (n: number) => pagesLabel(n, pages.length);
      const parts = [
        iss.missing.length && `${scope(iss.missing.length)} ${iss.missing.length === 1 && pages.length > 1 ? 'has' : 'have'} no meta description, so search engines make one up`,
        same.length && `${scope(same.length)} just repeat${same.length === 1 && pages.length > 1 ? 's' : ''} the title as the description`,
        iss.short.length && `${scope(iss.short.length)} ${iss.short.length === 1 ? 'has' : 'have'} a description under 70 characters`,
        iss.long.length && `${scope(iss.long.length)} ${iss.long.length === 1 ? 'has' : 'have'} a description over 155 characters (longest ${iss.longest}) that will be cut off`,
      ].filter(Boolean);
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Descriptions are well sized.' : `${parts.join('; ')}.`,
        found: `${p ? (p.description ? `Primary: “${p.description.slice(0, 100)}” (${lenLabel(p.description.length)})` : 'Primary: missing') : 'n/a'} · ${iss.missing.length} missing · ${same.length} = title · ${iss.short.length} short · ${iss.long.length} long`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'o.desc_unique', priority: 'P2', weight: 2,
    title: 'Every page has its own summary',
    why: 'Copy-pasted descriptions waste the one sentence search engines show for each page.',
    target: 'No duplicate meta descriptions',
    evaluate(c) {
      const pages = contentPages(c).filter((p) => p.signals.description);
      if (pages.length < 2) return NA('Needs 2+ pages with descriptions.');
      const seen = new Map<string, string[]>();
      for (const p of pages) seen.set(p.signals.description.toLowerCase(), [...(seen.get(p.signals.description.toLowerCase()) ?? []), p.finalUrl]);
      const dups = [...seen.values()].filter((v) => v.length > 1).flat();
      return { score: 1 - dups.length / pages.length, summary: dups.length ? `${dups.length} pages share the same description.` : 'Descriptions are unique.', found: `${dups.length} duplicates`, affected: dups };
    },
  },
  {
    id: 'o.og', priority: 'P2', weight: 3,
    title: 'Looks good when shared (Open Graph)',
    why: 'These tags control the preview card on LinkedIn, WhatsApp, Slack and social media.',
    target: 'og:title, og:description, og:image, og:url, twitter:card',
    evaluate(c) {
      const r = perPage(c, (_, s) => {
        const have = [s.og['og:title'], s.og['og:description'], s.og['og:image'], s.og['og:url'], s.twitter['twitter:card']].filter(Boolean).length;
        return have / 5;
      });
      if (r.score === null) return NA('No pages to inspect.');
      const s = c.primary.signals;
      const missing = s ? ['og:title', 'og:description', 'og:image', 'og:url'].filter((k) => !s.og[k]).concat(s.twitter['twitter:card'] ? [] : ['twitter:card']) : [];
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Social preview tags are complete.' : `Shared links will look plain — missing: ${missing.join(', ') || 'on other pages'}.`,
        found: missing.length ? `Missing on primary: ${missing.join(', ')}` : 'Complete',
        affected: r.failing,
      };
    },
  },
  {
    id: 'o.topical', priority: 'P2', weight: 4,
    title: 'Topics have their own deep pages',
    why: 'Search engines and AI assistants reward sites that cover each topic on a dedicated, substantial page that the rest of the site links to — not one long page, thin stubs, or pages nothing links to.',
    target: '≥ 2 substantial (300+ word) pages beyond the homepage, few thin pages, no orphaned sitemap URLs',
    evaluate(c) {
      const g = c.graph;
      if (!g || g.crawled < 3) return NA('Too few internal pages found to map topics.');
      const content = g.nodes.filter((n) => n.status === 200 && !n.noindex && !UTILITY_PATH.test(pathOf(n.url)));
      const home = content.find((n) => n.depth === 0);
      const inner = content.filter((n) => n.depth > 0);
      const deep = inner.filter((n) => n.words >= 300);
      const unknownWords = inner.filter((n) => n.words < 0).length;
      const thin = inner.filter((n) => n.words >= 0 && n.words < 120 && !SHORT_OK.test(pathOf(n.url)));
      const homeH2 = c.primary.signals?.headings.filter((h) => h.level === 2).length ?? 0;
      const bundled = !!home && home.words >= 500 && homeH2 >= 4 && deep.length <= 1;
      const sitemapCount = c.discovery.sitemapUrls.length;
      const orphanShare = g.complete && sitemapCount > 0 ? g.orphans.length / Math.min(sitemapCount, 200) : 0;
      const deepClicks = g.nodes.filter((n) => n.depth >= 4).length / g.nodes.length;
      let score = deep.length >= 2 ? 1 : deep.length === 1 ? 0.7 : 0.35;
      score -= Math.min(0.3, (thin.length / Math.max(1, inner.length - unknownWords)) * 0.5);
      if (bundled) score -= 0.3;
      if (orphanShare > 0.5) score -= 0.25;
      else if (orphanShare > 0.2) score -= 0.12;
      if (deepClicks > 0.3 && g.nodes.length >= 10) score -= 0.1;
      const issues = [
        deep.length === 0 && unknownWords < inner.length / 2 && 'no inner page has 300+ words of its own',
        deep.length === 1 && 'only one inner page has 300+ words',
        bundled && `the homepage carries ${home!.words} words in ${homeH2} sections that could each be a page of their own`,
        thin.length > 0 && `${thin.length} thin page(s) under 120 words (${thin.slice(0, 3).map((n) => short(n.url)).join(', ')})`,
        orphanShare > 0.2 && `${g.orphans.length} sitemap URL(s) that no page links to`,
        deepClicks > 0.3 && g.nodes.length >= 10 && 'many pages are 4+ clicks from the homepage',
      ].filter(Boolean);
      return {
        score: clamp(score),
        summary: issues.length ? `Topic coverage: ${issues.join('; ')}.` : `Topics are covered on ${deep.length} substantial inner pages with healthy internal linking.`,
        found: `${g.crawled} page(s) crawled (${g.complete ? 'whole site' : 'first ' + g.crawled}) · ${deep.length} deep · ${thin.length} thin · ${unknownWords ? unknownWords + ' unreadable (too large) · ' : ''}${g.orphans.length} orphan(s)${g.complete ? '' : ' (not judged: partial crawl)'} · max depth ${g.maxDepth} · clusters: ${g.clusters.map((k) => `${k.segment} ×${k.pages} (~${k.avgWords}w)`).join(', ') || '—'}`,
        affected: [...thin.map((n) => n.url), ...g.orphans.slice(0, 6)],
      };
    },
  },
  {
    id: 'o.favicon', priority: 'P2', weight: 2,
    title: 'Site icon (favicon) is set',
    why: 'The icon appears in browser tabs, bookmarks and Google mobile results. Without one, visitors see a generic globe — it reads as an unfinished site.',
    target: '<link rel="icon"> on pages, or a working /favicon.ico',
    evaluate(c) {
      const pages = contentPages(c);
      if (!pages.length) return NA('No pages to inspect.');
      const declared = pages.filter((p) => p.signals.icons.length).length;
      const probe = c.discovery.favicon;
      const fileOk = !!probe && probe.status === 200 && /^image\/|octet-stream/i.test(probe.contentType);
      if (declared) return { score: 1, summary: 'A site icon is declared.', found: `${declared}/${pages.length} pages declare an icon` };
      if (fileOk) return { score: 0.8, summary: 'No icon is declared in the page head, but /favicon.ico exists. Declare it explicitly so every browser and Google find it.', found: `/favicon.ico → ${probe!.status} ${probe!.contentType}`, affected: [c.primary.finalUrl] };
      return { score: 0, summary: 'No site icon found — browser tabs and Google mobile results show a generic icon.', found: `No <link rel="icon"> · /favicon.ico → ${probe ? probe.status || 'no response' : 'not checked'}`, affected: [c.primary.finalUrl] };
    },
  },
  {
    id: 'o.h1', priority: 'P1', weight: 7,
    title: 'One clear main heading (H1)',
    why: 'The H1 tells visitors and machines what the page is about. There should be exactly one.',
    target: 'Exactly one <h1> per page',
    evaluate(c) {
      const r = perPage(c, (_, s) => (s.h1Count === 1 ? 1 : s.h1Count === 0 ? 0 : 0.6));
      if (r.score === null) return NA('No pages to inspect.');
      const s = c.primary.signals;
      const pages = contentPages(c);
      const none = pages.filter((p) => p.signals.h1Count === 0).length;
      const many = pages.filter((p) => p.signals.h1Count > 1).length;
      const rest = [none && `${pagesLabel(none, pages.length)} ${none === 1 && pages.length > 1 ? 'has' : 'have'} no H1`, many && `${pagesLabel(many, pages.length)} ${many === 1 && pages.length > 1 ? 'has' : 'have'} more than one`].filter(Boolean).join(' and ');
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Each page has exactly one main heading.' : s?.h1Count === 0 ? `The main page has no main heading (H1)${rest && pages.length > 1 ? ` — ${rest}` : ''}.` : s && s.h1Count > 1 ? `The page has ${s.h1Count} main headings; there should be one.` : `Some pages have a missing or duplicated H1: ${rest}.`,
        found: s ? `${s.h1Count} <h1>${s.headings.find((h) => h.level === 1) ? ` — “${s.headings.find((h) => h.level === 1)!.text.slice(0, 70)}”` : ''}` : 'n/a',
        affected: r.failing,
      };
    },
  },
  {
    id: 'o.headings', priority: 'P2', weight: 4,
    title: 'Headings form a logical outline',
    why: 'Clear H2/H3 sections let readers skim and let AI pick the exact section that answers a question.',
    target: 'No skipped levels (H1→H3), at least one H2',
    evaluate(c) {
      const r = perPage(c, (p, s) => {
        const hs = s.headings;
        if (!hs.length) return 0.2;
        let skipped = false;
        for (let i = 1; i < hs.length; i++) if (hs[i].level - hs[i - 1].level > 1) skipped = true;
        const hasH2 = hs.some((h) => h.level === 2);
        const words = p.renderedWords ?? p.rawWords;
        if (!hasH2 && words > 250) return skipped ? 0.3 : 0.5;
        return skipped ? 0.6 : 1;
      });
      if (r.score === null) return NA('No pages to inspect.');
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Heading structure is clean.' : 'Headings skip levels or long pages have no sub-headings (H2).',
        found: `H1–H3 on primary: ${c.primary.signals?.headings.filter((h) => h.level <= 3).length ?? 0}`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'o.landmarks', priority: 'P2', weight: 3,
    title: 'Page uses meaningful HTML sections',
    why: '<main>, <nav>, <header> and <footer> help crawlers separate the real content from menus and boilerplate.',
    target: '<main> + header/nav/footer landmarks',
    evaluate(c) {
      const r = perPage(c, (_, s) => (s.landmarks.main ? 0.6 : 0) + (s.landmarks.header || s.landmarks.nav ? 0.2 : 0) + (s.landmarks.footer ? 0.2 : 0));
      if (r.score === null) return NA('No pages to inspect.');
      const l = c.primary.signals?.landmarks;
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Semantic landmarks are in place.' : l && !l.main ? 'No <main> element marks where the real content starts.' : 'Some semantic landmarks are missing.',
        found: l ? `main:${l.main ? '✓' : '✗'} nav:${l.nav ? '✓' : '✗'} header:${l.header ? '✓' : '✗'} footer:${l.footer ? '✓' : '✗'}` : 'n/a',
        affected: r.failing,
      };
    },
  },
  {
    id: 'o.lang', priority: 'P2', weight: 1,
    title: 'Page declares its language',
    why: 'Helps search engines, screen readers and translation tools handle the page properly.',
    target: '<html lang="…">',
    evaluate(c) {
      const r = perPage(c, (_, s) => (s.lang ? 1 : 0));
      if (r.score === null) return NA('No pages to inspect.');
      return { score: r.score, summary: r.score >= 0.99 ? `Language declared (${c.primary.signals?.lang}).` : 'No language attribute on the <html> tag.', found: c.primary.signals?.lang ? `lang="${c.primary.signals.lang}"` : 'missing', affected: r.failing };
    },
  },
  {
    id: 'o.alt', priority: 'P1', weight: 5,
    title: 'Images have meaningful descriptions (alt text)',
    why: 'Alt text is how search engines, AI assistants and screen readers understand an image. A missing alt, a file name ("IMG_4021.jpg"), or the same phrase on many pictures tells them nothing.',
    target: '≥ 95% of images have a real description: not missing, not a file name, not repeated on 3+ different images',
    evaluate(c) {
      const r = perPage(c, (_, s) => {
        const q = s.altQuality;
        if (!q.total) return null;
        // Missing / file-name / repeated are certain problems. "Empty alt on a big image" is often correct (card thumbnails next to a
        // text link), so it is reported for a human to review but NOT scored.
        const bad = q.missing + q.filename + q.duplicate;
        const rate = clamp(1 - bad / q.total);
        return rate >= 0.95 ? 1 : rate;
      });
      if (r.score === null) return NA('No images found.');
      const pages = contentPages(c);
      const t = pages.reduce((a, p) => ({ total: a.total + p.signals.altQuality.total, missing: a.missing + p.signals.altQuality.missing, filename: a.filename + p.signals.altQuality.filename, empty: a.empty + p.signals.altQuality.suspiciousEmpty, dup: a.dup + p.signals.altQuality.duplicate }), { total: 0, missing: 0, filename: 0, empty: 0, dup: 0 });
      const parts = [
        t.missing && `${t.missing} have no alt`,
        t.filename && `${t.filename} use a file name or generic word as alt`,
        t.dup && `${t.dup} share one description across different pictures`,
        t.empty && `${t.empty} large image(s) with an empty alt need a human look (fine if decorative)`,
      ].filter(Boolean);
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Images have meaningful alt text.' : `Of ${t.total} images, ${parts.join('; ')}.`,
        found: `${t.total} images · ${t.missing} missing · ${t.filename} file-name/generic · ${t.dup} repeated · ${t.empty} empty-on-large (review, not scored)${pages.some((p) => p.signals.altQuality.samples.length) ? ' · e.g. ' + [...new Set(pages.flatMap((p) => p.signals.altQuality.samples))].slice(0, 3).join(' | ') : ''}`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'o.links', priority: 'P1', weight: 5,
    title: 'No broken internal links',
    why: 'Dead links frustrate visitors and leak the trust search engines place in your site.',
    target: '0 internal links returning 404/410/5xx',
    evaluate(c) {
      const l = c.links;
      if (!l.checked) return NA('No internal links were checked.');
      const score = l.broken.length === 0 ? 1 : Math.max(0, 1 - (l.broken.length / l.checked) * 3);
      return {
        score,
        summary: l.broken.length ? `${l.broken.length} broken link(s) found among ${l.checked} checked.` : `All ${l.checked} checked internal links work.`,
        found: l.broken.length ? l.broken.map((b) => `${short(b.url)} → ${b.status || 'unreachable'}`).join(' · ') : `${l.checked} OK`,
        affected: l.broken.map((b) => b.from),
      };
    },
  },
  {
    id: 's.structured', priority: 'P1', weight: 6,
    title: 'Structured data (schema) describes the page',
    why: 'Schema is a machine-readable label — "this is a business / article / product". Search and AI use it to understand and feature you.',
    target: 'At least one valid JSON-LD block per page',
    evaluate(c) {
      const r = perPage(c, (_, s) => {
        const valid = s.jsonld.filter((b) => b.valid).length;
        if (valid) return 1;
        if (s.jsonld.length) return 0.2;
        return s.microdataTypes.length ? 0.6 : 0;
      });
      if (r.score === null) return NA('No pages to inspect.');
      const s = c.primary.signals;
      const pages = contentPages(c);
      const types = uniq(pages.flatMap((p) => p.signals.jsonld.flatMap((b) => b.types)));
      const blocks = pages.reduce((a, p) => a + p.signals.jsonld.length, 0);
      const covered = pages.filter((p) => p.signals.jsonld.some((b) => b.valid)).length;
      const hasEntity = entities(c).some(({ e }) => typesOf(e).some((t) => ORG_RE.test(t)) && e.name);
      let summary: string;
      if (r.score >= 0.99) summary = `Structured data found (${types.slice(0, 4).join(', ')}).`;
      else if (!blocks && pages.some((p) => p.signals.microdataTypes.length)) summary = 'Only older Microdata markup found. Modern JSON-LD is preferred by Google and AI tools.';
      else if (!blocks) summary = 'No structured data found. Search and AI tools have to guess what this page is.';
      else summary = `Only minimal structured data (${types.slice(0, 4).join(', ')}) — on ${covered} of ${pages.length} page${pages.length === 1 ? '' : 's'}${hasEntity ? '' : ', and nothing that says who is behind the site'}.`;
      return {
        score: r.score,
        summary,
        found: `${blocks} JSON-LD block(s) on ${covered}/${pages.length} pages [${types.join(', ') || 'none'}] · Primary: ${s ? `${s.jsonld.length} block(s) [${uniq(s.jsonld.flatMap((b) => b.types)).join(', ') || 'none'}]` : 'n/a'} · Microdata: ${s?.microdataTypes.join(', ') || 'none'}`,
        affected: r.failing,
      };
    },
  },
  {
    id: 's.local', priority: 'P1', weight: 4,
    title: 'Local practice details are declared',
    why: 'When a site names a place and a practitioner, LocalBusiness + Person markup is how Google Maps, local results and AI assistants connect the two.',
    target: 'LocalBusiness / ProfessionalService with address or areaServed, plus a Person for the named practitioner',
    evaluate(c) {
      const li = localIntent(c);
      if (!li.likely) return NA('No local-business signals detected (no place + address / phone / in-person / practitioner name).');
      const ents = entities(c);
      const local = ents.some(({ e }) => typesOf(e).some((t) => LOCAL_TYPE_RE.test(t)));
      const addr = ents.some(({ e }) => e.address || e.areaServed);
      const person = ents.some(({ e }) => typesOf(e).includes('Person'));
      const needsPerson = li.people.length > 0;
      const score = (local ? 0.6 : 0) + (addr ? 0.25 : 0) + (!needsPerson || person ? 0.15 : 0);
      const who = li.people[0] ? ` and a named practitioner (${li.people[0]})` : '';
      return {
        score,
        summary: score >= 0.99 ? 'Local business and practitioner markup is in place.' : `The site names ${li.places[0]}${who}, but no LocalBusiness${needsPerson ? ' / Person' : ''} markup tells search engines and AI that this is a local practice.`,
        found: `Place: ${li.places.join(', ')}${li.people.length ? ` · People: ${li.people.join(', ')}` : ''} · address ${li.address ? '✓' : '✗'} phone ${li.phone ? '✓' : '✗'} in-person ${li.inPerson ? '✓' : '✗'} · LocalBusiness ${local ? '✓' : '✗'} Person ${person ? '✓' : needsPerson ? '✗' : '–'} address/areaServed ${addr ? '✓' : '✗'}`,
        affected: score < 0.99 ? [c.url] : [],
      };
    },
  },
  {
    id: 's.entity', priority: 'P1', weight: 5,
    title: 'Your business / brand is declared as an entity',
    why: 'Organization + WebSite markup is how Google and AI tools learn who you are and connect you to your social profiles.',
    target: 'JSON-LD Organization (or LocalBusiness/Person) with a name + WebSite',
    evaluate(c) {
      const ents = entities(c);
      const org = ents.find(({ e }) => typesOf(e).some((t) => ORG_RE.test(t)) && e.name);
      const site = ents.find(({ e }) => typesOf(e).includes('WebSite'));
      const score = (org ? 0.7 : 0) + (site ? 0.3 : 0);
      return {
        score,
        summary: score >= 0.99 ? 'Organization and WebSite are declared.' : !org ? 'Nothing tells machines who is behind this website (no Organization markup).' : 'Organization is declared, but WebSite markup is missing.',
        found: `Organization: ${org ? '✓' : '✗'} · WebSite: ${site ? '✓' : '✗'}`,
        affected: score < 0.99 ? [c.url] : [],
      };
    },
  },
  {
    id: 's.breadcrumb', priority: 'P2', weight: 3,
    title: 'Breadcrumb trail is marked up',
    why: 'Breadcrumb schema shows your page hierarchy in search results.',
    target: 'BreadcrumbList JSON-LD on inner pages',
    evaluate(c) {
      if (c.isHome) return NA('Not needed on the homepage.');
      const has = (c.primary.signals?.jsonld ?? []).some((b) => b.types.includes('BreadcrumbList'));
      return { score: has ? 1 : 0, summary: has ? 'Breadcrumbs are marked up.' : 'This inner page has no BreadcrumbList markup.', found: has ? 'BreadcrumbList ✓' : 'BreadcrumbList ✗', affected: has ? [] : [c.primary.finalUrl] };
    },
  },
  {
    id: 's.valid', priority: 'P1', weight: 4,
    title: 'Structured data has no errors',
    why: 'Broken schema is ignored by Google and can disqualify you from rich results.',
    target: 'Every JSON-LD block parses and has @context',
    evaluate(c) {
      const blocks = okPages(c).flatMap((p) => p.signals.jsonld.map((b) => ({ b, url: p.finalUrl })));
      if (!blocks.length) return NA('No JSON-LD to validate.');
      const bad = blocks.filter(({ b }) => !b.valid);
      return {
        score: 1 - bad.length / blocks.length,
        summary: bad.length ? `${bad.length} schema block(s) are broken (${bad[0].b.error}).` : 'All schema blocks are valid.',
        found: bad.length ? bad.map(({ b, url }) => `${short(url)}: ${b.error}`).join(' · ') : `${blocks.length} block(s) valid`,
        affected: [...new Set(bad.map((x) => x.url))],
      };
    },
  },

  // ================= GEO / AI CITATION =================
  {
    id: 'g.bots_search', priority: 'P1', weight: 8,
    title: 'AI search assistants are allowed in',
    why: 'ChatGPT search, Perplexity and Claude only cite pages their crawlers can open. Block them and you are invisible in those answers.',
    target: 'OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot: allowed in robots.txt and not blocked by firewall',
    evaluate(c) {
      const retrieval = c.bots.filter((b) => RETRIEVAL_BOTS.includes(b.name));
      const blocked = retrieval.filter((b) => b.verdict !== 'allowed');
      const robots = blocked.filter((b) => b.verdict === 'robots_blocked');
      const waf = blocked.filter((b) => b.verdict === 'waf_blocked');
      // Steeper than linear: each of these bots is a separate door to a different AI product, and losing one is a real loss.
      const score = [1, 0.6, 0.25, 0][Math.min(3, blocked.length)];
      return {
        score,
        blocking: blocked.length >= 3,
        summary: !blocked.length
          ? 'All major AI search assistants can read your site.'
          : `${blocked.map((b) => b.name).join(', ')} ${blocked.length === 1 ? 'is' : 'are'} blocked${waf.length ? ' — ' + (robots.length ? 'by robots.txt and ' : '') + 'by your firewall/CDN' : ' by robots.txt'}.`,
        found: retrieval.map((b) => `${b.name}: ${b.verdict === 'allowed' ? 'allowed' : b.verdict === 'robots_blocked' ? 'robots.txt blocked' : `WAF ${b.probeStatus}`}`).join(' · '),
        affected: blocked.length ? [c.url] : [],
      };
    },
  },
  {
    id: 'g.bots_policy', priority: 'P2', weight: 0.5,
    title: 'You have a clear AI-training policy',
    why: 'Training crawlers (GPTBot, ClaudeBot…) are separate from search ones. Saying explicitly what you allow avoids surprises.',
    target: 'robots.txt explicitly addresses GPTBot / ClaudeBot / Google-Extended / Applebot-Extended',
    evaluate(c) {
      const training = c.bots.filter((b) => b.kind === 'training');
      const explicit = training.filter((b) => b.explicitInRobots);
      const blockedTraining = training.filter((b) => b.verdict === 'robots_blocked').length;
      return {
        score: explicit.length ? 1 : 0.5,
        summary: explicit.length ? `You have explicit rules for ${explicit.map((b) => b.name).join(', ')}.` : 'No stated policy for AI-training crawlers. Everything is allowed by default — fine, but worth making a deliberate choice.',
        found: `${explicit.length}/${training.length} training bots addressed · ${blockedTraining} blocked`,
      };
    },
  },
  {
    id: 'g.llms', priority: 'P2', weight: 1,
    title: 'A useful llms.txt guide for AI is published',
    why: 'llms.txt is an emerging "read me" for AI assistants that points them to your best pages. It only helps if it has a title, a summary and links that work.',
    target: '/llms.txt returns 200 with Markdown: # title, > summary, ## sections with working links, no template text',
    evaluate(c) {
      const l = c.discovery.llms;
      if (l.status !== 200) return { score: 0, summary: 'No llms.txt found. A short file can steer AI assistants to your most important pages.', found: `HTTP ${l.status || 'no response'}` };
      const full = c.discovery.llmsFull.status === 200 ? 'llms-full.txt ✓' : 'llms-full.txt not published (optional)';
      const q = l.quality;
      if (!q) return { score: 0.6, summary: 'llms.txt is published (its content could not be analysed).', found: `${l.size} bytes · ${full}` };
      let score = 0.4 + (q.hasTitle ? 0.15 : 0) + (q.hasSummary ? 0.1 : 0) + (q.links >= 3 ? 0.15 : q.links >= 1 ? 0.08 : 0);
      if (q.checkedLinks) score += 0.2 * (1 - q.brokenLinks.length / q.checkedLinks);
      if (q.boilerplate || q.duplicateShare > 0.3) score -= 0.2;
      score = clamp(score);
      const issues = [
        !q.hasTitle && 'no “# Title” line',
        !q.hasSummary && 'no “> summary” line',
        q.links === 0 && 'no links to your pages',
        q.brokenLinks.length > 0 && `${q.brokenLinks.length} of ${q.checkedLinks} checked links are broken`,
        q.boilerplate && 'template / placeholder text left in',
        q.duplicateShare > 0.3 && `${Math.round(q.duplicateShare * 100)}% repeated lines`,
      ].filter(Boolean);
      return {
        score,
        summary: issues.length ? `llms.txt is published but weak: ${issues.join(', ')}.` : 'llms.txt is published, structured and its links work.',
        found: `${l.size} bytes · title ${q.hasTitle ? '✓' : '✗'} summary ${q.hasSummary ? '✓' : '✗'} · ${q.sections} section(s) · ${q.links} link(s), ${q.checkedLinks} checked, ${q.brokenLinks.length} broken · ${full}${q.brokenLinks.length ? ' · broken: ' + q.brokenLinks.map((b) => `${short(b.url)} → ${b.status || 'err'}`).join(', ') : ''}`,
        affected: q.brokenLinks.map((b) => b.url),
      };
    },
  },
  {
    id: 'g.depth', priority: 'P1', weight: 6,
    title: 'Pages have enough substance to rank and be quoted',
    why: 'Search engines rank pages that cover a topic properly, and AI answers are built from passages. Thin pages (under ~250 words) give both very little to work with.',
    target: '≥ 300 words of main text on each content page; under 250 counts as thin',
    evaluate(c) {
      // Main-content words when we have them (menus and footers excluded), else everything on the page.
      const words = (p: PageSnapshot & { signals: PageSignals }) => p.signals.facts.mainWords || (p.renderedWords ?? p.rawWords);
      const wordsOf = new Map(contentPages(c).map((p) => [p.finalUrl, words(p)]));
      const r = perPage(c, (p) => {
        // A contact or FAQ page is allowed to be short; the audited page itself never is.
        if (!p.isPrimary && SHORT_OK.test(pathOf(p.finalUrl))) return null;
        return clamp((wordsOf.get(p.finalUrl) ?? 0) / 300);
      });
      if (r.score === null) return NA('Page content unavailable.');
      const judged = contentPages(c).filter((p) => p.isPrimary || !SHORT_OK.test(pathOf(p.finalUrl)));
      const thin = judged.filter((p) => (wordsOf.get(p.finalUrl) ?? 0) < 250);
      const avg = Math.round(judged.reduce((a, p) => a + (wordsOf.get(p.finalUrl) ?? 0), 0) / judged.length);
      return {
        score: r.score,
        summary: thin.length === 0 ? `Pages carry real substance (${avg} words on average).` : `${pagesLabel(thin.length, judged.length)} ${thin.length === 1 && judged.length > 1 ? 'is' : 'are'} thin (under 250 words; average ${avg}) — little for search or AI to work with.`,
        found: `${judged.length} page(s) judged · avg ${avg} words · ${thin.length} thin${thin.length ? ' (' + thin.slice(0, 4).map((p) => `${short(p.finalUrl)} ${wordsOf.get(p.finalUrl)}w`).join(', ') + ')' : ''}`,
        affected: thin.map((p) => p.finalUrl),
      };
    },
  },
  {
    id: 'g.answer_first', priority: 'P1', weight: 8,
    title: 'Sections start with a direct answer',
    why: 'AI tools lift the first sentences under a heading. If the point comes late, someone else gets quoted instead of you.',
    target: '≥ 60% of H2/H3 sections open with a concise 12–100 word answer',
    evaluate(c) {
      const r = perPage(c, (_, s) => {
        const a = s.answerFirst;
        if (a.headings < 2) return 0.3;
        return Math.min(1, a.answered / a.headings / 0.6);
      });
      if (r.score === null) return NA('No pages to inspect.');
      const a = c.primary.signals?.answerFirst;
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Sections lead with clear, quotable answers.' : a && a.headings < 2 ? 'The page has too few headed sections for AI to pull answers from.' : 'Many sections do not open with a short, direct answer.',
        found: a ? `${a.answered}/${a.headings} sections answer-first · ${a.questionHeadings} question-style headings (heuristic)` : 'n/a',
        affected: r.failing,
      };
    },
  },
  {
    id: 'g.quotability', priority: 'P2', weight: 4,
    title: 'Claims are specific and checkable',
    why: 'Answer engines prefer passages with concrete, verifiable details — figures, dates, prices, named people and places — and sources they can follow. Vague marketing language is rarely quoted.',
    target: '≈ 1 figure / date / price per 150 words, named entities, and ≥ 1 outbound reference on long pages',
    evaluate(c) {
      const r = perPage(c, (_, s) => {
        const f = s.facts;
        if (f.mainWords < 150) return null;
        const facts = clamp(((f.numbers / f.mainWords) * 100) / 0.6);
        const ents = clamp(f.entities / Math.max(3, f.mainWords / 120));
        const cites = f.mainWords >= 500 || s.isArticleLike ? clamp(s.citations) : null;
        return cites === null ? 0.65 * facts + 0.35 * ents : 0.45 * facts + 0.25 * ents + 0.3 * cites;
      });
      if (r.score === null) return NA('No page has enough text (150+ words) to judge.');
      const pages = contentPages(c).filter((p) => p.signals.facts.mainWords >= 150);
      const words = pages.reduce((a, p) => a + p.signals.facts.mainWords, 0);
      const nums = pages.reduce((a, p) => a + p.signals.facts.numbers, 0);
      const ents = pages.reduce((a, p) => a + p.signals.facts.entities, 0);
      const long = pages.filter((p) => p.signals.facts.mainWords >= 500 || p.signals.isArticleLike);
      const cited = long.filter((p) => p.signals.citations > 0).length;
      const per100 = Math.round((nums / Math.max(1, words)) * 1000) / 10;
      return {
        score: r.score,
        summary: r.score >= 0.99 ? 'Content is specific: it carries figures, named entities and sources.' : `Content is mostly general statements: about ${per100} figure(s)/date(s) per 100 words, ${ents} named entities${long.length ? `, ${cited} of ${long.length} long page(s) cite a source` : ''}. Concrete specifics (prices, durations, years of experience, credentials, studies) are what gets quoted.`,
        found: `${pages.length} page(s) ≥150 words · ${nums} figures/dates · ${ents} named entities · ${per100}/100 words${long.length ? ` · outbound sources on ${cited}/${long.length} long page(s)` : ''}`,
        affected: r.failing,
      };
    },
  },
  {
    id: 'g.structure', priority: 'P2', weight: 3,
    title: 'Lists or tables make facts easy to extract',
    why: 'Bullet lists and tables are the easiest content for AI to quote accurately.',
    target: '≥ 1 list or table in the main content',
    evaluate(c) {
      const r = perPage(c, (_, s) => (s.listsAndTables > 0 ? 1 : 0.4));
      if (r.score === null) return NA('No pages to inspect.');
      return { score: r.score, summary: r.score >= 0.99 ? 'Content includes lists or tables.' : 'No lists or tables found — content is all prose.', found: `${c.primary.signals?.listsAndTables ?? 0} list/table element(s)`, affected: r.failing };
    },
  },
  {
    id: 'g.freshness', priority: 'P2', weight: 5,
    title: 'Articles show when they were published / updated',
    why: 'AI and search prefer up-to-date sources and use dates to decide what to cite.',
    target: 'datePublished / dateModified in schema + visible <time>',
    evaluate(c) {
      const arts = okPages(c).filter((p) => p.signals.isArticleLike);
      if (!arts.length) return NA('No article-style pages found.');
      const scoreOf = (p: PageSnapshot & { signals: PageSignals }) => {
        const s = p.signals;
        const schema = s.datePublished || s.dateModified;
        const visible = s.landmarks.timeTags > 0;
        return (schema ? 0.6 : 0) + (visible ? 0.4 : 0);
      };
      const score = arts.reduce((a, p) => a + scoreOf(p), 0) / arts.length;
      return {
        score,
        summary: score >= 0.99 ? 'Articles carry machine-readable and visible dates.' : 'Articles are missing publish/update dates in schema or visible markup.',
        found: arts.map((p) => `${short(p.finalUrl)}: published=${p.signals.datePublished ? '✓' : '✗'} modified=${p.signals.dateModified ? '✓' : '✗'} <time>=${p.signals.landmarks.timeTags}`).join(' · '),
        affected: arts.filter((p) => scoreOf(p) < 0.99).map((p) => p.finalUrl),
      };
    },
  },
  {
    id: 'g.attribution', priority: 'P1', weight: 7,
    title: 'AI can tell who you are and verify you',
    why: 'Linking your brand to its real social/official profiles (sameAs) is how AI decides you are a trustworthy, real entity.',
    target: 'Organization with @id and ≥ 1 working sameAs profile; linked profiles are live and consistent',
    evaluate(c) {
      const ents = entities(c);
      const org = ents.find(({ e }) => typesOf(e).some((t) => ORG_RE.test(t)));
      const sameAs = org && (Array.isArray(org.e.sameAs) ? org.e.sameAs.length : org.e.sameAs ? 1 : 0);
      const pr = profiles(c);
      const list = pr.usable.map((i) => i.platform).join(', ') || 'none';
      const flags = [pr.dead.length && `${pr.dead.length} dead profile link(s): ${pr.dead.map((d) => d.url.replace(/^https:\/\//, '')).join(', ')}`, pr.conflicts.length && `different handles for the same platform → ${pr.conflicts.join('; ')}`].filter(Boolean);
      const found = `Organization: ${org ? '✓' : '✗'} · sameAs: ${sameAs || 0} · distinct profiles linked on the site: ${pr.items.length} (${list})${flags.length ? ' · ⚠ ' + flags.join(' · ') : ''}${pr.handleNote ? ' · handles differ across platforms: ' + pr.handleNote : ''}`;
      const flagText = flags.length ? ` Also: ${flags.join('; ')}.` : '';
      if (org && sameAs) {
        const bad = pr.dead.length > 0 || pr.conflicts.length > 0;
        return { score: bad ? 0.7 : 1, summary: `Your organization links to ${sameAs} official profile(s).${flagText}`, found, affected: bad ? [c.url] : [] };
      }
      return {
        score: org ? 0.5 : 0.15,
        summary: org
          ? `Your organization is declared but not linked to any official profiles (sameAs).${flagText}`
          : pr.items.length
            ? `You link to ${pr.items.length} distinct social profile(s) (${list}), but nothing in the markup tells AI they are yours.${flagText}`
            : 'No machine-readable link between your brand and any official profile.',
        found,
        affected: [c.url],
      };
    },
  },
  {
    id: 'g.trust', priority: 'P2', weight: 4,
    title: 'Trust and contact details are visible',
    why: 'AI assistants and search quality systems look for proof that a real, reachable business stands behind the site: policies, a way to contact it, a branded email and — in the Netherlands — KvK / BTW details.',
    target: 'Privacy policy, terms, contact route, domain-matched email; KvK/BTW on Dutch sites',
    evaluate(c) {
      const pages = okPages(c);
      if (!pages.length) return NA('No pages to inspect.');
      const any = (k: 'privacy' | 'terms' | 'contact') => pages.some((p) => p.signals.legalLinks[k]);
      const emails = uniq(pages.flatMap((p) => p.signals.emails));
      const host = hostOf(c);
      const branded = emails.filter((e) => !isFreeMail(e) && (e.split('@')[1] === host || host.endsWith('.' + e.split('@')[1]) || e.split('@')[1].endsWith('.' + host)));
      const nl = localIntent(c).nl;
      const hasContact = any('contact') || emails.length > 0 || pages.some((p) => p.signals.localHints.phone);
      const items = [
        { label: 'privacy policy link', w: 3, ok: any('privacy') },
        { label: 'terms / conditions link', w: 2, ok: any('terms') },
        { label: 'contact route (email, phone or contact page)', w: 3, ok: hasContact },
        ...(emails.length ? [{ label: `email on your own domain (found: ${emails.join(', ')})`, w: 2, ok: branded.length > 0 }] : []),
        ...(nl ? [{ label: 'KvK / BTW business details', w: 2, ok: pages.some((p) => p.signals.localHints.legalIds) }] : []),
      ];
      const total = items.reduce((a, i) => a + i.w, 0);
      const score = items.filter((i) => i.ok).reduce((a, i) => a + i.w, 0) / total;
      const missing = items.filter((i) => !i.ok).map((i) => i.label);
      return {
        score,
        summary: missing.length ? `Missing trust signal(s): ${missing.join('; ')}.` : 'Policies, contact route and business details are visible.',
        found: items.map((i) => `${i.ok ? '✓' : '✗'} ${i.label}`).join(' · '),
        affected: missing.length ? [c.primary.finalUrl] : [],
      };
    },
  },
  {
    id: 'g.authority', priority: 'P2', weight: 4,
    title: 'Other sites vouch for you (off-site authority)',
    why: 'AI assistants and Google trust a brand more when independent, reputable sites link to and mention it. Tidy on-page SEO cannot make up for a near-empty backlink profile.',
    target: 'Domain rating ≥ 25–30 with a healthy share of dofollow links from real referring domains',
    evaluate(c) {
      const o = c.offsite;
      if (!o || (o.dr == null && o.referringDomains == null && o.dofollowPct == null)) return NA('Not measured — add Domain Rating / referring domains / dofollow % from Ahrefs, Moz or Semrush to include it.');
      const dr = o.dr == null ? null : clamp(o.dr / 30);
      const dofollow = o.dofollowPct == null ? null : clamp(o.dofollowPct / 50);
      const domains = o.referringDomains == null ? null : clamp(o.referringDomains / 40);
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const others = [dofollow, domains].filter((x): x is number => x !== null);
      // Domain Rating leads (60%); link quality and breadth share the rest. Without DR, average what we have.
      const score = dr !== null ? 0.6 * dr + 0.4 * (others.length ? mean(others) : dr) : mean(others);
      const scraper = o.backlinks != null && o.backlinks >= 100 && (o.dr ?? 100) < 10;
      const bits = [o.dr != null && `DR ${o.dr}`, o.referringDomains != null && `${o.referringDomains} referring domains`, o.backlinks != null && `${o.backlinks} backlinks`, o.dofollowPct != null && `${o.dofollowPct}% dofollow`].filter(Boolean);
      return {
        score,
        summary: score >= 0.99 ? 'Your off-site authority is healthy.' : `${scraper ? 'Lots of backlinks but almost no authority — they are probably scraper / directory links. ' : ''}Off-site authority is low (${bits.join(', ')}); a few real, dofollow links from respected sites matter more than hundreds of automated ones.`,
        found: `${bits.join(' · ')} · manually supplied`,
        affected: score < 0.99 ? [c.origin + '/'] : [],
      };
    },
  },
];

export const RULES: RuleDef[] = RULE_SPECS.map((r) => {
  const cls = RULE_TAXONOMY[r.id];
  if (!cls) throw new Error(`Rule ${r.id} is missing from taxonomy.ts`);
  return { ...r, pillar: cls.pillar, group: cls.group, gate: !!cls.gate };
});

export const RULE_BY_ID = new Map(RULES.map((r) => [r.id, r]));
