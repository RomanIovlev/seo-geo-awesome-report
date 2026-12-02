# SEO·GEO Reporter — MVP

Paste a URL → get a 0–100 **SEO + GEO (AI-search) readiness score**, plain-English priorities, and copy-paste fixes. Re-audit to prove the fixes worked.
Implements [`seo-geo-mvp.md`](seo-geo-mvp.md) (full vision: [`geo-seo-requirements.md`](geo-seo-requirements.md)).

**Stack:** Astro 7 (SSR, Node adapter) · React islands for the interactive report · Tailwind 4 · Playwright (system Chrome/Edge) · cheerio · robots-parser · fast-xml-parser. Snapshots are JSON files in `data/snapshots/`.

## Run

```bash
npm install
npm run dev          # http://localhost:4321
npm run build && npm start   # production
```

Everything below is **optional** (`cp .env.example .env`):

| Variable | Effect when missing |
| --- | --- |
| `PAGESPEED_API_KEY` | PSI shared quota is usually exhausted → falls back to a **throttled local lab run** (Slow 4G + 4× CPU) for LCP/CLS/TBT and our own DOM accessibility checks. The report is flagged `telemetryStatus: partial` with an "estimates" banner and an *est.* tag on the Speed & Core Web Vitals group. |
| `OPENROUTER_API_KEY` | No AI section. Scoring, all fixes, generated JSON-LD / `robots.txt` / `llms.txt` still work (they are deterministic). |
| `CHROMIUM_PATH` | Auto-detects Playwright Chromium → Chrome → Edge. If none: JS-parity/local-speed checks are skipped, with a note. Or run `npx playwright install chromium`. |
| `SAMPLE_PAGES` | Extra pages rendered besides the target (default 9 → 10 pages, max 14). |
| `ALLOW_PRIVATE_HOSTS=1` | Dev only. Otherwise localhost / private IPs are blocked (SSRF guard). |

## How it works

1. **Collect** — raw fetch + mobile-emulated Playwright render of the target and up to 9 sampled URLs, picked by value (navigation, booking/offer/proof/trust pages first; member profiles, carts, logins skipped; no section may fill the sample); robots.txt, **every** child sitemap (with status / content-type / body diagnostics + one probe URL per file), llms.txt (structure + link check), favicon; live user-agent probes for the AI crawlers; internal link check; social-profile verification; security headers; PageSpeed (or the throttled local lab run).
2. **Score** — 3 pillars (Technical health 30 / On-page relevance 40 / AI answer readiness 30), ~53 pure-code rules, each with a `+points` delta. **Hard cap 40** when: target is non-2xx, target is `noindex`, ≥3 of 4 AI retrieval bots are blocked, or content is JS-only. The score never depends on AI. Rules that repeat across pages are tagged *high-leverage template fix*.
3. **Fix** — every failing rule gets plain-language steps + code built from the page's own facts. Without AI, drafts are still built from the page’s own text: per-page titles/descriptions (never cut with …), robots.txt that keeps your existing groups, answer-first rewrites, FAQPage from existing Q&A, LocalBusiness + Person JSON-LD. OpenRouter (optional) adds answer-first rewrites, FAQ and page type; any AI text containing a number not present on the page is discarded.
4. **Report** — dark by default; **Overview** (plain language, checklist by priority **or 3-step roadmap**, "n / N pages" per issue, expandable pillar sub-categories, live score simulator, "copy brief for developer") ⇄ **Technical**, a three-level drill-down (see below).
5. **Re-audit** — re-runs the same sampled URLs and diffs rule-by-rule: Fixed / Still failing / New regressions + score delta.

## Technical view: drill-down for developers (`improvements/audit_visualization_reporting_requirements.md`)

1. **Site summary** — URL inventory (discovered / crawled / indexable / redirects / errors / noindex / canonical-elsewhere / orphans, merged from sitemap + link crawl + audited pages), a dot-per-page **score distribution** (min / median / max, click a band or dot), and a 9-item **site essentials** checklist (HTTPS, indexability, robots + AI bots, sitemap, llms.txt, favicon + manifest, Organization schema, trust signals, security headers).
2. **Console & network errors** — what mobile Chrome logged on every audited page (console errors / warnings, uncaught exceptions, failed requests, page weight). Identical messages are grouped by signature, counted by affected pages and tagged **template-wide** (≥ half the pages) or **page-specific**, with a third-party flag. Self-inflicted noise (we block `<video>`/`<audio>`; `ERR_ABORTED` cancellations) is ignored.
3. **Issues across the site** — every failing check as a pattern: severity (Critical / Warning / Info), scope (site-wide / template-wide / page-specific), `x / N pages`, quick fix. *Show pages* narrows the URL table to the affected URLs.
4. **URL inventory** — filter by status, weak pillar (<80), thin content, missing metadata, console/network errors, score band, free text; sort by score / words / issues. Click a row for the **page inspector**: crawl metadata (status, redirect chain, canonical match, TTFB, inlinks / outlinks), page score and 3 pillars vs. the site average, title / description with length meters, OG tags, heading outline (skipped levels flagged), alt-text coverage, JSON-LD types, answer-first sections, trust signals, per-page console / failed requests / heaviest assets / lab metrics, and a prioritised fix list with the exact failing elements and "same issue on N other pages".

**Page scores use the same model as the site score.** `pagescore.ts` re-runs the rule engine with each page as the only audited page (gates, groups and caps included), skipping site-level rules (robots, sitemap, bots, llms.txt, entity, link graph …, `SITE_SCOPE_RULES` in `taxonomy.ts`). Speed rules (PageSpeed / throttled run) apply to the audited URL only; `noindex` and policy pages are *not graded*; a page that fails to load scores 0; a page-level hard blocker does not cap the page. Snapshots saved before this feature get page scores on read (`migrateSnapshot`); console / network data needs a re-audit.

## Deliberate deviations from the spec

- **JS-parity cap:** the spec caps at `<85%` raw/rendered parity. Cookie banners and widgets routinely cause 80–90%, so here `<85%` is a failing rule, but the **cap** triggers only on `<100 raw words vs ≥400 rendered` or `<50%` parity.
- **AI-bot cap** needs ≥3 of the 4 retrieval bots blocked (robots or WAF); fewer is a partial score.
- **JSON-LD is composed in code**, not written by the LLM; the model only picks the page type and supplies FAQ pairs that pass the number-grounding check.
- `linkinator` replaced with a small SSRF-checked internal-link checker (≤24 links).

## Added from the eroticalchemy.info benchmark
Driven by `improvements/` (tool export + two manual audits + gap spec). Fixes: empty `<urlset/>` no longer reported as invalid; all child sitemaps read (was 3); share buttons/duplicates no longer counted as social profiles; `<article>` on product pages no longer triggers the freshness rule; title/description summaries describe the whole sample; draft titles never end in “…”. New checks: sitemap diagnostics, security headers, favicon, video embeds, local business/Person schema, trust & contact signals (KvK/BTW on Dutch sites), llms.txt quality, hreflang when language links exist, optional off-site authority (DR / referring domains / dofollow %, entered by hand).

## Scoring model (framework: `improvements/site_searchability_ai_readiness_framework.md`)

The old model had a "Findability" pillar made of checks nearly every site passes (page loads, HTTPS, robots, sitemap), so it sat at 95+ and told the client nothing. The model now answers three questions and **does not pay points for passing the basics**:

```
rule score (0..1)
 → group score   = weighted mean of the group's quality rules          (gates excluded)
 → pillar base   = Σ groupWeight × groupScore                          (renormalised over groups that could be measured)
 → pillar score  = base − gate penalty                                 (gates only subtract)
 → pillar score  = min(pillar score, quality caps)                     (anti-inflation)
 → overall       = 0.30·Technical + 0.40·On-page + 0.30·GEO           → hard blocker cap 40
```

| Pillar (weight) | Group (share of pillar) | Rules |
|---|---|---|
| **Technical health & crawlability (30%)** | Crawl & index hygiene (35) | canonical, sitemap parity / errors, security headers, Bing readiness, hreflang, broken links — *gates:* status, noindex, HTTPS, robots, sitemap, redirects, other pages OK |
| | Speed & Core Web Vitals (40) | LCP, CLS, TBT/INP, TTFB, image dimensions / format / first-image, video embeds |
| | Rendering & accessibility (25) | JS parity, viewport, axe-core accessibility, landmarks, `lang` |
| **On-page & search relevance (40%)** | Snippet & metadata clarity (40) | title, description, unique titles / descriptions, Open Graph, favicon |
| | Headings & page structure (30) | H1, heading outline, image alt text quality |
| | Content depth & topics (30) | words per content page (<250 = thin), topical depth / orphans (link graph) |
| **GEO & answer readiness (30%)** | Answer extractability (45) | answer-first sections, quotability (facts / entities / sources), lists & tables |
| | Entity & structured data (30) | JSON-LD, Organization/WebSite, schema validity, local business, breadcrumbs, attribution / `sameAs`, freshness, off-site authority |
| | AI access & business trust (25) | training-bot policy, llms.txt, trust & contact signals — *gate:* AI search bots allowed |

**Gates** (`gate: true` in `taxonomy.ts`) never add points. Each pillar loses up to **40 points** (`GATE_PENALTY_MAX`) in proportion to how badly its gates fail (weighted by rule weight), so a missing sitemap hurts but a perfect one earns nothing.

**Quality caps** hold a pillar down while a core signal is broken (the report shows "Held back (would be N)"):

| Cap | Triggered when |
|---|---|
| On-page ≤ 65 | `o.description`, `o.title_unique` or `o.desc_unique` < 0.6 (≈ over 40% of pages lack a description / share a title or description) |
| On-page ≤ 70 | `g.depth` < 0.5 (most pages thin) or `o.h1` < 0.5 (broken H1 structure) |
| GEO ≤ 65 | `g.answer_first` < 0.25, `s.structured` < 0.3 (no usable schema) or `g.trust` < 0.4 |

**Site-wide aggregation:** per-page checks average over the audited page (1.5×) and every other *content* page (1×); `noindex`, policy, cart, login and member pages are not graded. Thin pages are judged on main-content words (menus and footers excluded); contact / FAQ / booking pages may be short.

Rules the tool cannot measure (no PageSpeed key, no browser, no off-site numbers) are left out and **listed on the report** under "Not in this score".

Other principles kept from calibration on real sites:

- **Speed earns little on an empty page.** LCP/CLS/TBT/TTFB weight shrinks to a quarter below ~300 words. Estimated numbers (PageSpeed down) count half as much as measured ones.
- **No double-counting of one fix.** Schema / entity / local / attribution each have a distinct failure.
- **Do not trust unproven levers.** `llms.txt` is weight 1 (and the training-bot policy 0.5): their group has only three rules, so every point of weight there is magnified; a sitemap/noindex contradiction is graded by how many URLs conflict, not binary. AI-bot access is non-linear: blocking 1 / 2 / 3+ of 4 bots scores 0.6 / 0.25 / 0.
- **Rule → group → pillar mapping lives in one file** (`src/lib/audit/taxonomy.ts`), as do the gate penalty, the caps and the 1.5× page weight. Snapshots saved under the old 4-pillar model are re-classified and re-scored on read (`migrateSnapshot` in `store.ts`), so history is comparable.
- The old SEO / GEO sub-score chips were removed; the three pillars replace them.

Rule weights (inside their group): status / noindex / https / robots / sitemap / redirects / pages_ok = 4 / 5 / 5 / 4 / 7 / 3 / 6 (gate weights only split the penalty); canonical / parity / errors = 6 / 5 / 3; JS parity / LCP / CLS / TBT = 9 / 8 / 5 / 6; title / description / H1 = 8 / 5 / 7; depth 6, topical 4; answer-first / quotability = 8 / 4; structured / entity / local / valid = 6 / 5 / 4 / 4; attribution / trust / authority = 7 / 4 / 4.

## Link graph, Bing and quotability (from `improvements/other-improvements.md`)
A raw-HTML crawl of up to 40 internal pages (no rendering) measures click depth, orphaned sitemap URLs (only judged when the whole site fits), thin pages and topic clusters; truncated pages count as *unknown*, not thin. Bing readiness checks Bingbot (robots + live request) and sitemap `<lastmod>`; an **IndexNow key file cannot be detected from outside** (its name is the secret), so it is advice only. Quotability counts figures/dates, named entities and outbound sources. **Not implemented:** unlinked brand-mention lookups (needs a search API key and would send the audited brand to a third party); only cross-platform handle consistency is reported.

## Not in MVP (v2)
Accounts, Search Console, full-site crawl, hidden-tab/accordion detection, RDFa, Microdata↔JSON-LD conflict diffing, desktop PSI, SQLite.
