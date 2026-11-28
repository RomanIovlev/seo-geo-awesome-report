// Accessibility scoring from local axe-core results. Pure: no browser, no network.
import type { A11ySummary, AxeImpact, AxeResult, PageSnapshot } from './types';

/**
 * Impact-weighted deductions, with a per-rule node cap so one repeated card cannot zero out the page.
 * Kept in one object so the model can be calibrated against real audits.
 */
export const A11Y_MODEL = {
  base: { critical: 15, serious: 10, moderate: 5, minor: 2 } as Record<AxeImpact, number>,
  perNode: { critical: 2, serious: 1.5, moderate: 1, minor: 0.5 } as Record<AxeImpact, number>,
  nodeCap: 5,
  /** Rules that only appear under axe's "best-practice" tag are advice, not WCAG failures: they count for this share. */
  bestPracticeShare: 0.5,
  /**
   * Defects another rule already scores (rule id → the check that owns it). They stay in the report — they are real
   * accessibility problems — but are not deducted twice.
   */
  owners: {
    'image-alt': 'Image descriptions',
    'page-has-heading-one': 'Main heading (H1)',
    'heading-order': 'Heading outline',
    'landmark-one-main': 'HTML sections',
    'html-has-lang': 'Page language',
    'html-lang-valid': 'Page language',
    'document-title': 'Page title',
  } as Record<string, string>,
};

export const WCAG_TARGET = 'WCAG 2.2 AA';

/** 0–100 for one page. */
export function axeScore(a: AxeResult): number {
  let penalty = 0;
  for (const v of a.violations) {
    if (A11Y_MODEL.owners[v.id]) continue;
    const share = v.wcag ? 1 : A11Y_MODEL.bestPracticeShare;
    penalty += share * (A11Y_MODEL.base[v.impact] + A11Y_MODEL.perNode[v.impact] * Math.min(A11Y_MODEL.nodeCap, v.nodes));
  }
  return Math.max(0, Math.round(100 - penalty));
}

/** Captions / transcripts for the page's videos: 0–100, or null when there is no video to judge. */
export function mediaRate(p: PageSnapshot): number | null {
  const m = p.signals?.media;
  return m && m.total > 0 ? Math.round((m.withAlternative / m.total) * 100) : null;
}

/**
 * Final page score: axe leads. Media text alternatives add 15% — but only when the page has media, so a page without
 * video is not given free points.
 */
export function pageA11yScore(p: PageSnapshot): number | null {
  if (!p.axe) return null;
  const axe = axeScore(p.axe);
  const media = mediaRate(p);
  return media === null ? axe : Math.round(0.85 * axe + 0.15 * media);
}

/** Cross-page report block (also drives the Technical view). */
export function summarizeA11y(pages: PageSnapshot[]): A11ySummary | undefined {
  const rendered = pages.filter((p) => p.axe && p.status >= 200 && p.status < 300);
  if (!rendered.length) return undefined;
  const counts: Record<AxeImpact, number> = { critical: 0, serious: 0, moderate: 0, minor: 0 };
  const byRule = new Map<string, A11ySummary['topViolations'][number]>();
  const review = new Map<string, { id: string; help: string; nodeCount: number }>();
  let wsum = 0;
  let ssum = 0;
  for (const p of rendered) {
    const w = p.isPrimary ? 3 : 1;
    wsum += w;
    ssum += w * (pageA11yScore(p) ?? 0);
    for (const v of p.axe!.violations) {
      counts[v.impact]++;
      const cur = byRule.get(v.id) ?? { id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, nodeCount: 0, pages: 0, selectors: [], scoredUnder: A11Y_MODEL.owners[v.id] };
      cur.nodeCount += v.nodes;
      cur.pages++;
      for (const s of v.samples) if (cur.selectors.length < 3 && !cur.selectors.includes(s)) cur.selectors.push(s);
      byRule.set(v.id, cur);
    }
    for (const i of p.axe!.incomplete) {
      const cur = review.get(i.id) ?? { id: i.id, help: i.help, nodeCount: 0 };
      cur.nodeCount += i.nodes;
      review.set(i.id, cur);
    }
  }
  const order: Record<AxeImpact, number> = { critical: 0, serious: 1, moderate: 2, minor: 3 };
  const alt = pages.reduce((a, p) => ({ total: a.total + (p.signals?.altQuality.total ?? 0), meaningful: a.meaningful + (p.signals?.altQuality.meaningful ?? 0), s: [...a.s, ...(p.signals?.altQuality.samples ?? [])] }), { total: 0, meaningful: 0, s: [] as string[] });
  const media = pages.reduce((a, p) => ({ embeds: a.embeds + (p.signals?.media.total ?? 0), ok: a.ok + (p.signals?.media.withAlternative ?? 0) }), { embeds: 0, ok: 0 });
  return {
    source: 'axe-core-local',
    wcagTarget: WCAG_TARGET,
    score: Math.round(ssum / wsum),
    counts,
    altQuality: { total: alt.total, meaningful: alt.meaningful, lowQualitySamples: [...new Set(alt.s)].slice(0, 6) },
    mediaAlternatives: { embeds: media.embeds, withTranscriptOrTrack: media.ok },
    topViolations: [...byRule.values()].sort((a, b) => order[a.impact] - order[b.impact] || b.nodeCount - a.nodeCount).slice(0, 8),
    needsManualReview: [...review.values()].sort((a, b) => b.nodeCount - a.nodeCount).slice(0, 5),
    pagesChecked: rendered.length,
  };
}
