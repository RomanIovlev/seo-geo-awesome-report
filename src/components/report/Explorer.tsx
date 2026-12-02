// The drill-down for technical readers: Level 1 site summary → Level 2 issue rollups → Level 3 URL inventory + page inspector.
import { useCallback, useMemo, useState } from 'react';
import { applyFilters, buildEssentials, buildInventory, buildPatterns, buildRows, NO_FILTERS, type Pattern, type PageRow, type UrlFilters } from '../../lib/audit/pages';
import type { Snapshot } from '../../lib/audit/types';
import { Inspector } from './Inspector';
import { EssentialsCard, InventoryCard, PatternsSection, RuntimeSection } from './Summary';
import { UrlTable } from './UrlTable';
import { Section } from './ui';

export function Explorer({ snapshot, onOpenRule }: { snapshot: Snapshot; onOpenRule: (id: string) => void }) {
  const rows = useMemo(() => buildRows(snapshot), [snapshot]);
  const inv = useMemo(() => buildInventory(snapshot, rows), [snapshot, rows]);
  const patterns = useMemo(() => buildPatterns(snapshot, rows), [snapshot, rows]);
  const essentials = useMemo(() => buildEssentials(snapshot), [snapshot]);
  const [filters, setFilters] = useState<UrlFilters>(NO_FILTERS);
  const [selected, setSelected] = useState<string | null>(null);

  const scrollToUrls = () => requestAnimationFrame(() => document.getElementById('urls')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const showPages = useCallback((p: Pattern) => {
    setSelected(null);
    setFilters({ ...NO_FILTERS, pattern: { id: p.id, title: p.rule.title, urls: p.urls } });
    scrollToUrls();
  }, []);
  const setBand = useCallback((band: 'strong' | 'needs' | 'critical') => {
    setFilters({ ...NO_FILTERS, band });
    scrollToUrls();
  }, []);

  const open = useCallback((url: string) => setSelected(url), []);
  const row = rows.find((r) => r.finalUrl === selected) ?? null;
  const order = useMemo(() => { const list = applyFilters(rows, filters); return list.length ? list : rows; }, [rows, filters]);
  const at = row ? Math.max(0, order.findIndex((r) => r.finalUrl === row.finalUrl)) : 0;
  const step = useCallback((dir: -1 | 1) => {
    if (!order.length) return;
    const i = order.findIndex((r) => r.finalUrl === selected);
    setSelected(order[(Math.max(0, i) + dir + order.length) % order.length].finalUrl);
  }, [order, selected]);
  const openRuleFromInspector = useCallback((id: string) => {
    setSelected(null);
    onOpenRule(id);
  }, [onOpenRule]);

  return (
    <>
      <Section id="summary" title="Site summary" hint="Start here: how much of the site search engines can use, how pages score against each other, and the global files every crawler checks first.">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <InventoryCard s={snapshot} rows={rows} inv={inv} setBand={setBand} onOpen={open} />
          <EssentialsCard items={essentials} onOpenRule={onOpenRule} />
        </div>
      </Section>
      <RuntimeSection s={snapshot} onOpen={open} />
      <PatternsSection patterns={patterns} onShowPages={showPages} onOpenRule={onOpenRule} />
      <UrlTable rows={rows} filters={filters} setFilters={setFilters} onOpen={(r: PageRow) => open(r.finalUrl)} />
      {row && (
        <Inspector row={row} rows={rows} s={snapshot} patterns={patterns} position={{ index: at, total: order.length }} onClose={() => setSelected(null)} onStep={step} onShowPages={showPages} onOpenRule={openRuleFromInspector} />
      )}
    </>
  );
}
