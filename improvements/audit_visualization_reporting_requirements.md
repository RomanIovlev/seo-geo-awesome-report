# Audit Visualization & Reporting Requirements

## 1. Objectives & Audience Views
The visualization layer must translate raw crawl, performance, content, and GEO telemetry into clear insights for two distinct modes:
* **Overview / Executive Mode:** High-level site health, 3-pillar scores, plain-English explanations, and top prioritized fixes.
* **Technical / Developer Mode:** Full URL inventory, per-page scores, runtime/console errors, metadata inspection, and cross-page pattern rollups.

---

## 2. Information Architecture (Drill-Down Flow)
Users navigate progressively from site-wide health down to single-URL diagnostics:

1. **Level 1 — Site Summary & Pillar Scores:** Overall score (`0–100`) + 3 pillars (*Technical Health*, *On-Page Relevance*, *GEO Readiness*) with plain-English takeaways.
2. **Level 2 — Sub-Category & Issue Rollups:** Expandable pillar sub-categories and site-wide issue clusters showing *how many pages* each problem affects.
3. **Level 3 — URL Inventory & Page Inspector:** Interactive list of all discovered URLs; clicking any URL opens its dedicated page-level report.

---

## 3. Site-Wide Overview Requirements

### 3.1 Discovery & Crawl Inventory Widget
Display key counts and ratios across the site:
* **URL Counts:** Total discovered URLs, crawled URLs, indexable (`200` + canonical) URLs, redirected (`3xx`) URLs, error (`4xx`/`5xx`) URLs, and orphan URLs (`0` internal inlinks).
* **Score Distribution:** Min, median, and max page scores alongside a visual distribution bar (e.g., `Strong >= 80`, `Needs Work 50–79`, `Critical < 50`).

### 3.2 Site-Level Essentials Checklist
Compact pass/warn/fail status badges for global assets and configurations:
* HTTPS enforcement & valid certificate
* `robots.txt` availability & bot rules (search + AI crawlers)
* XML sitemap presence & URL alignment
* `/llms.txt` presence and structure
* Favicon & web manifest detection
* Global schema / organization & legal/trust signals (privacy, terms, contact)

### 3.3 Dev Console & Runtime Error Rollup
Aggregate browser/network telemetry captured during page rendering:
* **Grouped Error Signatures:** Deduplicate identical console errors, uncaught JS exceptions, and failed network requests (`4xx`/`5xx` scripts, images, fonts) with an affected-page count.
* **Scope Tagging:** Indicate whether an issue is likely **Site-Wide / Template-Level** (occurs on `>= 50%` of pages) or **Page-Specific**.

### 3.4 Cross-Page Pattern & Issue Table
Filterable list of site-wide issues sorted by severity and affected URL count:
* Fields: `Issue Title`, `Pillar / Sub-Category`, `Severity (Critical / Warning / Info)`, `Affected Pages (e.g., 5 / 8 pages)`, and `Quick Fix Guidance`.
* Clicking an issue filters the URL table to only the affected pages.

---

## 4. Per-Page Drill-Down Requirements (Page Inspector)
Clicking any URL in the inventory opens a detail view (drawer or dedicated sub-view) containing:

### 4.1 Page Header & Crawl Metadata
* Final URL, HTTP status code, redirect chain hops (if any), and canonical URL match status
* Page-specific Overall Score and 3-pillar breakdown compared against the site average
* Response time (TTFB), internal inlinks count, and outbound links count

### 4.2 On-Page, Metadata & GEO Snapshot
* **Metadata:** `<title>` (exact text + character count), `<meta name="description">` (exact text + character count), and Open Graph tags
* **Structure & Depth:** Word count, `<h1>` text/count, expandable heading hierarchy (`H1 -> H2 -> H3`), and image `alt` text coverage (`X / Y images with valid alt`)
* **GEO & Schema:** Detected JSON-LD types, answer-first section count (`X / Y sections`), and trust/attribution signals on that URL

### 4.3 Page-Specific Console, Network & Performance Logs
* **Runtime Logs:** All browser console errors/warnings and failed asset requests recorded on *this* page load (with asset URL and HTTP status)
* **Performance Metrics:** LCP, TBT/INP, CLS, and heaviest/unoptimized assets on the page

### 4.4 Prioritized Page Fix List
* Issues isolated to the selected URL, ordered by impact, showing exact failing elements (e.g., missing alt image URLs, skipped heading tags, or broken outbound links).

---

## 5. UX & Visualization Guidelines
* **Progressive Disclosure:** Default to clean summaries and plain-English descriptions; reveal raw rule IDs, console stack traces, and exact DOM/tag details on expand.
* **Interactive Filtering:** Allow filtering URLs by pillar score, status code, thin content, missing metadata, or presence of console errors.
* **Visual Clarity:** Use consistent color tokens for severity (`Pass`, `Warning`, `Critical`) and highlight whether a problem stems from a shared template or an isolated page.