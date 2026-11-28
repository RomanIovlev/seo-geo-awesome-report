// Deterministic fix generator: copy-paste code + plain steps for every rule, grounded in collected page facts only.
// Nothing here calls a network or an AI: every draft is built from text and markup that was actually on the site.
import { jsonLdEntities } from './extract';
import { summarizeA11y } from './a11y';
import { BOTS, RETRIEVAL_BOTS } from './bots';
import { entities, localIntent, okPages, ORG_RE, profiles, securityHeaders, type Ctx } from './rules';
import type { CodeFix, PageSignals, PageSnapshot } from './types';

/** Plain-language remedies for the axe-core rules that show up most on real sites. */
const A11Y_HINTS: Record<string, string> = {
  'link-name': 'Give every link visible text or an aria-label — icon-only and image links especially (a social icon needs aria-label="Instagram").',
  'button-name': 'Give every button text or an aria-label (icon-only buttons such as menu, close, play).',
  label: 'Give every form field a visible <label> (or aria-label); placeholders alone are not labels.',
  'color-contrast': 'Raise the contrast between text and background to at least 4.5:1 (3:1 for large text) — light grey on white is the usual culprit.',
  'html-has-lang': 'Set the page language on the <html> element, e.g. <html lang="en">.',
  'frame-title': 'Give every embedded iframe a title attribute that says what it contains.',
  'heading-order': 'Do not skip heading levels (H2 → H4); use H1 → H2 → H3 in order.',
  'page-has-heading-one': 'Add one H1 that names the page.',
  'landmark-one-main': 'Wrap the main content in a single <main> element.',
  region: 'Put page content inside landmarks (<header>, <nav>, <main>, <footer>) so screen-reader users can jump between them.',
  'target-size': 'Make tap targets at least 24×24 CSS px (44×44 is better) or leave space between neighbouring links.',
  list: 'Only use <ul>/<ol> for real lists, and put only <li> directly inside them.',
  listitem: 'Every <li> must sit inside a <ul> or <ol>.',
  'nested-interactive': 'Do not put a link or button inside another link or button.',
  'link-in-text-block': 'Links inside paragraphs must be recognisable without colour alone — underline them.',
  'scrollable-region-focusable': 'Make scrollable areas reachable by keyboard (tabindex="0").',
  'document-title': 'Give every page a <title>.',
  'meta-viewport': 'Do not disable pinch-zoom (remove user-scalable=no / maximum-scale=1).',
  'meta-viewport-large': 'Allow visitors to zoom: avoid a restrictive maximum-scale.',
  'aria-required-children': 'Fix the ARIA structure: this role needs specific child roles.',
  'aria-allowed-role': 'Remove or correct the ARIA role: it is not allowed on this element.',
};

export interface FixBundle {
  steps: string[];
  code: CodeFix[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const typesOf = (e: any): string[] => (Array.isArray(e['@type']) ? e['@type'] : e['@type'] ? [e['@type']] : []);
const noindex = (s: string) => /(^|[\s,])(noindex|none)([\s,]|$)/i.test(s);
const shortPath = (u: string) => {
  try {
    const x = new URL(u);
    return x.pathname === '/' ? '/' : x.pathname.replace(/\/$/, '');
  } catch {
    return u;
  }
};

// ---------- text fitting (never ends in "…") ----------
const TAIL_WORD = /\s+(?:and|or|&|of|the|in|with|for|to|a|an|on|at|by|from|as|but|your|our|that|which)$/i;

/** Trim dangling punctuation and connector words so a cut never ends mid-thought. */
function stripTail(s: string): string {
  let out = s.trim();
  for (let i = 0; i < 6; i++) {
    const next = out.replace(/[\s,;:\-–—&/|]+$/, '').replace(TAIL_WORD, '').trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

/** Fit prose into ≤ max characters on a sentence boundary when possible, then a clause, then a word. Adds no ellipsis. */
export function fitText(text: string, max: number, min = 0): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const sentences = t.match(/[^.!?]+[.!?]+(?=\s|$)/g) ?? [];
  let out = '';
  for (const s of sentences) {
    const next = (out ? out + ' ' : '') + s.trim();
    if (next.length > max) break;
    out = next;
  }
  if (out.length >= min && out) return out;
  const win = t.slice(0, max);
  const clause = Math.max(win.lastIndexOf(', '), win.lastIndexOf('; '), win.lastIndexOf(' – '), win.lastIndexOf(' - '), win.lastIndexOf(': '));
  const cut = clause >= Math.max(min, max * 0.55) ? clause : win.lastIndexOf(' ') > 0 ? win.lastIndexOf(' ') : max;
  return stripTail(win.slice(0, cut)) + '.';
}

/** `Topic | Brand` within `max` characters, preferring whole segments of the original title over a mid-word cut. */
export function fitTitle(topic: string, brand: string, max = 60): string {
  return fitTitleClean(topic, brand, max) ?? fitTitleForced(topic, brand, max);
}

/** Like fitTitle but returns null instead of cutting mid-phrase: only whole text or whole separator-delimited segments. */
export function fitTitleClean(topic: string, brand: string, max = 60): string | null {
  const clean = topic.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const hasBrand = !!brand && clean.toLowerCase().includes(brand.toLowerCase());
  const suffix = hasBrand || !brand ? '' : ` | ${brand}`;
  if (clean.length + suffix.length <= max) return clean + suffix;
  const parts = clean.split(/\s+[-–—|:·•]\s+/).map((p) => p.trim()).filter(Boolean);
  let out = '';
  for (const p of parts) {
    const next = out ? `${out} - ${p}` : p;
    if (next.length + suffix.length > max) break;
    out = next;
  }
  return out ? out + suffix : null;
}

function fitTitleForced(topic: string, brand: string, max: number): string {
  const clean = topic.replace(/\s+/g, ' ').trim();
  const hasBrand = !!brand && clean.toLowerCase().includes(brand.toLowerCase());
  const suffix = hasBrand || !brand ? '' : ` | ${brand}`;
  const room = max - suffix.length;
  const win = clean.slice(0, room);
  const clause = Math.max(win.lastIndexOf(', '), win.lastIndexOf(' & '), win.lastIndexOf(' and '));
  const cut = clause >= room * 0.5 ? clause : win.lastIndexOf(' ') > 0 ? win.lastIndexOf(' ') : room;
  return stripTail(win.slice(0, cut)) + suffix;
}

export function siteName(c: Ctx): string {
  const s = c.primary.signals;
  if (s?.og['og:site_name']) return s.og['og:site_name'];
  for (const { e } of entities(c)) {
    if ((typesOf(e).includes('WebSite') || typesOf(e).some((t) => ORG_RE.test(t))) && typeof e.name === 'string' && e.name) return e.name;
  }
  if (s?.title) {
    const parts = s.title.split(/\s[|–—·-]\s/);
    if (parts.length > 1) return parts[parts.length - 1].trim();
  }
  return new URL(c.url).hostname.replace(/^www\./, '');
}

function humanize(seg: string): string {
  let d = seg;
  try {
    d = decodeURIComponent(seg);
  } catch {
    /* keep raw */
  }
  return d.replace(/[-_]+/g, ' ').replace(/\.\w+$/, '').replace(/\b\w/g, (m) => m.toUpperCase());
}

/** Description draft for one page, in the page's own words: first sentences of its text, 70–155 chars. */
function descriptionFor(p: PageSnapshot & { signals: PageSignals }): string {
  const s = p.signals;
  const title = s.title.trim().toLowerCase();
  const og = s.og['og:description'] || '';
  const text = (og && og.trim().toLowerCase() !== title ? og : s.sections.find((x) => x.words >= 12)?.firstPara || s.textSample).replace(/\s+/g, ' ').trim();
  return fitText(text, 155, 70);
}

/** First sentence-ish chunk from visible text, usable as a grounded description draft. */
function draftDescription(c: Ctx): string {
  const p = okPages(c).find((x) => x.isPrimary);
  return p ? descriptionFor(p) : '';
}

function titleFor(c: Ctx, p: PageSnapshot & { signals: PageSignals }): string {
  const s = p.signals;
  const brand = siteName(c);
  const h1 = s.headings.find((h) => h.level === 1)?.text;
  const fromPath = humanize(shortPath(p.finalUrl).split('/').filter(Boolean).pop() || '');
  // On the homepage the existing <title> is the best topic; elsewhere the H1 is usually more specific than a duplicated title.
  // A title shared with another page is the problem being fixed — never recommend it again, except as the very last option.
  const dup = okPages(c).filter((x) => x.signals.title && x.signals.title.toLowerCase() === s.title.toLowerCase()).length > 1;
  const own = dup && !(p.isPrimary && c.isHome) ? [h1, fromPath, s.title] : p.isPrimary && c.isHome ? [s.title, h1, fromPath] : [h1, s.title, fromPath];
  const order = own;
  // First candidate that fits whole (a sentence-long H1 would otherwise be cut mid-thought); the URL slug is a clean last resort.
  for (const cand of order) {
    const fit = cand ? fitTitleClean(cand, brand, 60) : null;
    if (fit) return fit;
  }
  return fitTitleForced(order.find(Boolean) || brand, brand, 60);
}

function draftTitle(c: Ctx): string {
  const p = okPages(c).find((x) => x.isPrimary);
  return p ? titleFor(c, p) : siteName(c);
}

// ---------- deterministic answer-first drafts ----------
const NAV_HEADINGS = /^(?:home|about|about us|contact|testimonials?|reviews?|gallery|blog|news|faq|menu|login|sign in|pricing|prices|services|shop|store|cart|search|footer|follow us)$/i;
const NOT_NOUNISH = /\b(?:you|your|our|my|we|i|the|a|an|this|that|these|those|how|why|what|when|where|who|is|are|can|do|does|will|new|get|learn|join|book|discover)\b/i;

/** "Somatic coaching" → "What is somatic coaching?" — only for short, plain noun-phrase headings. */
function toQuestion(heading: string): string | null {
  const h = heading.replace(/[:.!]+$/, '').trim();
  if (/\?$/.test(h)) return h;
  if (/^(?:how|why|what|when|where|who|which|can|does|do|is|are|should|will)\b/i.test(h)) return `${h}?`;
  const words = h.split(/\s+/);
  if (words.length > 4 || h.length > 40 || /[\d:;,&]/.test(h) || NAV_HEADINGS.test(h) || NOT_NOUNISH.test(h)) return null;
  const lower = h === h.toUpperCase() ? h.toLowerCase() : h.charAt(0).toLowerCase() + h.slice(1);
  const plural = /[^s]s$/i.test(words[words.length - 1]);
  return `${plural ? 'What are' : 'What is'} ${lower}?`;
}

/** First one or two sentences of a paragraph, 12–55 words — a lead that answers before it elaborates. */
function leadOf(para: string): string | null {
  const sentences = para.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) ?? [];
  let out = '';
  for (const s of sentences) {
    const next = (out ? out + ' ' : '') + s.trim();
    if (next.split(' ').length > 55) break;
    out = next;
  }
  const n = out.split(' ').filter(Boolean).length;
  return n >= 12 ? out : null;
}

interface Draft {
  page: string;
  heading: string;
  question: string | null;
  lead: string;
}

function answerFirstDrafts(c: Ctx, max = 4): Draft[] {
  const out: Draft[] = [];
  const pages = [...okPages(c)].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  for (const p of pages) {
    for (const sec of p.signals.sections) {
      if (out.length >= max) return out;
      if (!sec.firstPara || (sec.words >= 12 && sec.words <= 100)) continue; // already answer-first, or nothing to build on
      const lead = leadOf(sec.firstPara);
      if (lead) out.push({ page: shortPath(p.finalUrl), heading: sec.heading, question: toQuestion(sec.heading), lead });
    }
  }
  return out;
}

/** Q&A pairs the page already contains: question-style heading + the paragraph that follows it. */
function faqPairs(s: PageSignals | null, max = 5): { q: string; a: string }[] {
  if (!s) return [];
  return s.sections
    .filter((x) => (/\?$/.test(x.heading) || /^(?:how|what|why|when|where|who|which|can|does|do|is|are|should|will)\b/i.test(x.heading)) && x.words >= 12 && x.words <= 120)
    .slice(0, max)
    .map((x) => ({ q: /\?$/.test(x.heading) ? x.heading : `${x.heading}?`, a: x.firstPara.replace(/\s+/g, ' ').trim() }));
}

// ---------- JSON-LD ----------
export function buildJsonLd(c: Ctx): object {
  const origin = c.origin;
  const s = c.primary.signals;
  const name = siteName(c);
  const ents = entities(c);
  const hasOrg = ents.some(({ e }) => typesOf(e).some((t) => ORG_RE.test(t)) && e.name);
  const hasPerson = ents.some(({ e }) => typesOf(e).includes('Person'));
  const hasSite = ents.some(({ e }) => typesOf(e).includes('WebSite'));
  const hasCrumbs = (s?.jsonld ?? []).some((b) => b.types.includes('BreadcrumbList'));
  const pageUrl = c.primary.finalUrl;
  const isArticle = !!s?.isArticleLike;
  const image = s?.og['og:image'];
  // Only live, real profile pages — never share buttons, never links that return 404.
  const sameAs = profiles(c).usable.map((p) => p.url).slice(0, 8);
  const li = localIntent(c);
  const person = li.people[0];
  const personName = person?.replace(/^(?:Dr|Prof|Mr|Mrs|Ms|Mx|Drs|Ir)\.?\s+/i, '');
  const honorific = person?.match(/^(Dr|Prof|Mr|Mrs|Ms|Mx|Drs|Ir)\.?/i)?.[1];

  const graph: any[] = [];
  if (!hasOrg) {
    graph.push({
      '@type': li.likely ? ['LocalBusiness', 'ProfessionalService'] : 'Organization',
      '@id': `${origin}/#organization`,
      name,
      url: origin + '/',
      ...(image ? { logo: image, image } : {}),
      ...(sameAs.length ? { sameAs } : {}),
      ...(li.likely ? { address: { '@type': 'PostalAddress', addressLocality: li.places[0] }, areaServed: { '@type': 'City', name: li.places[0] } } : {}),
    });
  }
  if (person && personName && !hasPerson) {
    graph.push({
      '@type': 'Person',
      '@id': `${origin}/#person`,
      name: personName,
      ...(honorific ? { honorificPrefix: honorific.replace(/\.?$/, '.') } : {}),
      url: origin + '/',
      ...(!hasOrg ? { worksFor: { '@id': `${origin}/#organization` } } : {}),
    });
  }
  if (!hasSite) {
    graph.push({
      '@type': 'WebSite',
      '@id': `${origin}/#website`,
      url: origin + '/',
      name,
      ...(s?.lang ? { inLanguage: s.lang } : {}),
      ...(!hasOrg ? { publisher: { '@id': `${origin}/#organization` } } : {}),
    });
  }
  const faq = faqPairs(s);
  const asFaq = faq.length >= 2 && !isArticle;
  const webpage: any = {
    '@type': isArticle ? 'Article' : asFaq ? 'FAQPage' : 'WebPage',
    '@id': `${pageUrl}#${isArticle ? 'article' : 'webpage'}`,
    url: pageUrl,
    ...(isArticle ? { headline: fitText(s?.headings.find((h) => h.level === 1)?.text || s?.title || name, 110) } : { name: s?.title || name }),
    ...(s?.description || s?.og['og:description'] ? { description: s.description || s.og['og:description'] } : {}),
    ...(!hasSite ? { isPartOf: { '@id': `${origin}/#website` } } : {}),
    ...(image ? { image } : {}),
    ...(s?.datePublished ? { datePublished: s.datePublished } : {}),
    ...(s?.dateModified ? { dateModified: s.dateModified } : {}),
    ...(s?.lang ? { inLanguage: s.lang } : {}),
    ...(isArticle && !hasOrg ? { publisher: { '@id': `${origin}/#organization` } } : {}),
    // Only questions that are visibly on the page, with the exact answer text that follows them.
    ...(asFaq ? { mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) } : {}),
  };
  graph.push(webpage);
  if (!c.isHome && !hasCrumbs) {
    const segs = new URL(pageUrl).pathname.split('/').filter(Boolean);
    const items = [{ name: 'Home', url: origin + '/' }];
    let acc = origin;
    segs.forEach((seg, i) => {
      acc += '/' + seg;
      items.push({ name: i === segs.length - 1 && s?.headings[0]?.text ? s.headings.find((h) => h.level === 1)?.text || humanize(seg) : humanize(seg), url: acc + (pageUrl.endsWith('/') && i === segs.length - 1 ? '/' : '') });
    });
    graph.push({
      '@type': 'BreadcrumbList',
      '@id': `${pageUrl}#breadcrumb`,
      itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

// ---------- robots.txt ----------
interface RobotsGroup {
  agents: string[];
  lines: string[];
}

function parseRobots(text: string): { groups: RobotsGroup[]; sitemaps: string[] } {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let cur: RobotsGroup | null = null;
  let lastWasRule = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const k = m[1].toLowerCase();
    const v = m[2].trim();
    if (k === 'sitemap') {
      sitemaps.push(v);
    } else if (k === 'user-agent') {
      // A user-agent line directly after a rule starts a new group; consecutive ones share a group.
      if (!cur || lastWasRule) {
        cur = { agents: [], lines: [] };
        groups.push(cur);
      }
      cur.agents.push(v);
      lastWasRule = false;
    } else if (cur) {
      cur.lines.push(`${k.charAt(0).toUpperCase()}${k.slice(1)}: ${v}`);
      lastWasRule = true;
    }
  }
  return { groups, sitemaps };
}

/**
 * Draft robots.txt that fixes AI-search access WITHOUT discarding the site's own rules:
 * every group for other crawlers (ad bots, crawl-delays, training opt-outs…) is kept verbatim; only blanket
 * "Disallow: /" under `*` and any block on the AI search bots is removed.
 */
export function buildRobots(c: Ctx): string {
  const { groups, sitemaps } = parseRobots(c.discovery.robots.text || '');
  const retrieval = new Set(RETRIEVAL_BOTS.map((b) => b.toLowerCase()));
  const out: string[] = ['# robots.txt — draft generated by SEO·GEO Reporter. Review before publishing.', '# Your existing rules for other crawlers are kept as they were.', ''];
  let removedBlanket = false;
  let hasStar = false;
  const kept: RobotsGroup[] = [];
  for (const g of groups) {
    const agents = g.agents.filter((a) => !retrieval.has(a.toLowerCase()));
    if (!agents.length) continue; // pure AI-search group: re-added below as "allowed"
    let lines = g.lines;
    if (agents.includes('*')) {
      hasStar = true;
      const had = lines.length;
      lines = lines.filter((l) => !/^Disallow:\s*\/\s*$/i.test(l));
      if (lines.length < had) removedBlanket = true;
      if (!lines.some((l) => /^Allow:/i.test(l))) lines = ['Allow: /', ...lines];
    }
    kept.push({ agents, lines });
  }
  if (!hasStar) kept.unshift({ agents: ['*'], lines: ['Allow: /'] });
  for (const g of kept) {
    out.push(...g.agents.map((a) => `User-agent: ${a}`), ...g.lines.slice(0, 20), '');
  }
  if (removedBlanket) out.push('# (Removed a blanket "Disallow: /" under "User-agent: *" that was blocking everything)', '');
  out.push('# AI search & citation crawlers — allowed so you can appear (with links) in AI answers');
  for (const b of BOTS.filter((x) => RETRIEVAL_BOTS.includes(x.name))) out.push(`User-agent: ${b.name}`, 'Allow: /', '');
  const addressed = new Set(kept.flatMap((g) => g.agents.map((a) => a.toLowerCase())));
  const pending = BOTS.filter((b) => b.kind === 'training' && !addressed.has(b.name.toLowerCase()));
  if (pending.length) {
    out.push('# AI training crawlers — your choice. Allowed by default; uncomment to opt out of model training.');
    for (const b of pending) out.push(`# User-agent: ${b.name}`, '# Disallow: /', '');
  }
  const sm = [...new Set([...sitemaps, ...c.discovery.robots.sitemaps])];
  if (!sm.length) sm.push(c.discovery.sitemaps.find((s) => s.valid && !s.parent)?.url || `${c.origin}/sitemap.xml`);
  out.push(...sm.map((u) => `Sitemap: ${u}`));
  return out.join('\n');
}

export function buildLlmsTxt(c: Ctx): string {
  const name = siteName(c);
  const desc = draftDescription(c);
  const pages = okPages(c).filter((p) => !noindex(p.signals.robotsMeta) && !noindex(p.xRobots) && p.signals.title);
  const seen = new Set<string>();
  const rows: string[] = [];
  for (const p of pages) {
    const key = shortPath(p.finalUrl);
    if (seen.has(key)) continue;
    seen.add(key);
    const t = (p.signals.headings.find((h) => h.level === 1)?.text || p.signals.title).replace(/\s+[|–—-]\s+.*$/, '') || humanize(key.split('/').pop() || 'Home');
    const d = p.signals.description && p.signals.description.trim().toLowerCase() !== p.signals.title.trim().toLowerCase() ? fitText(p.signals.description, 120) : descriptionFor(p) ? fitText(descriptionFor(p), 120) : '';
    rows.push(`- [${t}](${p.finalUrl})${d ? ': ' + d : ''}`);
    if (rows.length >= 12) break;
  }
  const lines = [`# ${name}`, ''];
  if (desc) lines.push(`> ${desc}`, '');
  const half = Math.ceil(rows.length / 2);
  if (rows.length) lines.push('## Key pages', '', ...rows.slice(0, half), '');
  if (rows.length > half) lines.push('## More', '', ...rows.slice(half), '');
  return lines.join('\n').trimEnd();
}

export function buildSitemap(c: Ctx): string {
  const urls = [...new Set(okPages(c).filter((p) => !noindex(p.signals.robotsMeta) && !noindex(p.xRobots)).map((p) => p.finalUrl))];
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`), '</urlset>'].join('\n');
}

const jsonLdScript = (obj: object) => `<script type="application/ld+json">\n${JSON.stringify(obj, null, 2)}\n</script>`;

/** Which CMS a sitemap URL list looks like — so remediation names the right settings screen. */
function cmsFromSitemaps(c: Ctx): 'wix' | 'wordpress' | 'shopify' | null {
  const urls = c.discovery.sitemaps.map((s) => s.url).join(' ');
  if (/member-profiles|store-products-sitemap|blog-(?:posts|categories)-sitemap|pages-sitemap\.xml.*wix|dynamic-/i.test(urls) || /wix/i.test(c.primary.headers.server || '') || /wix\.com|wixsite/i.test(c.primary.headers['x-wix-request-id'] || '')) return 'wix';
  if (/wp-sitemap|wp-content|\/sitemap_index\.xml/i.test(urls)) return 'wordpress';
  if (/sitemap_products_\d|sitemap_pages_\d/i.test(urls)) return 'shopify';
  return null;
}

export function buildFix(id: string, c: Ctx, affected: string[] = []): FixBundle {
  const s = c.primary.signals;
  const pageUrl = c.primary.finalUrl;
  const none: FixBundle = { steps: [], code: [] };
  const byUrl = (u: string) => okPages(c).find((p) => p.finalUrl === u || p.url === u);
  const affectedPages = affected.map(byUrl).filter((p): p is PageSnapshot & { signals: PageSignals } => !!p).slice(0, 4);

  switch (id) {
    case 'c.status':
      return {
        steps: ['Open the URL in a private browser window and confirm what error you get.', 'Check your hosting / CMS for the page being unpublished, moved or deleted.', 'If it is a firewall or CDN rule, allow normal browsers and search crawlers through.', 'When the page returns 200 OK, re-audit.'],
        code: [],
      };
    case 'c.redirects': {
      const chain = c.primary.hops.map((h) => `${h.status}  ${h.url}`).join('\n  → ');
      return {
        steps: ['Link directly to the final URL everywhere (menus, sitemap, ads, social profiles).', 'Make http→https and non-www→www (or reverse) a single 301 hop.', 'Remove any redirect loops.'],
        code: [{ label: 'Redirect chain found on your main URL', lang: 'text', code: chain }],
      };
    }
    case 'c.https':
      return {
        steps: ['Install a TLS certificate (free via Let’s Encrypt / your host).', 'Force one 301 redirect from http:// to https://.', 'Change every hard-coded http:// image, script or stylesheet URL to https://.'],
        code: [
          { label: 'nginx', lang: 'text', where: 'server block for port 80', code: 'server {\n  listen 80;\n  server_name ' + new URL(c.url).hostname + ';\n  return 301 https://$host$request_uri;\n}' },
          { label: 'Apache (.htaccess)', lang: 'text', code: 'RewriteEngine On\nRewriteCond %{HTTPS} off\nRewriteRule ^(.*)$ https://%{HTTP_HOST}/$1 [R=301,L]' },
        ],
      };
    case 'c.robots':
    case 'g.bots_search':
    case 'g.bots_policy': {
      const waf = c.bots.some((b) => b.verdict === 'waf_blocked');
      return {
        steps: [
          ...(c.bots.some((b) => b.verdict === 'robots_blocked') ? ['Remove the Disallow rules that match the blocked AI search bots (see the draft).'] : []),
          ...(waf ? ['Your CDN/firewall is returning 403/429 to AI crawlers. In Cloudflare: Security → Bots → AI Crawl Control, set OAI-SearchBot, ChatGPT-User, PerplexityBot and Claude-SearchBot to Allow. On other WAFs, allow these user-agents.'] : []),
          'Upload the file to the root of your domain so it is reachable at /robots.txt (on a site builder, paste it into its robots.txt editor).',
          'Decide deliberately about training bots (GPTBot, ClaudeBot…): they are separate from search bots, so you can opt out of training and still be cited.',
        ],
        code: [{ label: 'Draft robots.txt (your existing rules are kept)', lang: 'text', where: `Upload to ${c.origin}/robots.txt`, code: buildRobots(c) }],
      };
    }
    case 'c.noindex': {
      const bad = okPages(c).filter((p) => noindex(p.signals.robotsMeta) || noindex(p.xRobots));
      const primaryBad = bad.some((p) => p.isPrimary);
      const memberLike = bad.some((p) => /\/(?:profile|members?|users?|author)\//i.test(p.finalUrl));
      // Show each affected page's OWN directives, not the homepage's.
      const found: CodeFix[] = bad.slice(0, 4).map((p) => ({ label: `What was found on ${shortPath(p.finalUrl)}`, lang: 'text', code: `meta robots: ${p.signals.robotsMeta || '(none)'}\nX-Robots-Tag: ${p.xRobots || '(none)'}` }));
      return {
        steps: primaryBad
          ? ['Remove <meta name="robots" content="noindex"> from the page template (often a CMS "Discourage search engines" switch or a staging setting left on).', 'Check the X-Robots-Tag HTTP header in your server / CDN config.', 'Ask Google to re-crawl with the URL Inspection tool in Search Console.']
          : [
              memberLike ? 'These look like member / profile pages created by your CMS. Keeping them noindex is right — the fix is to stop listing them in the sitemap (see “Sitemap and real pages agree”) or to switch the public profiles off in your site’s members settings.' : 'Decide for each page: if it should rank, remove its noindex; if it should stay hidden, keep noindex and remove it from the sitemap and from internal links.',
              'After the change, ask Google to re-crawl with the URL Inspection tool in Search Console.',
            ],
        code: [...found, ...(primaryBad ? [{ label: 'Replace with (or delete the tag entirely)', lang: 'html' as const, where: 'inside <head>', code: '<meta name="robots" content="index, follow">' }] : [])],
      };
    }
    case 'c.canonical':
      return {
        steps: ['Add one self-referencing canonical tag to every page, using the full absolute URL.', 'Never point a canonical to a redirecting or 404 URL.'],
        code: [{ label: 'Canonical tag for the audited page', lang: 'html', where: 'inside <head>', code: `<link rel="canonical" href="${esc(pageUrl)}">` }],
      };
    case 'c.sitemap':
      return {
        steps: ['Generate the sitemap automatically (CMS plugin, framework integration, or build step) instead of editing by hand.', 'Reference it in robots.txt with a Sitemap: line.', 'Submit it in Google Search Console and Bing Webmaster Tools.'],
        code: [{ label: 'Minimal sitemap.xml built from the pages we found', lang: 'xml', where: `${c.origin}/sitemap.xml — your generator should include every indexable page`, code: buildSitemap(c) }],
      };
    case 'c.sitemap_parity': {
      const cms = cmsFromSitemaps(c);
      const members = affected.some((u) => /\/(?:profile|members?|users?)\//i.test(u));
      return {
        steps: [
          'Remove URLs from the sitemap that return errors or are set to noindex — or fix those pages.',
          ...(members ? ['The conflicting URLs are member / profile pages. They are generated by a members area: switch public member profiles off in that app’s settings (or uninstall it if you do not use sign-ups) and they leave the sitemap automatically.'] : []),
          ...(cms === 'wix' ? ['Wix: the sitemap is automatic — you control it by removing or hiding the pages/apps that create the URLs (Members Area, store, blog), not by editing the file.'] : []),
          'Make sure the page you want ranked is listed, then resubmit the sitemap in Search Console.',
        ],
        code: [],
      };
    }
    case 'c.sitemap_errors': {
      const cms = cmsFromSitemaps(c);
      const failed = c.discovery.sitemaps.filter((x) => !x.valid);
      return {
        steps: [
          'Open each failing sitemap URL in a browser and check what it returns — it must be XML starting with <urlset> or <sitemapindex>.',
          ...(cms === 'wix' ? ['Wix generates these files itself. A failing file usually belongs to an app (Members Area, Stores, Blog) — turn the app’s public pages off or remove the app, then check again.'] : []),
          ...(cms === 'wordpress' ? ['WordPress: re-save Settings → Permalinks, then clear caching / SEO-plugin sitemap caches.'] : []),
          'If a file is meant to be empty, remove it from the index so crawlers do not waste a request on it.',
        ],
        code: failed.length ? [{ label: 'What each failing sitemap returned', lang: 'text', code: failed.map((x) => `${x.url}\n  status: ${x.status}  type: ${x.contentType || '(none)'}\n  error: ${x.error || '-'}\n  body starts: ${x.snippet || '(empty)'}`).join('\n\n') }] : [],
      };
    }
    case 'c.security_headers': {
      const { checks } = securityHeaders(c.primary.headers);
      const miss = (k: string) => checks.find((x) => x.key.startsWith(k) && !x.ok);
      const nginx = [
        miss('Strict') && 'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;',
        miss('X-Frame') && 'add_header X-Frame-Options "SAMEORIGIN" always;',
        miss('X-Content') && 'add_header X-Content-Type-Options "nosniff" always;',
        miss('Referrer') && 'add_header Referrer-Policy "strict-origin-when-cross-origin" always;',
        miss('Content-Security') && 'add_header Content-Security-Policy "frame-ancestors \'self\'" always;',
      ].filter(Boolean) as string[];
      return {
        steps: [
          'Add the missing headers at your web server or CDN (Cloudflare: Rules → Transform Rules → Modify Response Header).',
          'Start Content-Security-Policy with only frame-ancestors (below) — a full script policy has to be tailored to your site and tested in report-only mode first.',
          'On hosted builders (Wix, Squarespace, Shopify) headers are fixed by the platform. Put Cloudflare in front, or accept the grade and spend the effort elsewhere.',
        ],
        code: nginx.length ? [{ label: 'nginx — only the headers you are missing', lang: 'text', where: 'server { … } block', code: nginx.join('\n') }] : [],
      };
    }
    case 'c.bing_ready': {
      const b = c.discovery.bing;
      return {
        steps: [
          ...(b?.robots === 'blocked' ? ['Remove the robots.txt rule that blocks Bingbot (see the snippet).'] : []),
          ...(b?.probeBlocked ? ['Your firewall / CDN rejects Bingbot. Allow verified Bingbot traffic (Cloudflare: Security → Bots → allow “Verified bots”).'] : []),
          ...(!c.discovery.sitemaps.some((s) => s.lastmod) ? ['Make your sitemap generator output a <lastmod> date per URL, updated only when the page really changes.'] : []),
          'Add your site to Bing Webmaster Tools (you can import it from Search Console).',
          'Turn on IndexNow so Bing and other engines hear about new and changed pages immediately: generate a key, host it as https://your-site/<key>.txt, and ping https://api.indexnow.org/indexnow on publish. Many CMS plugins and Cloudflare “Crawler Hints” do this for you. We cannot check the key file from outside because its file name is the key.',
        ],
        code: b?.robots === 'blocked' ? [{ label: 'Allow Bingbot', lang: 'text', where: 'robots.txt', code: 'User-agent: bingbot\nAllow: /' }] : [],
      };
    }
    case 'o.topical': {
      const g = c.graph;
      return {
        steps: [
          'Give each core service or topic its own page of 300+ words — a clear H1, a direct answer first, then details, prices and a booking link — instead of stacking everything on the homepage.',
          'Link those pages from the main menu and from related pages, so every important page is reachable in 1–2 clicks.',
          ...(g?.orphans.length ? ['Link each orphaned page from a relevant page, or remove it from the sitemap if it should not exist.'] : []),
          'Expand or merge thin pages: a page that cannot answer a question on its own is rarely quoted or ranked.',
        ],
        code: g?.orphans.length ? [{ label: 'Sitemap URLs that no page links to', lang: 'text', code: g.orphans.join('\n') }] : [],
      };
    }
    case 'g.quotability':
      return {
        steps: [
          'Replace general claims with specifics a reader could check: prices, durations, group sizes, years of experience, credentials, dates of events.',
          'Name the people, places, institutions or methods you refer to, and link to the original source or study when you cite one.',
          'Write each section so it still makes sense if only that passage is quoted: say who or what it is about instead of “this” or “it”.',
        ],
        code: [],
      };
    case 'c.pages_ok':
      return { steps: ['Open each affected URL and fix or redirect it (301) to the closest working page.', 'Remove links to it from menus and the sitemap.'], code: [] };
    case 'c.hreflang': {
      const alts = s?.hreflang ?? [];
      const lines = alts.map((h) => `<link rel="alternate" hreflang="${esc(h.lang)}" href="${esc(h.href)}">`);
      if (!alts.length) {
        // No hreflang yet: build the set from the language links the site already has.
        const self = (s?.lang || 'en').split('-')[0];
        lines.push(`<link rel="alternate" hreflang="${esc(self)}" href="${esc(pageUrl)}">`);
        for (const l of s?.langLinks ?? []) {
          const m = l.match(/^\/([a-z]{2})(?:-[a-z]{2})?(?:\/|$)/i) || l.match(/^hreflang:([a-z]{2})$/);
          if (m && m[1].toLowerCase() !== self) lines.push(`<link rel="alternate" hreflang="${esc(m[1].toLowerCase())}" href="${esc(new URL(l.startsWith('hreflang:') ? '/' : l, c.origin).toString())}">`);
        }
      }
      if (!alts.some((h) => h.lang === 'x-default')) lines.push(`<link rel="alternate" hreflang="x-default" href="${esc(alts[0]?.href || pageUrl)}">`);
      return { steps: ['Every language version must list itself and all others (reciprocal).', 'Add one x-default fallback.', 'Check each URL points at the real translated page, not the same page.'], code: [{ label: 'hreflang set (complete the list on every version)', lang: 'html', where: 'inside <head>', code: lines.join('\n') }] };
    }

    case 'p.parity':
      return {
        steps: ['Server-render (SSR) or pre-render (SSG) the main content so it is in the first HTML response.', 'Frameworks: Next.js / Nuxt / SvelteKit / Astro can all do this; for a plain SPA add a prerender step.', 'Check with “View Source” — your headings and paragraphs should be visible there, not only in DevTools Elements.'],
        code: [],
      };
    case 'p.lcp':
      return { steps: ['Compress and resize the hero image; serve WebP/AVIF; set fetchpriority="high" on it.', 'Inline critical CSS and defer non-critical JavaScript.', 'Use a CDN and enable caching.'], code: [{ label: 'Prioritise the hero image', lang: 'html', code: '<img src="hero.webp" width="1200" height="630" alt="Describe the image" fetchpriority="high" loading="eager">' }] };
    case 'p.cls':
      return { steps: ['Give images, embeds and ads fixed width/height or an aspect-ratio.', 'Do not inject banners above existing content after load.', 'Preload web fonts and use font-display: swap.'], code: [{ label: 'Reserve space with CSS', lang: 'html', code: '<style>\n  img, video, iframe { max-width: 100%; height: auto; }\n  .hero { aspect-ratio: 16 / 9; }\n</style>' }] };
    case 'p.tbt':
      return { steps: ['Remove or defer third-party scripts (chat widgets, trackers, heatmaps).', 'Split large JavaScript bundles and load code only when needed.'], code: [{ label: 'Defer non-critical scripts', lang: 'html', code: '<script src="/analytics.js" defer></script>' }] };
    case 'p.ttfb':
      return { steps: ['Enable page caching or static generation.', 'Put the site behind a CDN.', 'Check slow database queries / cold-start hosting.'], code: [] };
    case 'p.viewport':
      return { steps: ['Add the viewport tag to your shared layout/template.'], code: [{ label: 'Viewport tag', lang: 'html', where: 'inside <head>', code: '<meta name="viewport" content="width=device-width, initial-scale=1">' }] };
    case 'p.img_dims':
      return { steps: ['Add the real pixel width and height to each <img> (CSS can still scale it).', 'On a site builder, re-insert images through its image component or enable its “set image dimensions” option.'], code: [{ label: 'Example', lang: 'html', code: '<img src="photo.jpg" width="800" height="600" alt="…">' }] };
    case 'p.img_lcp':
      return { steps: ['Remove loading="lazy" from the first image on the page.'], code: [{ label: 'Top image', lang: 'html', code: '<img src="hero.jpg" width="1200" height="630" alt="…" loading="eager" fetchpriority="high">' }] };
    case 'p.img_format':
      return { steps: ['Export images as WebP or AVIF, ideally under 200 KB each (most CMS / image CDNs can convert automatically).'], code: [{ label: 'Modern format with fallback', lang: 'html', code: '<picture>\n  <source srcset="photo.avif" type="image/avif">\n  <source srcset="photo.webp" type="image/webp">\n  <img src="photo.jpg" width="800" height="600" alt="…">\n</picture>' }] };
    case 'p.embeds': {
      const src = okPages(c).flatMap((p) => p.signals.videoEmbeds.srcs).find(Boolean);
      return {
        steps: ['Add loading="lazy" to every video iframe that is below the first screen.', 'Better: show a cover image (a custom thumbnail) and only load the player when the visitor presses play.'],
        code: [
          { label: 'Lazy-loaded embed', lang: 'html', code: `<iframe src="${esc(src || 'https://www.youtube.com/embed/VIDEO_ID')}" title="Describe the video" width="560" height="315" loading="lazy" allowfullscreen></iframe>` },
          { label: 'Click-to-play cover (no player until pressed)', lang: 'html', code: '<button class="video-cover" data-src="' + esc(src || 'https://www.youtube.com/embed/VIDEO_ID') + '?autoplay=1" aria-label="Play video">\n  <img src="cover.webp" width="560" height="315" alt="Video cover: describe the video" loading="lazy">\n</button>\n<script>\n  document.querySelectorAll(".video-cover").forEach((b) => b.addEventListener("click", () => {\n    const f = document.createElement("iframe");\n    f.src = b.dataset.src; f.width = 560; f.height = 315; f.allow = "autoplay; fullscreen"; f.title = "Video";\n    b.replaceWith(f);\n  }, { once: true }));\n</script>' },
        ],
      };
    }
    case 'p.a11y': {
      const sum = summarizeA11y(c.pages);
      const hints = (sum?.topViolations ?? []).map((v) => A11Y_HINTS[v.id] ?? `${v.help} (see the axe-core link below).`);
      const media = sum?.mediaAlternatives;
      return {
        steps: [
          ...(sum ? [...new Set(hints)].slice(0, 4) : ['Give every icon-only link or button an aria-label; give every form field a visible label.', 'Run Lighthouse → Accessibility in Chrome DevTools to see colour-contrast problems this check cannot measure.']),
          ...(media && media.embeds > media.withTranscriptOrTrack ? ['Add captions (native video: a <track kind="captions"> file) or a short transcript / summary next to each embedded video — it helps deaf and hard-of-hearing visitors, and gives search and AI text to read.'] : []),
          'Re-test with the free axe DevTools browser extension; automated tools find roughly a third of accessibility problems, so also try the page with only the keyboard.',
        ],
        code: sum?.topViolations.length
          ? [{ label: 'What axe-core found (worst first) — rule, how many elements, where, and the fix guide', lang: 'text', code: sum.topViolations.map((v) => `${v.impact.toUpperCase()}  ${v.id}  ·  ${v.nodeCount} element(s) on ${v.pages} page(s)\n  ${v.help}\n  e.g. ${v.selectors.join('  |  ') || '—'}\n  ${v.helpUrl}`).join('\n\n') }]
          : [],
      };
    }

    case 'o.title':
    case 'o.title_unique': {
      const targets = affectedPages.length ? affectedPages : okPages(c).filter((p) => p.isPrimary);
      return {
        steps: ['Aim for 30–60 characters: the main topic first, brand last.', 'Make every page title different — name what is specific to that page.'],
        code: targets.map((p) => ({ label: `Draft title for ${shortPath(p.finalUrl)} (from its heading + brand — edit it!)`, lang: 'html' as const, where: 'inside <head> of that page', code: `<title>${esc(titleFor(c, p))}</title>` })),
      };
    }
    case 'o.description':
    case 'o.desc_unique': {
      const targets = affectedPages.length ? affectedPages : okPages(c).filter((p) => p.isPrimary);
      return {
        steps: ['Write 70–155 characters that sell the click: what the page offers and why it matters.', 'Use the real words your customers search for, and never reuse the title as the description.'],
        code: targets.map((p) => ({ label: `Draft description for ${shortPath(p.finalUrl)} (from its own text — rewrite in your voice)`, lang: 'html' as const, where: 'inside <head> of that page', code: `<meta name="description" content="${esc(descriptionFor(p))}">` })),
      };
    }
    case 'o.og': {
      const name = siteName(c);
      return {
        steps: ['Add these tags to the shared layout; fill the image with a 1200×630 picture.'],
        code: [{
          label: 'Open Graph + Twitter card',
          lang: 'html',
          where: 'inside <head>',
          code: [
            `<meta property="og:type" content="${s?.isArticleLike ? 'article' : 'website'}">`,
            `<meta property="og:site_name" content="${esc(name)}">`,
            `<meta property="og:title" content="${esc(s?.og['og:title'] || draftTitle(c))}">`,
            `<meta property="og:description" content="${esc(s?.og['og:description'] || draftDescription(c))}">`,
            `<meta property="og:url" content="${esc(pageUrl)}">`,
            `<meta property="og:image" content="${esc(s?.og['og:image'] || c.origin + '/og-image.jpg')}">`,
            '<meta name="twitter:card" content="summary_large_image">',
          ].join('\n'),
        }],
      };
    }
    case 'o.favicon':
      return {
        steps: ['Create a square logo mark, at least 512×512 px, and upload it as the site icon (most site builders have a “Favicon” field in their site / branding settings).', 'If you manage the HTML yourself, declare it explicitly as below.'],
        code: [{ label: 'Favicon declarations', lang: 'html', where: 'inside <head>', code: '<link rel="icon" href="/favicon.ico" sizes="48x48">\n<link rel="icon" href="/icon.svg" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">' }],
      };
    case 'o.h1': {
      const heading = s?.headings.find((h) => h.level === 1)?.text;
      const targets = affectedPages.filter((p) => p.signals.h1Count !== 1).slice(0, 3);
      const draftFor = (p: PageSnapshot & { signals: PageSignals }) => p.signals.headings.find((h) => h.level === 2)?.text || p.signals.title.replace(/\s+[|–—-]\s+.*$/, '') || humanize(shortPath(p.finalUrl).split('/').pop() || '');
      return {
        steps: ['Use exactly one <h1> describing the page topic; use <h2>/<h3> for sections.', 'If a logo or banner is an <h1>, change it to a <div>/<p>.', 'On a site builder, set the page’s main title text to “Heading 1” in the text editor (and make the rest H2/H3).'],
        code: targets.length
          ? targets.map((p) => ({ label: `Suggested H1 for ${shortPath(p.finalUrl)} (from its own title / first heading)`, lang: 'html' as const, code: `<h1>${esc(draftFor(p))}</h1>` }))
          : [{ label: 'Example', lang: 'html', code: `<h1>${esc(heading || s?.title || 'Page topic in plain words')}</h1>` }],
      };
    }
    case 'o.headings':
      return { steps: ['Do not skip levels (H1 → H2 → H3).', 'Break long pages into sections with descriptive H2s — ideally phrased as the question a visitor would ask.'], code: [] };
    case 'o.landmarks':
      return { steps: ['Wrap the page-specific content in <main> (only one per page).', 'Use <header>, <nav> and <footer> for the repeated parts.'], code: [{ label: 'Skeleton', lang: 'html', code: '<body>\n  <header>…</header>\n  <nav>…</nav>\n  <main>\n    <h1>…</h1>\n    …\n  </main>\n  <footer>…</footer>\n</body>' }] };
    case 'o.lang':
      return { steps: ['Set the language on the root element.'], code: [{ label: 'Root element', lang: 'html', code: '<html lang="en">' }] };
    case 'o.alt': {
      const samples = [...new Set(okPages(c).flatMap((p) => p.signals.altQuality.samples))].slice(0, 8);
      return {
        steps: [
          'Describe what the picture shows and why it is there, in a short phrase: “Dr Jane Doe leading a breathing workshop”, not “IMG_4021.jpg” or “image”.',
          'Phone and messenger uploads (“WhatsApp Image 2026-…”) get their file name as alt text on many site builders — rename or retype them.',
          'Use a different description for each picture; repeating one keyword phrase on many images looks like spam to search engines.',
          'Purely decorative images (backgrounds, dividers) should have an empty alt (alt="") so screen readers skip them.',
        ],
        code: samples.length ? [{ label: 'Images that need a better description (first few)', lang: 'text', code: samples.join('\n') }] : [],
      };
    }
    case 'o.links':
      return { steps: ['Fix each broken link or redirect (301) the old URL to the right page.'], code: c.links.broken.length ? [{ label: 'Broken links and the page they appear on', lang: 'text', code: c.links.broken.map((b) => `${b.status || 'ERR'}  ${b.url}\n     found on ${b.from}`).join('\n') }] : [] };
    case 's.structured':
    case 's.entity':
    case 's.breadcrumb':
    case 's.local':
    case 'g.attribution': {
      const li = localIntent(c);
      const pr = profiles(c);
      return {
        steps: [
          'Paste the block into the <head> of the page (the Organization / WebSite parts belong on every page or at least the homepage).',
          ...(id === 'g.attribution' && (pr.dead.length || pr.conflicts.length) ? [`Fix the profile links first: ${[...pr.dead.map((d) => `${d.url.replace(/^https:\/\//, '')} returns an error`), ...pr.conflicts].join('; ')}. Only live profiles are included in sameAs below.`] : []),
          ...(id === 'g.attribution' && pr.items.some((i) => i.verdict === 'unverified') ? [`We could not verify ${pr.items.filter((i) => i.verdict === 'unverified').map((i) => i.url.replace(/^https:\/\//, '')).join(', ')} (some platforms block automated checks). Open each one yourself and confirm it loads and shows the same handle as the link on your site — a mistyped handle silently breaks the sameAs link.`] : []),
          ...(li.likely ? [`Add your street address, postcode and phone to the block if customers visit you — or keep the service-area version below if you do not publish an address. Claim the same details in Google Business Profile.`] : []),
          ...(li.nl && li.likely ? ['Serving Dutch speakers too? A Dutch version of the key pages with hreflang is the next step for local search in the Netherlands.'] : []),
          'Check it in the Rich Results Test (link in Next steps) before publishing.',
          ...(c.primary.signals?.jsonld.length ? ['This only includes what is missing — keep your existing valid JSON-LD blocks.'] : []),
        ],
        code: [{ label: 'JSON-LD @graph (built from facts on your page — no invented data)', lang: 'html', where: 'inside <head>', code: jsonLdScript(buildJsonLd(c)) }],
      };
    }
    case 's.valid':
      return { steps: ['Open the broken block in a JSON validator, fix commas/quotes, and make sure it starts with "@context": "https://schema.org".'], code: [] };

    case 'g.llms': {
      const q = c.discovery.llms.quality;
      return {
        steps: [
          c.discovery.llms.status === 200 ? 'Replace the file with the draft below, or fix the issues listed in “What we found”.' : 'Save this as llms.txt in your site root.',
          'Keep it to the 5–15 pages you most want AI assistants to know about, each with a one-line description.',
          ...(q?.brokenLinks.length ? [`Remove or fix the broken links: ${q.brokenLinks.map((b) => b.url).join(', ')}.`] : []),
          'llms-full.txt (the whole site as one Markdown file) is optional — add it only if you can generate it automatically.',
        ],
        code: [{ label: 'Draft llms.txt', lang: 'text', where: `Upload to ${c.origin}/llms.txt`, code: buildLlmsTxt(c) }],
      };
    }
    case 'g.depth':
      return { steps: ['Expand the page with the questions customers actually ask: what, how much, how long, who for, how to start.', 'Aim for at least 300 useful words — quality over padding.'], code: [] };
    case 'g.answer_first': {
      const drafts = answerFirstDrafts(c);
      const faq = faqPairs(c.primary.signals);
      return {
        steps: [
          'Turn H2s into the question a visitor would type, e.g. “How much does X cost?”.',
          'Put the direct answer in the first 1–2 sentences under the heading (30–60 words), then add detail.',
          'Give each service / offer its own H2 section so AI has a clean passage to quote for each.',
          drafts.length ? 'Drafts below reuse your own sentences — edit them before publishing.' : 'See “Suggested wording” for drafts based on your own text.',
        ],
        code: [
          ...(drafts.length
            ? [{ label: 'Answer-first drafts from your own text', lang: 'html' as const, where: 'replace the heading and the first paragraph of each section', code: drafts.map((d) => `<!-- ${d.page}: was “${d.heading}” -->\n<h2>${esc(d.question || d.heading)}</h2>\n<p>${esc(d.lead)}</p>`).join('\n\n') }]
            : []),
          ...(faq.length >= 2 ? [{ label: 'Questions your page already answers (also added to the JSON-LD as FAQPage)', lang: 'text' as const, code: faq.map((f) => `Q: ${f.q}\nA: ${f.a}`).join('\n\n') }] : []),
        ],
      };
    }
    case 'g.structure':
      return { steps: ['Present steps, features, prices or comparisons as a list or table instead of one long paragraph.'], code: [{ label: 'Example', lang: 'html', code: '<h2>What is included?</h2>\n<p>One-sentence direct answer.</p>\n<ul>\n  <li>Item one</li>\n  <li>Item two</li>\n</ul>' }] };
    case 'g.freshness':
      return {
        steps: ['Show a visible “Published / Updated” date and mirror it in schema.', 'Keep dateModified honest — update it when content really changes.', 'Only editorial pages (guides, articles, news) need this — product and service pages do not.'],
        code: [{ label: 'Visible date', lang: 'html', code: '<p>Updated <time datetime="2026-01-15">15 January 2026</time></p>' }, { label: 'Schema properties (inside your Article node)', lang: 'json', code: '"datePublished": "2026-01-15",\n"dateModified": "2026-01-15"' }],
      };
    case 'g.trust': {
      const emails = [...new Set(okPages(c).flatMap((p) => p.signals.emails))];
      const host = new URL(c.url).hostname.replace(/^www\./, '');
      return {
        steps: [
          'Link a privacy policy and your terms / conditions from the footer of every page.',
          'Show at least one way to reach you that is not a form: a domain email, a phone number or a contact page.',
          ...(emails.length && emails.every((e) => !e.endsWith('@' + host)) ? [`Replace ${emails.join(', ')} with an address on your own domain (e.g. name@${host}) — Google Workspace or Zoho give you one for a few euros a month — and update it everywhere it appears.`] : []),
          ...(localIntent(c).nl ? ['Dutch businesses must show their KvK number, legal name, address and BTW number on the site (Handelsregisterwet) — the footer is the usual place.'] : []),
        ],
        code: [],
      };
    }
    case 'g.authority':
      return {
        steps: [
          'Aim for 15–30 real, dofollow links from respected, relevant sites rather than hundreds of automated ones.',
          'Good sources: professional directories and associations in your field, podcast guest spots (link in the show notes), guest articles, and an actively maintained newsletter or Substack.',
          'Make sure your social profiles and any publication link back to the exact website address.',
          'Re-check Domain Rating and referring domains in 2–3 months and re-audit with the new numbers.',
        ],
        code: [],
      };
    default:
      return none;
  }
}

/** Used by AI module: which entity types already exist. */
export function existingTypes(c: Ctx): string[] {
  return [...new Set(okPages(c).flatMap((p) => jsonLdEntities(p.signals.jsonld).flatMap(typesOf)))];
}
export { draftDescription, draftTitle };
