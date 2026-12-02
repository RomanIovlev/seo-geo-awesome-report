// Pure scoring functions. Used by the server pipeline AND by the browser score simulator.
//
// Model (improvements/site_searchability_ai_readiness_framework.md):
//   rule score (0..1)
//     → group score   = weighted mean of the group's QUALITY rules (gates excluded)
//     → pillar base   = Σ groupWeight × groupScore   (renormalised over groups that could be measured)
//     → pillar score  = base − gate penalty          (gates only ever subtract; see GATE_PENALTY_MAX)
//     → pillar score  = min(score, quality caps)     (see PILLAR_CAPS)
//     → overall       = Σ pillarWeight × pillarScore (technical 30 · on-page 40 · GEO 30), then the hard blocker cap (40)
import { GATE_PENALTY_MAX, PILLAR_CAPS } from './taxonomy';
import { GROUPS_OF, GROUP_META, PILLAR_WEIGHTS, type GroupId, type Pillar, type PillarCap, type RuleResult, type ScoreBreakdown } from './types';

export const BLOCKER_CAP = 40;
const PILLARS = Object.keys(PILLAR_WEIGHTS) as Pillar[];
const GROUP_IDS = Object.keys(GROUP_META) as GroupId[];

/** What the scorer needs from a rule (so the browser simulator and the server share one implementation). */
type ScorableRule = Pick<RuleResult, 'id' | 'pillar' | 'group' | 'gate' | 'weight' | 'score' | 'blocking' | 'title'>;

/** Rules that are skipped for lack of DATA (a key, a browser) rather than because they do not apply — worth telling the user. */
const UNMEASURABLE = new Set(['g.authority', 'p.lcp', 'p.cls', 'p.tbt', 'p.a11y', 'p.parity']);

interface Detail {
  groups: Record<GroupId, number | null>;
  /** Pillar score after gates, before caps (0..100, unrounded). */
  raw: Record<Pillar, number | null>;
  penalty: Record<Pillar, number>;
  /** Pillar score after gates and caps. */
  pillars: Record<Pillar, number | null>;
  caps: PillarCap[];
  /** Overall before the blocker cap, unrounded. */
  overall: number;
}

function evaluate(rules: ScorableRule[], fixed: ReadonlySet<string>, applyCaps = true): Detail {
  const score = (r: ScorableRule) => (fixed.has(r.id) ? 1 : r.score);
  const byId = new Map(rules.map((r) => [r.id, score(r)]));

  const groups = {} as Record<GroupId, number | null>;
  for (const g of GROUP_IDS) {
    let earned = 0;
    let total = 0;
    for (const r of rules) {
      const s = score(r);
      if (r.group !== g || r.gate || s === null) continue;
      earned += r.weight * s;
      total += r.weight;
    }
    groups[g] = total ? (earned / total) * 100 : null;
  }

  const raw = {} as Record<Pillar, number | null>;
  const penalty = {} as Record<Pillar, number>;
  const pillars = {} as Record<Pillar, number | null>;
  const caps: PillarCap[] = [];
  let weighted = 0;
  let weightSum = 0;

  for (const p of PILLARS) {
    let gSum = 0;
    let gW = 0;
    for (const g of GROUPS_OF[p]) {
      const v = groups[g];
      if (v === null) continue;
      gSum += GROUP_META[g].weight * v;
      gW += GROUP_META[g].weight;
    }
    let lossW = 0;
    let gateW = 0;
    for (const r of rules) {
      const s = score(r);
      if (r.pillar !== p || !r.gate || s === null) continue;
      lossW += r.weight * (1 - s);
      gateW += r.weight;
    }
    penalty[p] = gateW ? (lossW / gateW) * GATE_PENALTY_MAX : 0;
    if (gW === 0) {
      raw[p] = null;
      pillars[p] = null;
      continue;
    }
    const afterGates = Math.max(0, gSum / gW - penalty[p]);
    raw[p] = afterGates;

    let value = afterGates;
    for (const def of applyCaps ? PILLAR_CAPS : []) {
      if (def.pillar !== p) continue;
      const hit = def.triggers.filter((t) => {
        const s = byId.get(t.id);
        return s != null && s < t.below;
      });
      if (!hit.length || value <= def.cap) continue;
      caps.push({ pillar: p, cap: def.cap, from: Math.round(value), reason: hit.map((t) => t.text).join('; '), ruleIds: hit.map((t) => t.id) });
      value = def.cap;
    }
    pillars[p] = value;
    weighted += PILLAR_WEIGHTS[p] * value;
    weightSum += PILLAR_WEIGHTS[p];
  }

  return { groups, raw, penalty, pillars, caps, overall: weightSum > 0 ? weighted / weightSum : 0 };
}

const round = (v: number | null) => (v === null ? null : Math.round(v));

/**
 * `fixed` lets the UI simulate "what if these rules passed". Rules that could not be measured (score null) are left out and
 * the remaining weights are renormalised, so a missing PageSpeed key does not silently count as a pass or a fail.
 */
export function computeScore(rules: ScorableRule[], fixed: ReadonlySet<string> = new Set()): ScoreBreakdown {
  const d = evaluate(rules, fixed);
  const capReasons = rules.filter((r) => r.blocking && !fixed.has(r.id)).map((r) => r.title);
  const capped = capReasons.length > 0 && d.overall > BLOCKER_CAP;
  const overall = capReasons.length > 0 ? Math.min(d.overall, BLOCKER_CAP) : d.overall;

  return {
    overall: Math.round(overall),
    uncapped: Math.round(d.overall),
    pillars: Object.fromEntries(PILLARS.map((p) => [p, round(d.pillars[p])])) as Record<Pillar, number | null>,
    groups: Object.fromEntries(GROUP_IDS.map((g) => [g, round(d.groups[g])])) as Record<GroupId, number | null>,
    gatePenalty: Object.fromEntries(PILLARS.map((p) => [p, Math.round(d.penalty[p] * 10) / 10])) as Record<Pillar, number>,
    pillarCaps: d.caps,
    unmeasured: rules.filter((r) => r.score === null && UNMEASURABLE.has(r.id)).map((r) => ({ id: r.id, title: r.title })),
    capped,
    capReasons,
  };
}

/**
 * Overall points gained by fully fixing one rule (hard blocker cap not included).
 * Two views are taken and the larger wins:
 *  - with the pillar caps — a fix that lifts a cap (e.g. adding meta descriptions) is credited with the whole jump;
 *  - without them — a fix that is held back by a cap today (e.g. a better title while descriptions are still missing) is
 *    still worth its real value once the cap is lifted, instead of showing a misleading +0.
 */
export function ruleGain(rules: ScorableRule[], id: string): number {
  const only = new Set([id]);
  const none = new Set<string>();
  const capped = evaluate(rules, only).overall - evaluate(rules, none).overall;
  const open = evaluate(rules, only, false).overall - evaluate(rules, none, false).overall;
  return round1(Math.max(capped, open));
}

/** Unrounded overall points gained if all of `ids` were fixed together (caps included). */
export function combinedGain(rules: ScorableRule[], ids: string[]): number {
  return round1(evaluate(rules, new Set(ids)).overall - evaluate(rules, new Set()).overall);
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export type Grade = { label: string; tone: 'good' | 'ok' | 'warn' | 'bad'; blurb: string };

export function gradeFor(score: number): Grade {
  if (score >= 90) return { label: 'Excellent', tone: 'good', blurb: 'Search engines and AI assistants can find, read and quote this site.' };
  if (score >= 75) return { label: 'Good', tone: 'ok', blurb: 'Solid foundation — a few fixes will make it stand out.' };
  if (score >= 50) return { label: 'Needs work', tone: 'warn', blurb: 'Visitors can use it, but search and AI tools are missing important signals.' };
  return { label: 'Poor', tone: 'bad', blurb: 'Serious problems are holding this site back in search and AI answers.' };
}
