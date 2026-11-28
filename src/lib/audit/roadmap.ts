// Turns the flat list of failing rules into a 3-step execution plan: what to do on day 1, in week 1, and over weeks 2–4.
// Pure + client-safe (used by the report UI and the "copy brief" export).
import { computeScore } from './scoring';
import type { RuleResult } from './types';

export type TierId = 1 | 2 | 3;

export const TIERS: { id: TierId; title: string; when: string; blurb: string }[] = [
  { id: 1, title: 'Quick technical & hygiene wins', when: 'Day 1', blurb: 'Settings and one-line fixes — no redesign, no new content.' },
  { id: 2, title: 'Entity, schema & AI-answer structure', when: 'Week 1', blurb: 'Tell search engines and AI who you are, and make every section quotable.' },
  { id: 3, title: 'Architecture, speed & authority', when: 'Weeks 2–4', blurb: 'Bigger work: page structure, performance and links from other sites.' },
];

const TIER_OF: Record<string, TierId> = {};
const assign = (tier: TierId, ids: string[]) => ids.forEach((id) => (TIER_OF[id] = tier));
assign(1, [
  'c.bing_ready', 'c.status', 'c.redirects', 'c.https', 'c.robots', 'c.noindex', 'c.canonical', 'c.sitemap', 'c.sitemap_parity', 'c.sitemap_errors', 'c.pages_ok', 'c.security_headers',
  'p.viewport', 'p.img_lcp', 'o.title', 'o.title_unique', 'o.description', 'o.desc_unique', 'o.og', 'o.favicon', 'o.h1', 'o.lang', 'o.alt', 'o.links', 'o.landmarks',
  'g.bots_search', 'g.bots_policy', 'g.llms',
]);
assign(2, ['c.hreflang', 'o.headings', 's.structured', 's.entity', 's.local', 's.breadcrumb', 's.valid', 'g.answer_first', 'g.structure', 'g.freshness', 'g.attribution', 'g.trust', 'g.quotability']);
assign(3, ['p.parity', 'p.lcp', 'p.cls', 'p.tbt', 'p.ttfb', 'p.img_dims', 'p.img_format', 'p.embeds', 'p.a11y', 'g.depth', 'g.authority', 'o.topical']);

export const tierOf = (id: string): TierId => TIER_OF[id] ?? 2;

export interface RoadmapTier {
  id: TierId;
  title: string;
  when: string;
  blurb: string;
  items: RuleResult[];
  /** Score if everything up to and including this tier is done (starts from the current score). */
  scoreAfter: number;
  /** Points this tier adds on its own. */
  gain: number;
}

export function buildRoadmap(rules: RuleResult[]): RoadmapTier[] {
  const todo = rules.filter((r) => r.status === 'fail' || r.status === 'warn');
  const done = new Set<string>();
  let prev = computeScore(rules).overall;
  return TIERS.map((t) => {
    const items = todo.filter((r) => tierOf(r.id) === t.id).sort((a, b) => b.gain - a.gain);
    for (const r of items) done.add(r.id);
    const scoreAfter = computeScore(rules, done).overall;
    const gain = scoreAfter - prev;
    prev = scoreAfter;
    return { ...t, items, scoreAfter, gain };
  });
}
