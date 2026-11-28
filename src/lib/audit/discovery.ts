import { XMLParser } from 'fast-xml-parser';
import robotsParser from 'robots-parser';
import { checkBing } from './bots';
import { pool, safeFetch, sameSite, urlKey } from './net';
import type { Discovery, LlmsQuality, SitemapInfo, SitemapProbe } from './types';

const xml = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true });
export const MAX_SITEMAP_URLS = 600;
const MAX_URLS_PER_CHILD = 150;
const MAX_SITEMAP_FILES = 16;
const MAX_CHILDREN = 12;

const looksLikeHtml = (s: string) => /^\s*(?:<!doctype html|<html|<head|<body)/i.test(s);
const snippetOf = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 200);

export async function discover(origin: string, extraSitemaps: string[] = []): Promise<Omit<Discovery, 'sampled'>> {
  const robotsUrl = origin + '/robots.txt';
  const [robotsRes, llmsRes, llmsFullRes] = await Promise.all([
    safeFetch(robotsUrl, { timeoutMs: 8000, maxBytes: 500_000, accept: 'text/plain,*/*' }),
    safeFetch(origin + '/llms.txt', { timeoutMs: 8000, maxBytes: 300_000, accept: 'text/plain,*/*' }),
    safeFetch(origin + '/llms-full.txt', { timeoutMs: 8000, maxBytes: 100_000, accept: 'text/plain,*/*', method: 'HEAD' }),
  ]);

  const robotsText = robotsRes.status === 200 && !looksLikeHtml(robotsRes.body) ? robotsRes.body : '';
  const robotsValid = robotsRes.status === 200 && !looksLikeHtml(robotsRes.body) && robotsText.trim().length > 0;
  let declared: string[] = [];
  if (robotsText) {
    try {
      declared = robotsParser(robotsUrl, robotsText).getSitemaps();
    } catch {
      /* ignore */
    }
  }

  const candidates = [...new Set([...declared, ...extraSitemaps])];
  if (!candidates.length) candidates.push(origin + '/sitemap.xml');
  // Common alternatives when nothing is declared.
  const guessed = declared.length ? [] : [origin + '/sitemap_index.xml'];

  const sitemaps: SitemapInfo[] = [];
  const urls: string[] = [];

  async function readSitemap(url: string, depth: number, parent?: string): Promise<void> {
    if (sitemaps.length >= MAX_SITEMAP_FILES) return;
    const res = await safeFetch(url, { timeoutMs: 10_000, maxBytes: 6_000_000, accept: 'application/xml,text/xml,*/*' });
    const info: SitemapInfo = { url, status: res.status, valid: false, kind: 'invalid', urlCount: 0, parent };
    sitemaps.push(info);
    const diagnose = () => {
      info.contentType = (res.headers['content-type'] || '').split(';')[0].trim();
      info.snippet = snippetOf(res.body);
    };
    if (res.status !== 200) {
      info.error = res.error || `HTTP ${res.status}`;
      diagnose();
      return;
    }
    if (looksLikeHtml(res.body)) {
      info.error = 'Returned an HTML page instead of XML';
      diagnose();
      return;
    }
    let doc: any;
    try {
      doc = xml.parse(res.body);
    } catch {
      info.error = 'XML could not be parsed';
      diagnose();
      return;
    }
    const toArr = (v: any) => (v == null ? [] : Array.isArray(v) ? v : [v]);
    // NB: an empty <urlset/> parses to "" (falsy). Test for the key, not the value, or empty-but-valid
    // sitemaps (a CMS with no members/products yet) are misreported as broken.
    if (doc && typeof doc === 'object' && 'urlset' in doc) {
      const locs = toArr(doc.urlset?.url).map((u: any) => String(u?.loc ?? '').trim()).filter(Boolean);
      info.kind = 'urlset';
      info.valid = true;
      info.urlCount = locs.length;
      info.sample = locs[0];
      info.lastmod = toArr(doc.urlset?.url).some((u: any) => u?.lastmod);
      for (const l of locs.slice(0, MAX_URLS_PER_CHILD)) if (urls.length < MAX_SITEMAP_URLS) urls.push(l);
    } else if (doc && typeof doc === 'object' && 'sitemapindex' in doc) {
      const children = toArr(doc.sitemapindex?.sitemap).map((s: any) => String(s?.loc ?? '').trim()).filter(Boolean);
      info.kind = 'index';
      info.valid = children.length > 0;
      info.urlCount = children.length;
      info.lastmod = toArr(doc.sitemapindex?.sitemap).some((s: any) => s?.lastmod);
      if (depth < 1) {
        // Read EVERY child (not just the first few): the pages sitemap is often not the first one listed.
        await pool(children.slice(0, MAX_CHILDREN), 4, (c) => readSitemap(c, depth + 1, url));
      }
    } else {
      info.error = 'Not a <urlset> or <sitemapindex> document';
      diagnose();
    }
  }

  for (const c of candidates.slice(0, 3)) await readSitemap(c, 0);
  if (!sitemaps.some((s) => s.valid)) for (const g of guessed) await readSitemap(g, 0);
  // Children are read concurrently — keep the list in a stable order (index first, then as listed).
  sitemaps.sort((a, b) => Number(!!a.parent) - Number(!!b.parent) || a.url.localeCompare(b.url));

  const llmsOk = llmsRes.status === 200 && llmsRes.body.trim().length > 0 && !looksLikeHtml(llmsRes.body);
  const [quality, bing] = await Promise.all([llmsOk ? analyzeLlms(llmsRes.body, origin) : undefined, checkBing(origin + '/', robotsUrl, robotsText)]);
  return {
    robots: { url: robotsUrl, status: robotsRes.status, text: robotsText.slice(0, 20_000), sitemaps: declared, valid: robotsValid },
    sitemaps,
    sitemapUrls: urls,
    llms: { url: origin + '/llms.txt', status: llmsOk ? 200 : llmsRes.status === 200 ? 404 : llmsRes.status, size: llmsOk ? llmsRes.body.length : 0, quality },
    llmsFull: { url: origin + '/llms-full.txt', status: llmsFullRes.status, size: 0 },
    bing,
  };
}

// ---------- llms.txt substance ----------
const LLMS_BOILERPLATE = /(lorem ipsum|add links to|describe what .* does|your (?:company|site|business) name|\[(?:your|insert|add)[^\]]*\]|todo\b|example\.com)/i;

/** A published llms.txt only helps if it is structured, non-repetitive and its links work. */
export async function analyzeLlms(body: string, origin: string): Promise<LlmsQuality> {
  const lines = body.split(/\r?\n/).map((l) => l.trim());
  const nonEmpty = lines.filter(Boolean);
  const seen = new Set<string>();
  let dupes = 0;
  for (const l of nonEmpty) {
    const k = l.toLowerCase();
    if (seen.has(k)) dupes++;
    seen.add(k);
  }
  const hrefs: string[] = [];
  for (const m of body.matchAll(/\]\(([^)\s]+)\)|(?<![\]("])\bhttps?:\/\/[^\s<>)"']+/g)) {
    const raw = (m[1] || m[0]).replace(/[.,;]+$/, '');
    try {
      hrefs.push(new URL(raw, origin).toString());
    } catch {
      /* ignore */
    }
  }
  const unique = [...new Set(hrefs.map((h) => h.replace(/#.*$/, '')))];
  const internal = unique.filter((h) => sameSite(h, origin)).slice(0, 10);
  const broken: LlmsQuality['brokenLinks'] = [];
  let checked = 0;
  await pool(internal, 5, async (u) => {
    let r = await safeFetch(u, { method: 'HEAD', timeoutMs: 7000, maxRedirects: 5 });
    if ([0, 400, 403, 405, 501].includes(r.status)) r = await safeFetch(u, { method: 'GET', readBody: false, timeoutMs: 7000, maxRedirects: 5 });
    if (r.status === 0 && /timed out/i.test(r.error || '')) return;
    checked++;
    if (r.status === 404 || r.status === 410 || r.status >= 500 || r.status === 0) broken.push({ url: u, status: r.status });
  });
  return {
    hasTitle: lines.some((l) => /^#\s+\S/.test(l)),
    hasSummary: lines.some((l) => /^>\s*\S/.test(l)),
    sections: lines.filter((l) => /^##\s+\S/.test(l)).length,
    links: unique.length,
    checkedLinks: checked,
    brokenLinks: broken,
    duplicateShare: nonEmpty.length ? Math.round((dupes / nonEmpty.length) * 100) / 100 : 0,
    boilerplate: LLMS_BOILERPLATE.test(body),
  };
}

/** /favicon.ico probe — only needed when the pages declare no <link rel="icon">. */
export async function probeFavicon(origin: string): Promise<{ status: number; contentType: string }> {
  const r = await safeFetch(origin + '/favicon.ico', { method: 'GET', readBody: false, timeoutMs: 6000, maxRedirects: 3, accept: 'image/*,*/*' });
  return { status: r.status, contentType: (r.headers['content-type'] || '').split(';')[0].trim() };
}

/** One URL per sitemap file, fetched cheaply (no rendering) to catch "listed in sitemap but noindex / broken". */
export async function probeSitemapUrls(sitemaps: SitemapInfo[], skip: Set<string>, max = 8): Promise<SitemapProbe[]> {
  const picks = sitemaps
    .filter((s) => s.kind === 'urlset' && s.sample && !skip.has(urlKey(s.sample)))
    .slice(0, max)
    .map((s) => ({ url: s.sample as string, sitemap: s.url }));
  return pool(picks, 4, async (p) => {
    const r = await safeFetch(p.url, { timeoutMs: 10_000, maxBytes: 400_000, maxRedirects: 4 });
    const robotsMeta = (r.body.match(/<meta[^>]+name=["'](?:robots|googlebot)["'][^>]*>/gi) || []).join(' ');
    const content = robotsMeta.match(/content=["']([^"']*)["']/i)?.[1] || '';
    const noindex = /(^|[\s,])(noindex|none)([\s,]|$)/i.test(content) || /(^|[\s,])(noindex|none)([\s,]|$)/i.test(r.headers['x-robots-tag'] || '');
    return { url: p.url, sitemap: p.sitemap, status: r.status, noindex } satisfies SitemapProbe;
  });
}

// ---------- URL sampling ----------
/** Pages that are never worth auditing: thin / private / transactional / feeds. */
export const NEVER_AUDIT =/(\/profile\/|\/members?(?:\/|$)|\/users?\/|\/author\/|\/tag\/|\/category\/|\/page\/\d|\/search\b|\/wp-json|\/feed\b|login|signin|signup|register|\bcart\b|checkout|\baccount\b|confirm|success|thank|unsubscribe|\b404\b|\/cdn-cgi\/|\.xml$|\.txt$)/i;
/** Policy pages: one is enough to show the template, and they are the pages trust checks care about. */
const TRUST = /(privacy|terms|voorwaarden|cookie|disclaimer)/i;
/** Pages that earn or lose money: conversion, offer, proof, entity. */
const VALUE = /(book|booking|appointment|consult|contact|pricing|prices?|plans?|services?|treatments?|therapy|coaching|programs?|workshops?|courses?|video-courses|products?|shop|store|faq|about|free|testimonials?|reviews?|case-stud|portfolio|team|blog|articles?|resources?|guides?|events?)/i;

/**
 * Pick up to `max` extra URLs. Homepage first (if not the target), then the highest-value pages:
 * navigation links beat sitemap order, conversion/proof pages beat generic ones, member/profile/cart
 * URLs are skipped, and no single section (e.g. /product-page/*) is allowed to fill the sample.
 */
export function pickSample(target: string, links: string[], sitemapUrls: string[], max = 9): string[] {
  const seen = new Set<string>([urlKey(target)]);
  const picked: string[] = [];
  const origin = new URL(target).origin;

  if (new URL(target).pathname.replace(/\/+$/, '') !== '') {
    picked.push(origin + '/');
    seen.add(urlKey(origin + '/'));
  }

  const usable = (u: string) => {
    try {
      const x = new URL(u);
      return sameSite(u, target) && !x.search && !NEVER_AUDIT.test(x.pathname);
    } catch {
      return false;
    }
  };

  const cand = new Map<string, { url: string; score: number; seg: string; trust: boolean }>();
  const add = (u: string, bonus: number) => {
    if (!usable(u)) return;
    const k = urlKey(u);
    if (seen.has(k)) return;
    const x = new URL(u);
    const depth = x.pathname.split('/').filter(Boolean).length;
    const trust = TRUST.test(x.pathname);
    const score = bonus + (VALUE.test(x.pathname) ? 2.5 : 0) + (trust ? -1.5 : 0) - Math.max(0, depth - 3);
    const prev = cand.get(k);
    if (!prev || score > prev.score) cand.set(k, { url: u, score, seg: x.pathname.split('/').filter(Boolean)[0] || '_', trust });
  };
  // Links are in DOM order, so the first ones are the navigation menu.
  links.forEach((u, i) => add(u, i < 40 ? 4 - i / 12 : 0.5));
  // Sitemap entries add a little: they are what the site *wants* indexed.
  sitemapUrls.forEach((u) => {
    const k = urlKey(u);
    const had = cand.get(k);
    if (had) had.score += 1;
    else add(u, 1);
  });

  const segCount = new Map<string, number>();
  let trustPicked = 0;
  while (picked.length < max && cand.size) {
    let best: { url: string; score: number; seg: string; trust: boolean } | null = null;
    let bestAdj = -Infinity;
    for (const c of cand.values()) {
      if (c.trust && trustPicked >= 1) continue;
      const adj = c.score - (segCount.get(c.seg) ?? 0) * 2;
      if (adj > bestAdj) {
        best = c;
        bestAdj = adj;
      }
    }
    if (!best) break;
    cand.delete(urlKey(best.url));
    seen.add(urlKey(best.url));
    picked.push(best.url);
    segCount.set(best.seg, (segCount.get(best.seg) ?? 0) + 1);
    if (best.trust) trustPicked++;
  }
  return picked.slice(0, max);
}
