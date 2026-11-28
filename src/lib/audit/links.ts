import { pool, safeFetch, urlKey } from './net';
import type { LinkCheck } from './types';

/** Check internal links (bounded). `known` = urlKey → status already learned from page fetches. */
export async function checkLinks(
  links: { url: string; from: string }[],
  known: Map<string, number>,
  max = 24,
): Promise<LinkCheck> {
  const seen = new Set<string>();
  const todo: { url: string; from: string }[] = [];
  const broken: LinkCheck['broken'] = [];
  let checked = 0;

  for (const l of links) {
    const k = urlKey(l.url);
    if (seen.has(k)) continue;
    seen.add(k);
    const st = known.get(k);
    if (st !== undefined) {
      checked++;
      if (st === 404 || st === 410 || st >= 500) broken.push({ url: l.url, status: st, from: l.from });
      continue;
    }
    if (todo.length < max) todo.push(l);
  }

  await pool(todo, 6, async (l) => {
    let r = await safeFetch(l.url, { method: 'HEAD', timeoutMs: 8000, maxRedirects: 5 });
    if (r.status === 405 || r.status === 501 || r.status === 403 || r.status === 400 || r.status === 0) {
      r = await safeFetch(l.url, { method: 'GET', readBody: false, timeoutMs: 8000, maxRedirects: 5 });
    }
    // Timeouts say nothing about the link being dead.
    if (r.status === 0 && /timed out/i.test(r.error || '')) return;
    checked++;
    if (r.status === 404 || r.status === 410 || r.status >= 500 || (r.status === 0 && r.error)) {
      broken.push({ url: l.url, status: r.status, from: l.from });
    }
  });

  return { checked, broken: broken.slice(0, 20) };
}
