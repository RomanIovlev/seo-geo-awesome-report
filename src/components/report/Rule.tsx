import type { RuleResult } from '../../lib/audit/types';
import { PILLAR_META } from '../../lib/audit/types';
import { Check } from './icons';
import { CodeBlock, PRIORITY_CHIP, PRIORITY_LABEL } from './ui';

const shortUrl = (u: string) => {
  try {
    const x = new URL(u);
    return x.host + (x.pathname === '/' ? '' : x.pathname) + x.search;
  } catch {
    return u;
  }
};

/** Full developer-facing detail for one rule. */
export function RuleDetail({ rule }: { rule: RuleResult }) {
  const needsFix = rule.status === 'fail' || rule.status === 'warn';
  return (
    <div className="space-y-4 border-t border-line bg-surface2/50 p-4 sm:p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <div className="eyebrow mb-1">What we found</div>
          <p className="text-sm leading-relaxed">{rule.summary}</p>
          <p className="mono mt-2 break-words rounded-lg bg-surface3 px-2.5 py-2 text-[12px] leading-relaxed text-muted">{rule.found}</p>
        </div>
        <div>
          <div className="eyebrow mb-1">Why it matters</div>
          <p className="text-sm leading-relaxed text-muted">{rule.why}</p>
          <div className="eyebrow mb-1 mt-3">Pass condition</div>
          <p className="mono flex items-start gap-2 text-[12px] leading-relaxed text-muted">
            <Check size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--good-ink)' }} /> {rule.target}
          </p>
        </div>
      </div>

      {rule.templateIssue && (
        <div className="chip chip-accent !h-auto !whitespace-normal rounded-lg px-3 py-2 text-[12.5px] font-medium">
          High-leverage template fix — the same problem is on {rule.affected.length} pages, so it is likely one template or layout file to change, not {rule.affected.length} separate edits (worth +{rule.gain < 0.1 ? '<0.1' : rule.gain} pts).
        </div>
      )}

      {needsFix && rule.steps.length > 0 && (
        <div>
          <div className="eyebrow mb-1.5">How to fix</div>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed marker:text-subtle">
            {rule.steps.map((s, i) => <li key={i}>{s}</li>)}
          </ol>
        </div>
      )}

      {needsFix && rule.code.length > 0 && (
        <div className="space-y-3">
          {rule.code.map((c, i) => <CodeBlock key={i} label={c.label} where={c.where} code={c.code} lang={c.lang} />)}
        </div>
      )}

      {rule.affected.length > 0 && (
        <details className="group">
          <summary className="eyebrow inline-flex cursor-pointer items-center gap-1 hover:text-ink">Affected URLs ({rule.affected.length})</summary>
          <ul className="mono mt-2 space-y-1 text-[12px] text-muted">
            {rule.affected.map((u) => (
              <li key={u} className="truncate"><a className="hover:text-accent hover:underline" href={u} target="_blank" rel="noreferrer noopener">{shortUrl(u)}</a></li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function RuleMeta({ rule }: { rule: RuleResult }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className={'chip ' + PRIORITY_CHIP[rule.priority]}>{rule.priority} · {PRIORITY_LABEL[rule.priority]}</span>
      <span className="chip chip-neutral">{PILLAR_META[rule.pillar].name}</span>
    </div>
  );
}
