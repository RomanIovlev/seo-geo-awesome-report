// Deterministic HTML → signals extraction (cheerio). Same function runs on raw and rendered HTML
// so word counts and parity are computed with identical tokenisation.
import * as cheerio from 'cheerio';
import type { JsonLdBlock, PageSignals } from './types';
import { sameSite } from './net';

const NOISE = 'script, style, noscript, template, svg, iframe';
const ASSET_EXT = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|mp4|mp3|webm|css|js|json|xml|woff2?|ttf|docx?|xlsx?|pptx?)(?:$|\?)/i;
const ARTICLE_TYPES = /^(?:Article|BlogPosting|NewsArticle|TechArticle|ScholarlyArticle|Report)$/i;
/** Schema types that make an `<article>` landmark a product/service/listing card rather than an editorial article. */
const NON_ARTICLE_TYPES = /^(?:Product|Service|Event|Course|ProfilePage|CollectionPage|FAQPage|ContactPage|AboutPage|LocalBusiness|Organization|Offer)$/i;
const NON_ARTICLE_PATH = /\/(?:product-page|products?|shop|store|courses?|events?|tickets?|booking-calendar|book-online|profile|members?)(?:\/|$)/i;
const QUESTION_START = /^(?:how|what|why|when|where|who|which|can|does|do|is|are|should|will)\b/i;

// ---------- social profiles ----------
// Only real profile pages are kept: share buttons, intent endpoints, posts and videos are not "who you are".
interface PlatformDef {
  name: string;
  host: RegExp;
  /** Return the canonical path for a profile URL, or null when the URL is not a profile. */
  path(u: URL): string | null;
}
const seg = (u: URL) => u.pathname.split('/').filter(Boolean);
const handleRe = /^[A-Za-z0-9._-]{2,60}$/;
const PLATFORMS: PlatformDef[] = [
  {
    name: 'Facebook',
    host: /^(?:www\.|[a-z]{2}-[a-z]{2}\.|m\.|web\.)?facebook\.com$/i,
    path(u) {
      const s = seg(u);
      if (u.pathname === '/profile.php' && u.searchParams.get('id')) return `/profile.php?id=${u.searchParams.get('id')}`;
      if (!s.length) return null;
      if (/^(?:sharer|sharer\.php|share|share\.php|dialog|plugins|tr|login|policies|help|l\.php|events|watch|reel|photo|photo\.php|permalink\.php|hashtag|gaming|marketplace|stories)$/i.test(s[0])) return null;
      if (s[0] === 'pages' && s[2]) return `/pages/${s[1]}/${s[2]}`;
      if (s[0] === 'groups' && s[1]) return `/groups/${s[1]}`;
      return s.length === 1 && handleRe.test(s[0]) ? `/${s[0]}` : null;
    },
  },
  {
    name: 'Instagram',
    host: /^(?:www\.)?instagram\.com$/i,
    path(u) {
      const s = seg(u);
      if (s.length !== 1 || /^(?:p|reel|reels|tv|explore|accounts|share|direct|stories|about|developer|legal)$/i.test(s[0])) return null;
      return handleRe.test(s[0]) ? `/${s[0]}` : null;
    },
  },
  {
    name: 'YouTube',
    host: /^(?:www\.|m\.)?youtube\.com$/i,
    path(u) {
      const s = seg(u);
      if (s[0]?.startsWith('@')) return `/${s[0]}`;
      if (/^(?:channel|c|user)$/i.test(s[0] || '') && s[1]) return `/${s[0]}/${s[1]}`;
      return null;
    },
  },
  {
    name: 'LinkedIn',
    host: /^(?:[a-z]{2}\.|www\.)?linkedin\.com$/i,
    path(u) {
      const s = seg(u);
      return /^(?:in|company|school)$/i.test(s[0] || '') && s[1] ? `/${s[0]}/${s[1]}` : null;
    },
  },
  {
    name: 'X / Twitter',
    host: /^(?:www\.|mobile\.)?(?:twitter|x)\.com$/i,
    path(u) {
      const s = seg(u);
      if (s.length !== 1 || /^(?:intent|share|home|i|hashtag|search|explore|login|signup|settings|messages|notifications)$/i.test(s[0])) return null;
      return handleRe.test(s[0]) ? `/${s[0]}` : null;
    },
  },
  {
    name: 'TikTok',
    host: /^(?:www\.)?tiktok\.com$/i,
    path(u) {
      const s = seg(u);
      return s.length === 1 && s[0].startsWith('@') ? `/${s[0]}` : null;
    },
  },
  {
    name: 'Pinterest',
    host: /^(?:[a-z]{2,3}\.|www\.)?pinterest\.[a-z.]+$/i,
    path(u) {
      const s = seg(u);
      if (s.length < 1 || /^(?:pin|pin-builder|ideas|search|today|business|login|about)$/i.test(s[0])) return null;
      return handleRe.test(s[0]) ? `/${s[0]}` : null;
    },
  },
  {
    name: 'GitHub',
    host: /^(?:www\.)?github\.com$/i,
    path(u) {
      const s = seg(u);
      return s.length === 1 && handleRe.test(s[0]) && !/^(?:login|signup|features|pricing|about|sponsors|orgs)$/i.test(s[0]) ? `/${s[0]}` : null;
    },
  },
  {
    name: 'Threads',
    host: /^(?:www\.)?threads\.(?:net|com)$/i,
    path(u) {
      const s = seg(u);
      return s.length === 1 && s[0].startsWith('@') ? `/${s[0]}` : null;
    },
  },
  {
    name: 'Substack',
    host: /^(?:www\.)?substack\.com$/i,
    path(u) {
      const s = seg(u);
      return s.length >= 1 && s[0].startsWith('@') ? `/${s[0]}` : null;
    },
  },
  {
    name: 'Medium',
    host: /^(?:www\.)?medium\.com$/i,
    path(u) {
      const s = seg(u);
      return s.length === 1 && s[0].startsWith('@') ? `/${s[0]}` : null;
    },
  },
  {
    name: 'Telegram',
    host: /^t\.me$/i,
    path(u) {
      const s = seg(u);
      return s.length === 1 && !/^(?:share|joinchat|addstickers|socks|proxy)$/i.test(s[0]) && handleRe.test(s[0]) ? `/${s[0]}` : null;
    },
  },
];

/** `https://xyz.substack.com/` is a publication profile too. */
const SUBSTACK_PUB = /^(?!www\.|substack\.)([a-z0-9-]+)\.substack\.com$/i;

/**
 * Classify a URL as an official social profile. Returns null for share buttons, intent endpoints,
 * posts, videos and anything that is not a profile root. Output is canonical (https, no www, no trailing slash).
 */
export function socialProfile(href: string): { platform: string; url: string } | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (SUBSTACK_PUB.test(u.hostname) && seg(u).length === 0) return { platform: 'Substack', url: `https://${u.hostname.toLowerCase()}` };
  for (const p of PLATFORMS) {
    if (!p.host.test(u.hostname)) continue;
    const path = p.path(u);
    if (!path) return null;
    const host = u.hostname.toLowerCase().replace(/^(?:www\.|m\.|mobile\.|web\.|[a-z]{2}-[a-z]{2}\.)/, '');
    return { platform: p.name, url: `https://${host}${path}` };
  }
  return null;
}

// ---------- local / contact evidence ----------
const FREEMAIL = /@(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|aol|proton|protonmail|gmx|web|zoho|mail)\.[a-z.]+$/i;
export const isFreeMail = (email: string) => FREEMAIL.test(email);

const NOT_PLACES = new Set([
  'The', 'This', 'That', 'These', 'Those', 'Our', 'Your', 'My', 'His', 'Her', 'Their', 'Its', 'Person', 'Online', 'Depth', 'Between', 'Nature', 'Touch', 'Order', 'Time',
  'English', 'Dutch', 'Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Greek', 'Latin',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Mind', 'Body', 'Life', 'Love', 'Truth', 'Practice', 'Therapy', 'Search', 'Google',
]);
const PLACE_RE = /\b(?:in|near|based in|from|around|serving|across)\s+(\p{Lu}\p{Ll}[\p{L}'’-]+(?:\s\p{Lu}\p{Ll}[\p{L}'’-]+)?)/gu;
const NL_RE = /\b(?:Netherlands|Nederland|Holland|Amsterdam|Rotterdam|Utrecht|Den Haag|The Hague|Eindhoven|Groningen|Haarlem|Leiden|Delft|Nijmegen|Tilburg|Breda|KvK|BTW)\b/;
const IN_PERSON = /\b(?:in[- ]person|face[- ]to[- ]face|studio|clinic|our office|visit us|walk-?ins?|opening hours|hands[- ]on|on[- ]site|onsite|appointments?|sessions? in)\b/i;
const ADDRESS_RE = /\b\d{4}\s?[A-Z]{2}\b|\b\d{1,4}[a-z]?\s+\p{Lu}[\p{L}]+(?:straat|laan|weg|plein|gracht|kade|singel|street|road|avenue|lane)\b/u;
const LEGAL_ID_RE = /\b(?:KvK|K\.v\.K|Chamber of Commerce|BTW|VAT\s*(?:no|number|id|nr)|CoC)\b/i;
const PERSON_RE = /\b(?:Dr|Prof|Mr|Mrs|Ms|Mx|Drs|Ir)\.?\s+(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]*){1,3})/gu;
/** Figures, prices, durations, years — things a reader (or an LLM) can check. */
const FACT_RE = /[€$£]\s?\d[\d.,]*|\b\d[\d.,]*\s?(?:%|percent|euros?|minutes?|mins?|hours?|days?|weeks?|months?|years?|sessions?|clients?|participants?|km|kg|countries|continents)\b|\b(?:19|20)\d{2}\b|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}\b/giu;
/** Capitalised multi-word names in running text (people, places, institutions, methods). Lookbehind skips sentence starts. */
const ENTITY_RE = /(?<=[a-z0-9,;:)] )\p{Lu}\p{Ll}{2,}(?:\s\p{Lu}\p{Ll}{2,}){1,3}/gu;
const LANG_PATH =/^\/(?:[a-z]{2}(?:-[a-z]{2})?)(?:\/|$)/i;
const KNOWN_LANGS = new Set(['en', 'nl', 'de', 'fr', 'es', 'it', 'pt', 'sv', 'da', 'no', 'fi', 'pl', 'cs', 'tr', 'ru', 'ja', 'zh', 'ko', 'ar', 'el', 'hu', 'ro']);
const VIDEO_HOST = /(?:youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com|wistia\.(?:com|net)|dailymotion\.com|loom\.com|fast\.wistia)/i;
const POLICY: Record<'privacy' | 'terms' | 'contact' | 'cookies', RegExp> = {
  privacy: /privacy|privacyverklaring|datenschutz|confidentialit|avg\b|gdpr/i,
  terms: /terms|voorwaarden|conditions|agb\b|cgv\b|refund|cancellation|annulering/i,
  contact: /contact|get-in-touch|neem-contact|reach-us|book(?:ing)?\b/i,
  cookies: /cookie/i,
};

// ---------- alt-text quality & media alternatives ----------
const FILENAME_ALT = /\.(?:jpe?g|png|webp|svg|gif|avif)$|^(?:img|dsc|dscn|image|photo|pic|picture|screenshot|untitled|graphic|banner|logo|foto|afbeelding)[-_ ]?\d*$|^(?:img|dsc)_?\d+/i;
/** File / class names that mark an image as decoration (backgrounds, patterns, icons), where alt="" is correct. */
const DECORATIVE_NAME = /(?:^|[\s/_.-])(?:bg|background|backdrop|decor\w*|pattern|divider|separator|spacer|icon|sprite|shape|blob|gradient|texture|hero-?bg|overlay)(?:[\s/_.-]|$)|background/i;
const TRANSCRIPT_HINT =/transcript|transcriptie|captions?|subtitles?|ondertitel/i;

function altQualityOf($: cheerio.CheerioAPI, imgs: any[]): PageSignals['altQuality'] {
  let total = 0;
  let missing = 0;
  let filename = 0;
  let suspiciousEmpty = 0;
  const samples: string[] = [];
  const seen = new Map<string, Set<string>>();
  const base = (src: string) => {
    const last = (src.split('?')[0].split('/').pop() || '').replace(/\.\w+$/, '');
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  };
  for (const el of imgs) {
    const $el = $(el);
    if (['presentation', 'none'].includes($el.attr('role') || '') || $el.attr('aria-hidden') === 'true') continue; // deliberately decorative
    const src = $el.attr('src') || $el.attr('data-src') || '';
    const alt = $el.attr('alt');
    if (alt === undefined) {
      total++;
      missing++;
      if (samples.length < 5) samples.push(`(no alt) ${base(src).slice(0, 50)}`);
      continue;
    }
    const a = alt.replace(/\s+/g, ' ').trim();
    if (!a) {
      // alt="" is right for decoration, wrong for a big picture in the page body.
      // Standalone = not part of a labelled link/button, a captioned figure, or a background/decoration by name.
      const link = $el.closest('a, button');
      const labelled = link.length > 0 && !!(link.text().replace(/\s+/g, ' ').trim() || link.attr('aria-label'));
      const captioned = $el.closest('figure').find('figcaption').length > 0;
      const decorative = DECORATIVE_NAME.test(`${src} ${$el.attr('class') || ''}`);
      const big = Number($el.attr('width')) >= 200 && Number($el.attr('height')) >= 150 && !$el.closest('header, nav, footer').length && !labelled && !captioned && !decorative;
      if (big) {
        total++;
        suspiciousEmpty++;
        if (samples.length < 5) samples.push(`(empty alt on large image) ${base(src).slice(0, 50)}`);
      }
      continue;
    }
    total++;
    const norm = a.toLowerCase();
    const squash = (x: string) => x.toLowerCase().replace(/[\s_-]+/g, '');
    const b = base(src);
    if (FILENAME_ALT.test(a) || (b.length > 3 && squash(a) === squash(b))) {
      filename++;
      if (samples.length < 5) samples.push(a.slice(0, 60));
    } else {
      const srcs = seen.get(norm) ?? new Set<string>();
      srcs.add(base(src) || String(srcs.size));
      seen.set(norm, srcs);
    }
  }
  // The same description on 3+ DIFFERENT pictures is keyword spam or a lazy template. (One avatar repeated is fine.)
  const spam = [...seen.entries()].filter(([, srcs]) => srcs.size >= 3);
  const duplicate = spam.reduce((a, [, srcs]) => a + srcs.size, 0);
  if (spam.length && samples.length < 5) samples.push(`(repeated on ${spam[0][1].size} images) ${spam[0][0].slice(0, 50)}`);
  return { total, meaningful: Math.max(0, total - missing - filename - duplicate), missing, filename, suspiciousEmpty, duplicate, samples };
}

export function countWords(html: string): number {
  const $ = cheerio.load(html);
  $(NOISE).remove();
  const text = $('body').text().replace(/\s+/g, ' ').trim();
  return text ? text.split(' ').length : 0;
}

function walkTypes(node: unknown, out: Set<string>, depth = 0): void {
  if (!node || typeof node !== 'object' || depth > 6) return;
  if (Array.isArray(node)) {
    node.forEach((n) => walkTypes(n, out, depth + 1));
    return;
  }
  const o = node as Record<string, unknown>;
  const t = o['@type'];
  if (typeof t === 'string') out.add(t);
  else if (Array.isArray(t)) t.forEach((x) => typeof x === 'string' && out.add(x));
  if (o['@graph']) walkTypes(o['@graph'], out, depth + 1);
}

/** Find the first string value for a key anywhere in a JSON-LD tree. */
export function findKey(node: unknown, key: string, depth = 0): string {
  if (!node || typeof node !== 'object' || depth > 6) return '';
  if (Array.isArray(node)) {
    for (const n of node) {
      const v = findKey(n, key, depth + 1);
      if (v) return v;
    }
    return '';
  }
  const o = node as Record<string, unknown>;
  if (typeof o[key] === 'string') return o[key] as string;
  for (const v of Object.values(o)) {
    const r = findKey(v, key, depth + 1);
    if (r) return r;
  }
  return '';
}

/** Collect all JSON-LD entities (flattening @graph). */
export function jsonLdEntities(blocks: JsonLdBlock[]): Record<string, any>[] {
  const out: Record<string, any>[] = [];
  const visit = (n: any, d = 0) => {
    if (!n || typeof n !== 'object' || d > 5) return;
    if (Array.isArray(n)) return n.forEach((x) => visit(x, d + 1));
    out.push(n);
    if (n['@graph']) visit(n['@graph'], d + 1);
  };
  for (const b of blocks) if (b.valid) visit(b.data);
  return out;
}

export function extractSignals(html: string, pageUrl: string): PageSignals {
  const $ = cheerio.load(html);
  const meta = (sel: string) => ($(sel).first().attr('content') || '').trim();
  const isHttps = pageUrl.startsWith('https:');

  // ---- head ----
  const title = $('head title').first().text().replace(/\s+/g, ' ').trim() || $('title').first().text().replace(/\s+/g, ' ').trim();
  const description = meta('meta[name="description" i]');
  const canonicalRaw = ($('link[rel="canonical" i]').first().attr('href') || '').trim();
  let canonical = '';
  if (canonicalRaw) {
    try {
      canonical = new URL(canonicalRaw, pageUrl).toString();
    } catch {
      canonical = canonicalRaw;
    }
  }
  const robotsMeta = [meta('meta[name="robots" i]'), meta('meta[name="googlebot" i]')].filter(Boolean).join(', ').toLowerCase();
  const og: Record<string, string> = {};
  $('meta[property^="og:"]').each((_, el) => {
    const p = $(el).attr('property')!.toLowerCase();
    const c = ($(el).attr('content') || '').trim();
    if (c && !og[p]) og[p] = c;
  });
  const twitter: Record<string, string> = {};
  $('meta[name^="twitter:" i]').each((_, el) => {
    const p = $(el).attr('name')!.toLowerCase();
    const c = ($(el).attr('content') || '').trim();
    if (c && !twitter[p]) twitter[p] = c;
  });
  const hreflang = $('link[rel="alternate"][hreflang]')
    .map((_, el) => ({ lang: ($(el).attr('hreflang') || '').toLowerCase(), href: $(el).attr('href') || '' }))
    .get();

  // ---- structured data (before noise removal; JSON-LD lives in <script>) ----
  const jsonld: JsonLdBlock[] = [];
  $('script[type="application/ld+json" i]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    try {
      const data = JSON.parse(raw);
      const types = new Set<string>();
      walkTypes(data, types);
      let error: string | undefined;
      const root = Array.isArray(data) ? data[0] : data;
      if (root && typeof root === 'object' && !root['@context'] && !Array.isArray(data) && !root['@graph']) error = 'Missing @context';
      jsonld.push({ types: [...types], valid: !error, error, data });
    } catch (e: any) {
      jsonld.push({ types: [], valid: false, error: 'Invalid JSON: ' + String(e?.message || e).slice(0, 80) });
    }
  });
  const microdataTypes = [
    ...new Set(
      $('[itemscope][itemtype]')
        .map((_, el) => ($(el).attr('itemtype') || '').split('/').pop() || '')
        .get()
        .filter(Boolean),
    ),
  ];

  // ---- mixed content (raw refs; runtime requests are added by the browser collector) ----
  let mixedContentRefs = 0;
  if (isHttps) {
    $('img[src], script[src], link[rel="stylesheet"][href], iframe[src], source[src], video[src], audio[src]').each((_, el) => {
      const v = ($(el).attr('src') || $(el).attr('href') || '').trim();
      if (/^http:\/\//i.test(v)) mixedContentRefs++;
    });
  }

  // ---- links (before noise removal doesn't matter for <a>) ----
  const internal = new Set<string>();
  const social = new Set<string>();
  const emails = new Set<string>();
  const langLinks = new Set<string>();
  const legalLinks = { privacy: false, terms: false, contact: false, cookies: false };
  let hasTel = false;
  let external = 0;
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (/^mailto:/i.test(href)) {
      let addr = href.slice(7).split('?')[0].trim().toLowerCase();
      try {
        addr = decodeURIComponent(addr);
      } catch {
        /* keep raw */
      }
      if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(addr) && emails.size < 6) emails.add(addr);
      return;
    }
    if (/^tel:/i.test(href)) {
      hasTel = true;
      return;
    }
    if (!href || /^(?:#|javascript:|sms:|data:)/i.test(href)) return;
    let u: URL;
    try {
      u = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    const profile = socialProfile(u.toString());
    if (profile) {
      if (social.size < 12) social.add(profile.url);
    }
    const label = `${u.pathname} ${$(el).text()}`.slice(0, 200);
    if (sameSite(u.toString(), pageUrl)) {
      for (const k of Object.keys(POLICY) as (keyof typeof POLICY)[]) if (POLICY[k].test(label)) legalLinks[k] = true;
      const first = u.pathname.split('/').filter(Boolean)[0]?.toLowerCase();
      const qlang = (u.searchParams.get('lang') || u.searchParams.get('hl') || '').toLowerCase();
      if ((first && LANG_PATH.test(u.pathname) && KNOWN_LANGS.has(first.split('-')[0])) || KNOWN_LANGS.has(qlang)) {
        if (langLinks.size < 8) langLinks.add(u.pathname + u.search);
      }
      u.hash = '';
      if (!ASSET_EXT.test(u.pathname) && internal.size < 200) internal.add(u.toString());
    } else external++;
  });
  // A language switcher is often a link with an hreflang attribute rather than an /xx/ path.
  $('a[hreflang]').each((_, el) => {
    const l = ($(el).attr('hreflang') || '').toLowerCase().split('-')[0];
    if (KNOWN_LANGS.has(l) && langLinks.size < 8) langLinks.add(`hreflang:${l}`);
  });

  // ---- head extras & DOM checks that need <script>/<iframe> still present ----
  const icons = $('link[rel~="icon" i], link[rel="apple-touch-icon" i], link[rel="shortcut icon" i], link[rel="mask-icon" i]')
    .map((_, el) => ($(el).attr('href') || '').trim())
    .get()
    .filter(Boolean)
    .slice(0, 6);

  const manifest = ($('link[rel="manifest" i]').first().attr('href') || '').trim();

  const videoIframes = $('iframe')
    .toArray()
    .filter((el) => VIDEO_HOST.test($(el).attr('src') || $(el).attr('data-src') || ''));
  const videoEmbeds = {
    total: videoIframes.length,
    // "Eager" = a real src that is loaded straight away (no loading="lazy", no data-src facade).
    eager: videoIframes.filter((el) => !!$(el).attr('src') && ($(el).attr('loading') || '').toLowerCase() !== 'lazy').length,
    srcs: videoIframes.map((el) => ($(el).attr('src') || $(el).attr('data-src') || '').trim()).filter(Boolean).slice(0, 3),
  };

  const nativeVideos = $('video').toArray();
  const nativeWith = nativeVideos.filter((v) => $(v).find('track[kind="captions"], track[kind="subtitles"]').length > 0).length;
  const embedWith = videoIframes.filter((el) => {
    // A transcript / summary sits next to the player. Use the enclosing block, unless that is the whole page.
    let box = $(el).closest('figure, section, article');
    const textOf = (b: typeof box) => {
      const c = b.clone();
      c.find('script, style, noscript, template, iframe').remove();
      return c.text().replace(/\s+/g, ' ').trim();
    };
    let t = box.length ? textOf(box) : '';
    if (!box.length || t.split(' ').length > 600) {
      box = $(el).parent();
      t = textOf(box);
    }
    return t.split(' ').filter(Boolean).length >= 80 || TRANSCRIPT_HINT.test(t);
  }).length;
  const media = { total: nativeVideos.length + videoIframes.length, withAlternative: nativeWith + embedWith };

  const accName = (el: any) => {
    const $el = $(el);
    return (
      $el.text().replace(/\s+/g, ' ').trim() ||
      $el.attr('aria-label') ||
      $el.attr('aria-labelledby') ||
      $el.attr('title') ||
      $el.find('img[alt]:not([alt=""])').length > 0 ||
      $el.find('[aria-label]').length > 0 ||
      $el.attr('value')
    );
  };
  const a11y = {
    emptyLinks: $('a[href]').toArray().filter((el) => !accName(el)).length,
    emptyButtons: $('button, [role="button"]').toArray().filter((el) => !accName(el)).length,
    unlabeledInputs: $('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="image"]):not([type="reset"]), select, textarea')
      .toArray()
      .filter((el) => {
        const $el = $(el);
        const id = $el.attr('id');
        return !($el.attr('aria-label') || $el.attr('aria-labelledby') || $el.attr('title') || $el.closest('label').length || (id && $(`label[for="${id}"]`).length));
      }).length,
    zoomBlocked: /user-scalable\s*=\s*(?:no|0)|maximum-scale\s*=\s*1(?:\.0)?(?:\s|,|$)/i.test(meta('meta[name="viewport" i]')),
  };

  // ---- body-level (drop noise first) ----
  $(NOISE).remove();
  // Minified HTML has no whitespace between blocks, so .text() glues "Therapy" + "Dr. Jane" into "TherapyDr. Jane".
  $('p, li, h1, h2, h3, h4, h5, h6, div, section, article, td, th, tr, br, a, button, span').each((_, el) => {
    $(el).append(' ');
  });

  const headings = $('h1, h2, h3, h4, h5, h6')
    .map((_, el) => ({
      level: Number(el.tagName.slice(1)),
      text: $(el).text().replace(/\s+/g, ' ').trim().slice(0, 160),
    }))
    .get()
    .filter((h) => h.text)
    .slice(0, 80);

  const landmarks = {
    main: $('main, [role="main"]').length > 0,
    article: $('article').length === 1,
    nav: $('nav, [role="navigation"]').length > 0,
    header: $('header, [role="banner"]').length > 0,
    footer: $('footer, [role="contentinfo"]').length > 0,
    timeTags: $('time[datetime]').length,
  };

  // images
  const imgs = $('img')
    .toArray()
    .filter((el) => {
      const src = $(el).attr('src') || $(el).attr('data-src') || '';
      const w = Number($(el).attr('width'));
      const h = Number($(el).attr('height'));
      if (src.startsWith('data:') && !$(el).attr('alt')) return false;
      return !(w > 0 && w <= 2 && h > 0 && h <= 2); // tracking pixels
    });
  let missingAlt = 0;
  let missingDimensions = 0;
  let modern = 0;
  const missingAltSamples: string[] = [];
  for (const el of imgs) {
    const $el = $(el);
    if ($el.attr('alt') === undefined && $el.attr('role') !== 'presentation' && $el.attr('aria-hidden') !== 'true') {
      missingAlt++;
      if (missingAltSamples.length < 8) missingAltSamples.push(($el.attr('src') || $el.attr('data-src') || '').slice(0, 140));
    }
    if (!($el.attr('width') && $el.attr('height'))) missingDimensions++;
    const srcs = `${$el.attr('src') || ''} ${$el.attr('srcset') || ''}`;
    const picture = $el.closest('picture').find('source[type]').map((_, s) => $(s).attr('type') || '').get().join(' ');
    if (/\.(?:webp|avif|svg)(?:$|[?\s,])/i.test(srcs) || /webp|avif/i.test(picture)) modern++;
  }
  const images = {
    total: imgs.length,
    missingAlt,
    missingDimensions,
    modernFormat: modern,
    firstIsLazy: imgs.length > 0 && $(imgs[0]).attr('loading') === 'lazy',
    missingAltSamples,
  };
  const altQuality = altQualityOf($, imgs);

  // answer-first heuristic: h2/h3 immediately followed by a concise paragraph
  let answered = 0;
  let questionHeadings = 0;
  let considered = 0;
  const sections: PageSignals['sections'] = [];
  $('main h2, main h3, article h2, article h3, body h2, body h3')
    .toArray()
    .filter((el, i, arr) => arr.indexOf(el) === i)
    .slice(0, 30)
    .forEach((el) => {
      considered++;
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      if (text.endsWith('?') || QUESTION_START.test(text)) questionHeadings++;
      const next = $(el).next();
      let words = 0;
      let firstPara = '';
      if (next.is('p, ul, ol, dl')) {
        firstPara = next.text().replace(/\s+/g, ' ').trim();
        words = firstPara.split(' ').filter(Boolean).length;
        if (words >= 12 && words <= 100) answered++;
      }
      if (text && sections.length < 12) sections.push({ level: Number(el.tagName.slice(1)), heading: text.slice(0, 160), firstPara: firstPara.slice(0, 700), words });
    });

  const listsAndTables = $('main ul, main ol, main table, article ul, article ol, article table, body table').length || $('ul, ol, table').length;

  // dates
  const ents = jsonLdEntities(jsonld);
  const datePublished =
    ents.map((e) => e.datePublished).find((v) => typeof v === 'string') ||
    meta('meta[property="article:published_time"]') ||
    ($('time[datetime][itemprop="datePublished"], time.published, time.entry-date').first().attr('datetime') || '');
  const dateModified =
    ents.map((e) => e.dateModified).find((v) => typeof v === 'string') ||
    meta('meta[property="article:modified_time"]') ||
    ($('time[itemprop="dateModified"], time.updated').first().attr('datetime') || '');

  let isRoot = false;
  try {
    isRoot = new URL(pageUrl).pathname.replace(/\/+$/, '') === '';
  } catch {
    /* ignore */
  }
  // Explicit article markup always wins. A bare <article> landmark only counts when nothing says the page is a
  // product / service / listing (page builders wrap product pages in <article>), and never on the homepage.
  let path = '';
  try {
    path = new URL(pageUrl).pathname;
  } catch {
    /* ignore */
  }
  const explicitArticle = jsonld.some((b) => b.types.some((t) => ARTICLE_TYPES.test(t))) || og['og:type'] === 'article';
  const saysNotArticle =
    jsonld.some((b) => b.types.some((t) => NON_ARTICLE_TYPES.test(t))) || /^(?:product|business\.business|profile)/.test(og['og:type'] || '') || NON_ARTICLE_PATH.test(path);
  const isArticleLike = explicitArticle || (landmarks.article && !isRoot && !saysNotArticle);

  const mainEl = $('main').first().length ? $('main').first() : $('article').first().length ? $('article').first() : $('body');
  const mainText = mainEl.text().replace(/\s+/g, ' ').trim();
  const textSample = mainText.slice(0, 1600);

  // ---- quotability: specifics an answer engine can verify, and sources it can follow ----
  const citeScope = $('main a[href], article a[href]').length ? $('main a[href], article a[href]') : $('body a[href]').not('header a, nav a, footer a');
  const citeHosts = new Set<string>();
  citeScope.each((_, el) => {
    try {
      const u = new URL(($(el).attr('href') || '').trim(), pageUrl);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !sameSite(u.toString(), pageUrl) && !socialProfile(u.toString())) citeHosts.add(u.hostname.replace(/^www\./, ''));
    } catch {
      /* ignore */
    }
  });
  const facts = {
    mainWords: mainText ? mainText.split(' ').length : 0,
    numbers: (mainText.slice(0, 30_000).match(FACT_RE) ?? []).length,
    entities: new Set(mainText.slice(0, 30_000).match(ENTITY_RE) ?? []).size,
  };

  // ---- who / where: evidence for Person + LocalBusiness schema and trust checks ----
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 40_000);
  const people = [
    ...new Set(
      [...bodyText.matchAll(PERSON_RE)].map((m) => m[0].replace(/\s+/g, ' ').trim()).filter((n) => n.split(' ').length >= 3),
    ),
  ].slice(0, 3);
  const placeText = [title, description, ...headings.slice(0, 8).map((h) => h.text), textSample].join(' . ');
  const places = [
    ...new Set([...placeText.matchAll(PLACE_RE)].map((m) => m[1].trim()).filter((p) => !NOT_PLACES.has(p.split(' ')[0]))),
  ].slice(0, 4);
  const hasAddressSchema = ents.some((e) => e.address || e['@type'] === 'PostalAddress');
  const localHints = {
    places,
    phone: hasTel,
    address: $('address').length > 0 || hasAddressSchema || ADDRESS_RE.test(bodyText),
    inPerson: IN_PERSON.test(`${description} ${textSample}`),
    nl: NL_RE.test(`${bodyText} ${pageUrl}`) || /\.nl$/i.test(safeHost(pageUrl)) || /^nl\b/i.test(($('html').attr('lang') || '').trim()),
    legalIds: LEGAL_ID_RE.test(bodyText),
  };

  return {
    title,
    description,
    canonical,
    robotsMeta,
    lang: ($('html').attr('lang') || '').trim(),
    viewport: meta('meta[name="viewport" i]'),
    og,
    twitter,
    headings,
    h1Count: headings.filter((h) => h.level === 1).length,
    landmarks,
    images,
    internalLinks: [...internal],
    externalLinkCount: external,
    jsonld,
    microdataTypes,
    hreflang,
    socialLinks: [...social],
    answerFirst: { headings: considered, answered, questionHeadings },
    listsAndTables,
    datePublished: String(datePublished || ''),
    dateModified: String(dateModified || ''),
    isArticleLike,
    mixedContentRefs,
    textSample,
    icons,
    manifest,
    emails: [...emails],
    legalLinks,
    a11y,
    videoEmbeds,
    sections,
    people,
    localHints,
    langLinks: [...langLinks],
    citations: citeHosts.size,
    facts,
    altQuality,
    media,
  };
}

function safeHost(u: string): string {
  try {
    return new URL(u).hostname;
  } catch {
    return '';
  }
}
