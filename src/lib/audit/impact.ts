// Ranks failing checks by what they are worth (points), not by their static priority label, and finds the natural cut-off
// between the few fixes that matter and the long tail. Pure + client-safe.
import { combinedGain } from './scoring';
import type { RuleResult } from './types';

/** A fix worth less than this is "polish": it never makes the headline list. */
export const MIN_WORTH = 0.5;
/** The headline list never grows beyond this many items. */
export const MAX_TOP = 10;

export interface ImpactSplit {
  /** Hard blockers (they cap the whole score at 40) — always first, whatever they are worth. */
  blockers: RuleResult[];
  /** The few fixes that carry most of the available points. */
  top: RuleResult[];
  /** Everything else, still ranked. */
  rest: RuleResult[];
  /** Points gained if every item in `top` / `rest` were fixed together (not the sum of the parts: caps and pillar mixes interact). */
  topGain: number;
  restGain: number;
}

/**
 * Walk the list from the biggest win down and stop at the first of:
 *  - `MAX_TOP` items,
 *  - an item worth less than `MIN_WORTH`,
 *  - a cliff: from the 4th item on, an item worth less than half of the one before it
 *    (3 fixes at +3–4 followed by seven at +0.1–0.5 → show 3).
 */
export function splitByImpact(todo: RuleResult[], all: RuleResult[]): ImpactSplit {
  const blockers = todo.filter((r) => r.priority === 'P0').sort((a, b) => b.gain - a.gain);
  const ranked = todo.filter((r) => r.priority !== 'P0').sort((a, b) => b.gain - a.gain || a.title.localeCompare(b.title));
  let cut = 0;
  for (let i = 0; i < Math.min(MAX_TOP, ranked.length); i++) {
    const g = ranked[i].gain;
    if (g < MIN_WORTH) break;
    if (i >= 3 && g < ranked[i - 1].gain * 0.5) break;
    cut = i + 1;
  }
  const top = ranked.slice(0, cut);
  const rest = ranked.slice(cut);
  const together = (list: RuleResult[]) => (list.length ? combinedGain(all, list.map((r) => r.id)) : 0);
  return { blockers, top, rest, topGain: together(top), restGain: together(rest) };
}
