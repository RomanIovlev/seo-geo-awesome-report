// SSRF-safe networking: every hop (including redirects and browser sub-requests) is validated.
import dns from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';
import type { Hop } from './types';

export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
export const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

const allowPrivate = () => process.env.ALLOW_PRIVATE_HOSTS === '1' || process.env.ALLOW_PRIVATE_HOSTS === 'true';

export class UnsafeUrlError extends Error {}

/** Parse + normalise user input into an http(s) URL. Throws UnsafeUrlError on garbage. */
export function normalizeUrl(input: string): URL {
  let s = (input || '').trim();
  if (!s) throw new UnsafeUrlError('Please enter a URL.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new UnsafeUrlError('That does not look like a valid URL.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UnsafeUrlError('Only http(s) URLs can be audited.');
  if (u.username || u.password) throw new UnsafeUrlError('URLs with credentials are not allowed.');
  if (!u.hostname.includes('.') && !net.isIP(u.hostname) && !allowPrivate()) {
    throw new UnsafeUrlError('Please enter a public website address (e.g. example.com).');
  }
  u.hash = '';
  return u;
}

function isPrivateIPv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIP(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  const l = ip.toLowerCase();
  if (l === '::1' || l === '::') return true;
  const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIPv4(mapped[1]);
  return l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe8') || l.startsWith('fe9') || l.startsWith('fea') || l.startsWith('feb') || l.startsWith('ff');
}

const hostCache = new Map<string, Promise<void>>();

/** Throws UnsafeUrlError if the host resolves to a private/loopback/link-local address. */
export function assertPublicHost(hostname: string): Promise<void> {
  if (allowPrivate()) return Promise.resolve();
  const host = hostname.replace(/^\[|\]$/g, '');
  let p = hostCache.get(host);
  if (!p) {
    p = (async () => {
      if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
        throw new UnsafeUrlError('Private or local addresses cannot be audited.');
      }
      if (net.isIP(host)) {
        if (isPrivateIP(host)) throw new UnsafeUrlError('Private or local addresses cannot be audited.');
        return;
      }
      let addrs: { address: string }[];
      try {
        addrs = await dns.lookup(host, { all: true });
      } catch {
        throw new UnsafeUrlError(`Could not resolve ${host}. Is the address correct?`);
      }
      if (!addrs.length || addrs.some((a) => isPrivateIP(a.address))) {
        throw new UnsafeUrlError('Private or local addresses cannot be audited.');
      }
    })();
    hostCache.set(host, p);
    p.catch(() => hostCache.delete(host));
    setTimeout(() => hostCache.delete(host), 5 * 60_000).unref?.();
  }
  return p;
}

export interface FetchOpts {
  method?: 'GET' | 'HEAD';
  ua?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  accept?: string;
  readBody?: boolean;
}

export interface FetchResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  hops: Hop[];
  headers: Record<string, string>;
  body: string;
  ttfbMs: number;
  totalMs: number;
  error?: string;
}

/** fetch with manual redirects, SSRF validation on every hop, size + time caps. Never throws. */
export async function safeFetch(startUrl: string, opts: FetchOpts = {}): Promise<FetchResult> {
  const {
    method = 'GET',
    ua = BROWSER_UA,
    timeoutMs = 12_000,
    maxBytes = 3_000_000,
    maxRedirects = 8,
    accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    readBody = method === 'GET',
  } = opts;

  const t0 = performance.now();
  const hops: Hop[] = [];
  let url = startUrl;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    for (let i = 0; i <= maxRedirects; i++) {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UnsafeUrlError('Redirected to a non-http URL.');
      await assertPublicHost(u.hostname);
      const tReq = performance.now();
      const res = await fetch(url, {
        method,
        redirect: 'manual',
        signal: ctl.signal,
        headers: { 'user-agent': ua, accept, 'accept-language': 'en', 'accept-encoding': 'gzip, deflate, br' },
      });
      const ttfb = performance.now() - tReq;
      hops.push({ url, status: res.status });
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        res.body?.cancel().catch(() => {});
        if (i === maxRedirects) {
          return fail(url, hops, t0, 'Too many redirects (possible loop).', res.status);
        }
        const next = new URL(loc, url).toString();
        if (hops.some((h) => h.url === next)) {
          return fail(url, hops, t0, 'Redirect loop detected.', res.status);
        }
        url = next;
        continue;
      }
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k] = v));
      let body = '';
      if (readBody && res.body) {
        body = await readLimited(res, maxBytes);
      } else {
        res.body?.cancel().catch(() => {});
      }
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        finalUrl: url,
        hops,
        headers,
        body,
        ttfbMs: Math.round(ttfb),
        totalMs: Math.round(performance.now() - t0),
      };
    }
    return fail(url, hops, t0, 'Too many redirects.');
  } catch (e: any) {
    if (e instanceof UnsafeUrlError) return fail(url, hops, t0, e.message);
    const msg = e?.name === 'AbortError' ? 'Timed out' : e?.cause?.code || e?.message || 'Network error';
    return fail(url, hops, t0, String(msg));
  } finally {
    clearTimeout(timer);
  }
}

function fail(url: string, hops: Hop[], t0: number, error: string, status = 0): FetchResult {
  return { ok: false, status, finalUrl: url, hops, headers: {}, body: '', ttfbMs: 0, totalMs: Math.round(performance.now() - t0), error };
}

async function readLimited(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    chunks.push(value);
    if (size > maxBytes) {
      reader.cancel().catch(() => {});
      break;
    }
  }
  let buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  // .xml.gz sitemaps arrive as raw gzip bytes (not Content-Encoding).
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      buf = zlib.gunzipSync(buf, { maxOutputLength: maxBytes * 4 });
    } catch {
      /* keep raw */
    }
  }
  return buf.toString('utf8');
}

/** Run async tasks with limited concurrency, preserving order. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

export function sameSite(a: string, b: string): boolean {
  try {
    const x = new URL(a).hostname.replace(/^www\./, '');
    const y = new URL(b).hostname.replace(/^www\./, '');
    return x === y;
  } catch {
    return false;
  }
}

/** Canonical comparison key: ignore hash, trailing slash, www., default ports, scheme. */
export function urlKey(u: string): string {
  try {
    const x = new URL(u);
    const path = x.pathname.replace(/\/+$/, '') || '/';
    return `${x.hostname.replace(/^www\./, '')}${path}${x.search}`;
  } catch {
    return u;
  }
}
