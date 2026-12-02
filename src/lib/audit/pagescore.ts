// Scores every audited page on its own with the SAME rules and model as the site score (groups, gates, caps),
// so a page score means exactly what the site score means. Server-side (uses the rule engine).
import { RULES, contentPages, type Ctx, type Ev } from './rules';
import { computeScore } from './scoring';
import { SITE_SCOPE_RULES } from './taxonomy';
import { urlKey } from './net';
import type { PageResult, PageSnapshot, Snapshot } from './types';

const lc = (s: string) => s.trim().toLowerCase();
const NONE: Ev = { score: null, summary: '', found: '' };

/** How many distinct audited / crawled pages link to `page` (graph crawl preferred: it saw more of the site). */
function inlinksOf(ctx: Ctx, page: PageSnapshot): number {
  const key = urlKey(page.finalUrl);
  const node = ctx.graph?.nodes.find((n) => urlKey(n.url) === key);
  if (node) return node.inlinks;
  return ctx.pages.filter((p) => p !== page && p.signals?.internalLinks.some((l) => urlKey(l) === key)).length;
}

function countBy(pages: PageSnapshot[], pick: (p: PageSnapshot) => string | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of pages) {
    const v = pick(p);
    if (v) m.set(lc(v), (m.get(lc(v)) ?? 0) + 1);
  }
  return m;
}

/** Duplicate title / description check: page-scoped, but it needs to see the other pages. */
function uniqueness(kind: 'title' | 'description', page: PageSnapshot, counts: Map<string, number>): Ev {
  const text = (kind === 'title' ? page.signals?.title : page.signals?.description) ?? '';
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (!text || total < 2) return NONE;
  const n = counts.get(lc(text)) ?? 1;
  return n > 1
    ? { score: 0, summary: `This page shares its ${kind} with ${n - 1} other audited page(s).`, found: `“${text.slice(0, 120)}” used on ${n} pages` }
    : { score: 1, summary: `Unique ${kind}.`, found: 'Unique' };
}

export function scorePages(ctx: Ctx): PageResult[] {
  const titles = countBy(ctx.pages, (p) => p.signals?.title);
  const descs = countBy(ctx.pages, (p) => p.signals?.description);

  return ctx.pages.map((page) => {
    // The page is evaluated as if it were the only one audited. Speed numbers (PageSpeed / throttled run) exist only for the audited page.
    const pctx: Ctx = {
      ...ctx,
      primary: page,
      pages: [page],
      isHome: new URL(page.finalUrl).pathname.replace(/\/+$/, '') === '',
      psi: page.isPrimary ? ctx.psi : null,
      localPerf: page.isPrimary ? ctx.localPerf : null,
      insecureRequests: page.isPrimary ? ctx.insecureRequests : 0,
    };
    const graded = contentPages(pctx).length > 0;

    const results = RULES.map((def) => {
      let ev: Ev = NONE;
      if (graded && !SITE_SCOPE_RULES.has(def.id)) {
        if (def.id === 'o.title_unique') ev = uniqueness('title', page, titles);
        else if (def.id === 'o.desc_unique') ev = uniqueness('description', page, descs);
        else {
          try {
            ev = def.evaluate(pctx);
          } catch {
            ev = NONE;
          }
        }
      }
      return { def, ev };
    });

    const sc = computeScore(
      results.map(({ def, ev }) => ({
        id: def.id, pillar: def.pillar, group: def.group, gate: def.gate, title: def.title,
        weight: ev.weight ?? def.weight,
        score: ev.score,
        // A hard blocker on one page is that page's problem: it must not cap the whole page the way it caps the site.
        blocking: false,
      })),
    );
    const failed = page.status < 200 || page.status >= 300;
    const hasScore = Object.values(sc.pillars).some((v) => v !== null);

    return {
      url: page.url,
      finalUrl: page.finalUrl,
      // A page that failed to load scores 0; noindex / utility pages are simply not graded.
      score: failed ? 0 : graded && hasScore ? sc.overall : null,
      pillars: failed ? { technical: 0, onpage: 0, geo: 0 } : sc.pillars,
      groups: sc.groups,
      inlinks: inlinksOf(ctx, page),
      rules: results
        .filter(({ ev }) => ev.score !== null)
        .map(({ def, ev }) => {
          const score = Math.round((ev.score as number) * 100) / 100;
          return score >= 0.99 ? { id: def.id, score } : { id: def.id, score, summary: ev.summary.slice(0, 280), found: ev.found.slice(0, 280) };
        }),
    };
  });
}

/** Rebuild what a Ctx needs from a stored snapshot (scores pages of snapshots saved before page-level scoring existed). */
export function ctxFromSnapshot(s: Snapshot): Ctx {
  const primary = s.pages[0];
  return {
    url: primary.finalUrl,
    origin: new URL(s.url).origin,
    isHome: new URL(primary.finalUrl).pathname.replace(/\/+$/, '') === '',
    primary,
    pages: s.pages,
    discovery: s.discovery,
    bots: s.bots,
    baseline: s.baseline,
    psi: s.psi,
    localPerf: s.localPerf,
    links: s.links,
    insecureRequests: 0,
    social: s.social ?? [],
    offsite: s.offsite,
    graph: s.graph,
  };
}
