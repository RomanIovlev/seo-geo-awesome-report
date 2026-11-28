// Playwright dual-render: captures the JS-hydrated DOM + local lab metrics. Every sub-request is SSRF-checked.
import { chromium, devices, type Browser } from 'playwright-core';
import axe from 'axe-core';
import { assertPublicHost } from './net';
import type { AxeResult } from './types';

export interface RenderResult {
  url: string;
  finalUrl: string;
  status: number;
  html: string;
  loadMs: number;
  lcpMs: number | null;
  cls: number | null;
  /** Σ (long task − 50 ms) after first paint — a lab TBT estimate. */
  tbtMs: number | null;
  insecureRequests: number;
  throttled: boolean;
  axe?: AxeResult;
  error?: string;
}

/** Lighthouse "mobile" profile: ~Slow 4G + 4× CPU slowdown. */
export const MOBILE_THROTTLE = { latencyMs: 150, downKbps: 1600, upKbps: 750, cpuRate: 4 } as const;

const CANDIDATE_PATHS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

export interface BrowserHandle {
  browser: Browser;
  via: string;
}

/** Try env path → Playwright's bundled Chromium → installed Chrome / Edge. Returns null if none work. */
export async function launchBrowser(): Promise<BrowserHandle | null> {
  const args = ['--disable-dev-shm-usage', '--no-first-run'];
  const attempts: { via: string; run: () => Promise<Browser> }[] = [];
  if (process.env.CHROMIUM_PATH) {
    attempts.push({ via: 'CHROMIUM_PATH', run: () => chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args }) });
  }
  attempts.push({ via: 'playwright-chromium', run: () => chromium.launch({ args }) });
  attempts.push({ via: 'chrome', run: () => chromium.launch({ channel: 'chrome', args }) });
  attempts.push({ via: 'msedge', run: () => chromium.launch({ channel: 'msedge', args }) });
  for (const p of CANDIDATE_PATHS) {
    attempts.push({ via: p, run: () => chromium.launch({ executablePath: p, args }) });
  }
  for (const a of attempts) {
    try {
      const browser = await a.run();
      return { browser, via: a.via };
    } catch {
      /* try next */
    }
  }
  return null;
}

const OBSERVER = `
(() => {
  window.__m = { lcp: null, cls: 0, tasks: [] };
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; })
      .observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__m.cls += e.value; })
      .observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.tasks.push([e.startTime, e.duration]); })
      .observe({ type: 'longtask', buffered: true });
  } catch (e) {}
})();`;

// WCAG 2.0/2.1/2.2 A + AA (the legal baseline of EN 301 549 / the European Accessibility Act) plus axe best practices.
const AXE_RUN = `(async () => {
  const res = await window.axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    resultTypes: ['violations', 'incomplete', 'passes'],
  });
  const sel = (n) => (Array.isArray(n.target) ? n.target.flat().join(' ') : String(n.target)).slice(0, 120);
  return {
    violations: res.violations.map((v) => ({ id: v.id, impact: v.impact || 'minor', help: v.help, helpUrl: v.helpUrl, nodes: v.nodes.length, samples: v.nodes.slice(0, 3).map(sel), wcag: v.tags.some((t) => t.startsWith('wcag')) })),
    incomplete: res.incomplete.slice(0, 12).map((i) => ({ id: i.id, help: i.help, nodes: i.nodes.length })),
    passes: res.passes.length,
  };
})()`;

/** Run axe-core in the page. evaluate() is not subject to the site's Content-Security-Policy, unlike injecting a <script>. */
async function runAxe(page: import('playwright-core').Page): Promise<AxeResult | undefined> {
  try {
    await page.evaluate(axe.source);
    const done = page.evaluate(AXE_RUN) as Promise<AxeResult>;
    done.catch(() => {}); // avoid an unhandled rejection if the timeout wins the race
    return await Promise.race([done, new Promise<undefined>((r) => setTimeout(() => r(undefined), 20_000))]);
  } catch {
    return undefined;
  }
}

export async function renderPage(browser: Browser, url: string, opts: { throttle?: boolean; axe?: boolean } = {}): Promise<RenderResult> {
  const t0 = performance.now();
  const throttle = !!opts.throttle;
  const base: RenderResult = { url, finalUrl: url, status: 0, html: '', loadMs: 0, lcpMs: null, cls: null, tbtMs: null, insecureRequests: 0, throttled: false };
  const context = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: false, serviceWorkers: 'block' });
  try {
    await context.addInitScript(OBSERVER);
    let insecure = 0;
    const pageIsHttps = url.startsWith('https:');
    await context.route('**/*', async (route) => {
      const req = route.request();
      try {
        const u = new URL(req.url());
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          await assertPublicHost(u.hostname);
          if (pageIsHttps && u.protocol === 'http:' && req.resourceType() !== 'document') insecure++;
        } else if (u.protocol !== 'data:' && u.protocol !== 'blob:' && u.protocol !== 'about:') {
          return route.abort();
        }
        if (req.resourceType() === 'media') return route.abort();
        return route.continue();
      } catch {
        return route.abort();
      }
    });
    const page = await context.newPage();
    if (throttle) {
      // Chromium DevTools Protocol: same knobs as the DevTools "Slow 4G + 4× CPU" preset.
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: MOBILE_THROTTLE.latencyMs,
        downloadThroughput: (MOBILE_THROTTLE.downKbps * 1024) / 8,
        uploadThroughput: (MOBILE_THROTTLE.upKbps * 1024) / 8,
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: MOBILE_THROTTLE.cpuRate });
      base.throttled = true;
    }
    const resp = await page.goto(url, { waitUntil: 'load', timeout: throttle ? 60_000 : 25_000 });
    base.status = resp?.status() ?? 0;
    await page.waitForLoadState('networkidle', { timeout: throttle ? 6000 : 3500 }).catch(() => {});
    await page.waitForTimeout(throttle ? 1500 : 700);
    base.loadMs = Math.round(performance.now() - t0);
    base.finalUrl = page.url();
    const m = (await page.evaluate('window.__m').catch(() => null)) as { lcp: number | null; cls: number; tasks: [number, number][] } | null;
    const fcp = (await page.evaluate("(performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime || 0").catch(() => 0)) as number;
    if (m) {
      base.lcpMs = m.lcp != null ? Math.round(m.lcp) : null;
      base.cls = Math.round(m.cls * 1000) / 1000;
      base.tbtMs = Math.round(m.tasks.filter(([start]) => start >= fcp).reduce((a, [, d]) => a + Math.max(0, d - 50), 0));
    }
    base.html = await page.content();
    base.insecureRequests = insecure;
    if (opts.axe && !throttle) base.axe = await runAxe(page);
    return base;
  } catch (e: any) {
    base.error = String(e?.message || e).split('\n')[0].slice(0, 160);
    base.loadMs = Math.round(performance.now() - t0);
    return base;
  } finally {
    await context.close().catch(() => {});
  }
}
