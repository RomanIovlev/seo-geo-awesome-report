// Light internal-link crawl over RAW HTML (no browser): enough to map click depth, orphans, thin pages and topic clusters.
// Rendering every page would be 10× slower; JS-only sites are already flagged by the raw-vs-rendered parity rule.
import * as cheerio from 'cheerio';
import { NEVER_AUDIT } from './discovery';
import { pool, safeFetch, sameSite, urlKey } from './net';
import type { GraphNode, LinkGraph } from './types';

const ASSET = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|mp4|mp3|webm|css|js|json|xml|woff2?|ttf|docx?|xlsx?|pptx?|txt)(?:$|\?)/i;

export async function crawlGraph(start: string, sitemapUrls: string[], max = 40): Promise<LinkGraph> {
  const nodes = new Map<string, GraphNode & { linkedFrom: Set<string> }>();
  const mk = (url: string, depth: number) => ({ url, depth, words: 0, inlinks: 0, status: 0, noindex: false, redirected: false, linkedFrom: new Set<string>() });
  nodes.set(urlKey(start), mk(start, 0));
  let frontier = [start];
  let queued = 1;
  let complete = true;

  while (frontier.length) {
    const next: string[] = [];
    await pool(frontier, 6, async (url) => {
      const node = nodes.get(urlKey(url))!;
      const r = await safeFetch(url, { timeoutMs: 8000, maxBytes: 2_000_000, maxRedirects: 4 });
      node.status = r.status;
      node.redirected = r.hops.length > 1;
      if (r.status < 200 || r.status >= 300 || !/html/i.test(r.headers['content-type'] || 'html')) return;
      const $ = cheerio.load(r.body);
      const robots = [$('meta[name="robots" i]').attr('content'), $('meta[name="googlebot" i]').attr('content'), r.headers['x-robots-tag']].filter(Boolean).join(',');
      node.noindex = /(^|[\s,])(noindex|none)([\s,]|$)/i.test(robots);
      $('a[href]').each((_, el) => {
        let u: URL;
        try {
          u = new URL(($(el).attr('href') || '').trim(), r.finalUrl);
        } catch {
          return;
        }
        if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !sameSite(u.toString(), start) || ASSET.test(u.pathname) || u.search || NEVER_AUDIT.test(u.pathname)) return;
        u.hash = '';
        const key = urlKey(u.toString());
        let target = nodes.get(key);
        if (!target) {
          if (queued >= max) {
            complete = false;
            return;
          }
          target = mk(u.toString(), node.depth + 1);
          nodes.set(key, target);
          queued++;
          next.push(u.toString());
        }
        target.linkedFrom.add(urlKey(url));
      });
      $('script, style, noscript, template, svg, iframe').remove();
      const text = $('body').text().replace(/\s+/g, ' ').trim();
      // A page cut off by the size limit has no reliable word count — mark it unknown (-1) rather than "thin".
      node.words = /<\/body>/i.test(r.body) ? (text ? text.split(' ').length : 0) : -1;
    });
    frontier = next;
  }

  const list = [...nodes.values()].map(({ linkedFrom, ...n }) => ({ ...n, inlinks: linkedFrom.size }));
  const reached = new Set(nodes.keys());
  const orphans = complete
    ? sitemapUrls.filter((u) => {
        try {
          const x = new URL(u);
          return sameSite(u, start) && !x.search && !NEVER_AUDIT.test(x.pathname) && !reached.has(urlKey(u));
        } catch {
          return false;
        }
      })
    : [];

  const seg = new Map<string, { pages: number; words: number }>();
  for (const n of list) {
    if (n.status !== 200 || n.noindex) continue;
    const s = new URL(n.url).pathname.split('/').filter(Boolean)[0];
    const k = s ? `/${s}` : '/';
    const cur = seg.get(k) ?? { pages: 0, words: 0 };
    cur.pages++;
    cur.words += Math.max(0, n.words);
    seg.set(k, cur);
  }
  return {
    crawled: list.length,
    complete,
    maxDepth: Math.max(0, ...list.map((n) => n.depth)),
    nodes: list.slice(0, 60) as GraphNode[],
    orphans: orphans.slice(0, 20),
    clusters: [...seg.entries()].map(([segment, v]) => ({ segment, pages: v.pages, avgWords: Math.round(v.words / v.pages) })).sort((a, b) => b.pages - a.pages).slice(0, 8),
  };
}
