// Minimal JSON-file snapshot store (single user / local). Swap for SQLite in v2.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { computeScore, ruleGain } from './scoring';
import { RULE_TAXONOMY } from './taxonomy';
import { ctxFromSnapshot, scorePages } from './pagescore';
import type { Snapshot } from './types';

const DIR = path.resolve(process.cwd(), 'data', 'snapshots');
const ID_RE = /^[a-z0-9]{6,32}$/;

export const isValidId = (id: string) => ID_RE.test(id);
export const newId = () => Date.now().toString(36) + randomBytes(3).toString('hex');

/**
 * Snapshots saved under the old 4-pillar model (crawl / perf / onpage / geo) are re-classified into the 3-pillar model and
 * re-scored on read, so every stored report shows the same formula. The per-rule scores themselves are kept as measured.
 */
export function migrateSnapshot(s: Snapshot): Snapshot {
  if (!(s.score?.groups && s.rules.every((r) => r.group))) {
    s.rules = s.rules.filter((r) => RULE_TAXONOMY[r.id]).map((r) => {
      const c = RULE_TAXONOMY[r.id];
      return { ...r, pillar: c.pillar, group: c.group, gate: !!c.gate };
    });
    s.score = computeScore(s.rules);
  }
  for (const r of s.rules) r.gain = r.status === 'warn' || r.status === 'fail' ? ruleGain(s.rules, r.id) : 0;
  if (!s.pageResults && s.pages.length) {
    try {
      s.pageResults = scorePages(ctxFromSnapshot(s));
    } catch {
      /* the page-level view is optional */
    }
  }
  return s;
}

export async function saveSnapshot(s: Snapshot): Promise<void> {
  await fs.mkdir(DIR, { recursive: true });
  await fs.writeFile(path.join(DIR, `${s.id}.json`), JSON.stringify(s));
}

export async function loadSnapshot(id: string): Promise<Snapshot | null> {
  if (!isValidId(id)) return null;
  try {
    return migrateSnapshot(JSON.parse(await fs.readFile(path.join(DIR, `${id}.json`), 'utf8')) as Snapshot);
  } catch {
    return null;
  }
}

export interface HistoryItem {
  id: string;
  url: string;
  host: string;
  score: number;
  createdAt: string;
  previousId?: string;
}

export async function listHistory(limit = 8): Promise<HistoryItem[]> {
  try {
    const files = (await fs.readdir(DIR)).filter((f) => f.endsWith('.json'));
    const items: HistoryItem[] = [];
    for (const f of files) {
      try {
        const s = migrateSnapshot(JSON.parse(await fs.readFile(path.join(DIR, f), 'utf8')) as Snapshot);
        items.push({ id: s.id, url: s.url, host: s.host, score: s.score.overall, createdAt: s.createdAt, previousId: s.previousId });
      } catch {
        /* skip corrupt */
      }
    }
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  } catch {
    return [];
  }
}
