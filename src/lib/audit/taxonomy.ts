// Where every rule lives in the scoring model: pillar → group, and whether it is a baseline "gate".
// Pure data, client-safe. Source of truth for the model: improvements/site_searchability_ai_readiness_framework.md
import type { GroupId, Pillar } from './types';

export interface RuleClass {
  pillar: Pillar;
  group: GroupId;
  /** Gates only subtract when they fail; passing them earns nothing. */
  gate?: true;
}

const T = (group: GroupId, gate?: true): RuleClass => ({ pillar: 'technical', group, ...(gate && { gate }) });
const O = (group: GroupId): RuleClass => ({ pillar: 'onpage', group });
const G = (group: GroupId, gate?: true): RuleClass => ({ pillar: 'geo', group, ...(gate && { gate }) });

export const RULE_TAXONOMY: Record<string, RuleClass> = {
  // ---- Technical health & crawlability ----
  'c.status': T('hygiene', true),
  'c.noindex': T('hygiene', true),
  'c.https': T('hygiene', true),
  'c.robots': T('hygiene', true),
  'c.sitemap': T('hygiene', true),
  'c.redirects': T('hygiene', true),
  'c.pages_ok': T('hygiene', true),
  'c.canonical': T('hygiene'),
  'c.sitemap_parity': T('hygiene'),
  'c.sitemap_errors': T('hygiene'),
  'c.security_headers': T('hygiene'),
  'c.bing_ready': T('hygiene'),
  'c.hreflang': T('hygiene'),
  'o.links': T('hygiene'),
  'p.lcp': T('speed'),
  'p.cls': T('speed'),
  'p.tbt': T('speed'),
  'p.ttfb': T('speed'),
  'p.img_dims': T('speed'),
  'p.img_lcp': T('speed'),
  'p.img_format': T('speed'),
  'p.embeds': T('speed'),
  'p.parity': T('render'),
  'p.viewport': T('render'),
  'p.a11y': T('render'),
  'o.landmarks': T('render'),
  'o.lang': T('render'),

  // ---- On-page & search relevance ----
  'o.title': O('snippet'),
  'o.title_unique': O('snippet'),
  'o.description': O('snippet'),
  'o.desc_unique': O('snippet'),
  'o.og': O('snippet'),
  'o.favicon': O('snippet'),
  'o.h1': O('structure'),
  'o.headings': O('structure'),
  'o.alt': O('structure'),
  'g.depth': O('depth'),
  'o.topical': O('depth'),

  // ---- GEO & answer readiness ----
  'g.answer_first': G('answers'),
  'g.quotability': G('answers'),
  'g.structure': G('answers'),
  's.structured': G('entity'),
  's.entity': G('entity'),
  's.valid': G('entity'),
  's.local': G('entity'),
  's.breadcrumb': G('entity'),
  'g.attribution': G('entity'),
  'g.freshness': G('entity'),
  'g.authority': G('entity'),
  'g.bots_search': G('access', true),
  'g.bots_policy': G('access'),
  'g.llms': G('access'),
  'g.trust': G('access'),
};

/** Max points a pillar can lose when every one of its gates fails completely. */
export const GATE_PENALTY_MAX = 40;

/** Primary (audited) page counts this much in per-page averages; every other content page counts 1. */
export const PRIMARY_PAGE_WEIGHT = 1.5;

export interface CapDef {
  pillar: Pillar;
  cap: number;
  /** Rules to look at: a rule scoring below `below` (0..1) triggers the cap and `text` is shown to the client. */
  triggers: { id: string; below: number; text: string }[];
}

/**
 * Anti-inflation caps. A pillar cannot read "healthy" while one of its core quality signals is clearly broken,
 * however many easy checks pass around it.
 */
export const PILLAR_CAPS: CapDef[] = [
  {
    pillar: 'onpage', cap: 65,
    triggers: [
      { id: 'o.description', below: 0.6, text: 'over 40% of pages have no usable meta description' },
      { id: 'o.title_unique', below: 0.6, text: 'over 40% of pages share a title' },
      { id: 'o.desc_unique', below: 0.6, text: 'over 40% of pages share a description' },
    ],
  },
  {
    pillar: 'onpage', cap: 70,
    triggers: [
      { id: 'g.depth', below: 0.5, text: 'most pages are too thin to rank' },
      { id: 'o.h1', below: 0.5, text: 'the main heading (H1) structure is broken' },
    ],
  },
  {
    pillar: 'geo', cap: 65,
    triggers: [
      { id: 'g.answer_first', below: 0.25, text: 'almost no section opens with a direct answer' },
      { id: 's.structured', below: 0.3, text: 'there is no usable structured data (schema)' },
      { id: 'g.trust', below: 0.4, text: 'core trust signals (policies, contact details) are missing' },
    ],
  },
];

/**
 * Rules that describe the SITE (robots, sitemap, bots, entity …) rather than one page. They are not re-evaluated per page:
 * a page score reflects what is true of that URL, so pages are comparable and the differences between them are real.
 * `o.title_unique` / `o.desc_unique` are page-scoped but need the other pages, so pagescore.ts fills them in itself.
 */
export const SITE_SCOPE_RULES: ReadonlySet<string> = new Set([
  'c.robots', 'c.sitemap', 'c.sitemap_parity', 'c.sitemap_errors', 'c.security_headers', 'c.bing_ready', 'c.pages_ok',
  'o.links', 'o.topical', 'o.favicon', 's.entity', 's.local', 'g.bots_search', 'g.bots_policy', 'g.llms', 'g.attribution', 'g.authority',
]);
