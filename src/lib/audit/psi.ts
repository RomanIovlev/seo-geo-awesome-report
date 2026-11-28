import type { PsiResult } from './types';

/** Google PageSpeed Insights API v5 — mobile only, primary URL only. Never throws. */
export async function fetchPsi(url: string): Promise<PsiResult> {
  const key = process.env.PAGESPEED_API_KEY;
  const q = new URLSearchParams({ url, strategy: 'mobile' });
  for (const c of ['performance', 'seo', 'accessibility']) q.append('category', c);
  if (key) q.set('key', key);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 55_000);
  try {
    const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { signal: ctl.signal });
    if (!res.ok) {
      const hint = res.status === 429 ? 'PageSpeed quota exhausted — add PAGESPEED_API_KEY to .env for reliable results.' : `PageSpeed API returned HTTP ${res.status}.`;
      return { ok: false, error: hint };
    }
    const j: any = await res.json();
    const lr = j.lighthouseResult;
    if (!lr) return { ok: false, error: 'PageSpeed returned no lab data.' };
    const a = lr.audits ?? {};
    const num = (id: string) => (typeof a[id]?.numericValue === 'number' ? (a[id].numericValue as number) : undefined);
    const cat = (id: string) => (typeof lr.categories?.[id]?.score === 'number' ? Math.round(lr.categories[id].score * 100) : undefined);
    const inp = j.loadingExperience?.metrics?.INTERACTION_TO_NEXT_PAINT?.percentile;
    return {
      ok: true,
      lcpMs: num('largest-contentful-paint') != null ? Math.round(num('largest-contentful-paint')!) : undefined,
      cls: num('cumulative-layout-shift') != null ? Math.round(num('cumulative-layout-shift')! * 1000) / 1000 : undefined,
      tbtMs: num('total-blocking-time') != null ? Math.round(num('total-blocking-time')!) : undefined,
      fcpMs: num('first-contentful-paint') != null ? Math.round(num('first-contentful-paint')!) : undefined,
      inpMs: typeof inp === 'number' ? inp : undefined,
      seoScore: cat('seo'),
      accessibilityScore: cat('accessibility'),
      performanceScore: cat('performance'),
      fieldData: Boolean(j.loadingExperience?.metrics),
    };
  } catch (e: any) {
    return { ok: false, error: e?.name === 'AbortError' ? 'PageSpeed timed out.' : 'PageSpeed API unreachable.' };
  } finally {
    clearTimeout(timer);
  }
}
