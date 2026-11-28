# `seo-geo-mvp.md` — Lean MVP Specification (Hypothesis Validation)

## 1. MVP Goal
Validate—within a fast, low-cost build—that web developers can enter a URL, get an accurate **SEO + GEO score** with **copy-paste code fixes**, apply those fixes, and re-scan to reach **95–100**.

### Explicit Scope Cuts (Deferred to v2)
* No user accounts, OAuth, or Google Search Console integration (single-user / local SQLite or JSON file storage).
* No full-site 1,000-page crawls—cap each audit to **1 target URL + up to 5 sampled internal/sitemap URLs** (6 pages max per scan).
* No RDFa/Microformats parsers—support **JSON-LD + basic Microdata detection + OpenGraph**.
* Single-device (Mobile) **PageSpeed Insights API** call on the primary target URL only.

---

## 2. MVP 3-Step Workflow

### Step 1: Collect (Node.js + TypeScript)
Given `targetUrl`:
1. **Discovery (`fast-xml-parser` + `robots-parser` + `cheerio`):**
   * Fetch `/robots.txt` and `/sitemap.xml` (1 level of `<sitemapindex>` if present) + check `/llms.txt`.
   * Pick up to **5 additional URLs** (mix of sitemap URLs and homepage internal links).
2. **Fetch & Diff (`playwright`):**
   * On the primary URL (and lightweight HTTP fetch or Playwright on the 5 sample URLs), capture HTTP status, redirect hops, headers, raw HTML text, and JS-rendered DOM text.
   * Send 3 lightweight `HEAD`/`GET` user-agent probes on the primary URL (`OAI-SearchBot`, `PerplexityBot`, `GPTBot`) to detect `robots.txt` vs. WAF `403` blocks.
3. **Extract Signals (`cheerio` + `linkinator`):**
   * `<title>`, `<meta name="description">`, `<link rel="canonical">`, `<meta name="robots">`, OpenGraph tags, `<h1>–<h3>`, `<main>`/`<article>` landmarks, `<img>` `alt` counts, internal link statuses, JSON-LD blocks, and `[itemscope]` Microdata presence.
4. **Performance (Google PageSpeed Insights API v5):**
   * Fetch Mobile LCP, TBT/INP, CLS, and Lighthouse SEO/Accessibility scores for `targetUrl`.

---

### Step 2: Score & Generate Fixes (Deterministic Code + OpenRouter Free Tier)
1. **Deterministic Scoring (`0–100`):**
   * `Crawl & Index (30%)` + `Performance & JS Parity (25%)` + `On-Page & Schema (25%)` + `GEO & AI Bot Access (20%)`.
   * Apply **Hard Blocker Cap (`<= 40`)** if `targetUrl` is non-`200`, `noindex`, blocks search/AI retrieval bots, or has `< 85%` raw-HTML vs. rendered-DOM text parity.
   * Flag top cross-signal conflicts (`noindex` or `404` URL in `sitemap.xml`, canonical mismatch, missing/invalid JSON-LD).
   * Attach exact **`+points` recovery delta** to every failed rule.
2. **OpenRouter Fix & GEO Synthesis:**
   * Send compact extracted JSON (`< 3,000` tokens) to OpenRouter (`openrouter/free` with `:free` fallback list and `response_format` JSON schema).
   * Output:
     * Top prioritized fix list (`P0`, `P1`, `P2`) with exact score impact.
     * Copy-paste **JSON-LD `@graph`** (`Organization` + `WebSite` + `BreadcrumbList` + page type) grounded strictly in page text.
     * Copy-paste **`robots.txt`** & **`/llms.txt`** snippets.
     * 2–3 **answer-first H2 section rewrites** based strictly on existing page facts.

---

## 3. Step 3: MVP UI & Re-Audit Verification
* **Single-Page Report View (Next.js / React + Tailwind):**
  1. **Header Score Card:** Overall `0–100` score, active Blocker Cap badge (if triggered), 4 pillar bars, and AI Bot Access status badges.
  2. **Interactive Fix Checklist:** Sorted by `+points` gain; checking boxes previews the projected score (`Current -> Projected`).
  3. **Expandable Fix Cards:** Shows affected URLs, issue explanation, one-click **Copy Code** button for JSON-LD / meta / `robots.txt`, and pass condition.
  4. **Static External Next-Steps Box:** Links + checklist for Google Search Console, Bing Webmaster Tools, Rich Results Test, and Google Business Profile.
  5. **"Re-Audit URL" Button:** Re-runs Step 1 + Step 2A on the same URL, diffs against the saved JSON snapshot, and highlights **`Fixed (✅)`**, **`Still Failing (⚠️)`**, and the **Score Delta**.

---

## 4. MVP Build Checklist for Coding Agent
- [ ] Initialize Next.js (TypeScript) app with `/api/audit` and `/api/reaudit` routes + SQLite/JSON snapshot store.
- [ ] Implement SSRF-safe URL normalizer and discovery helper (`robots.txt` + `sitemap.xml` + top 5 internal links).
- [ ] Implement Playwright raw-vs-rendered collector, Cheerio markup/schema extractor, AI user-agent probe, and PSI API client.
- [ ] Implement deterministic scorer with Hard Blocker Cap and per-rule `+points` delta calculation.
- [ ] Implement OpenRouter client with strict JSON schema output and graceful fallback if free rate limits (`429`) occur (report still renders all deterministic fixes even if LLM is rate-limited).
- [ ] Build the single-page dashboard with interactive score simulator, copy-paste code blocks, and before/after re-audit diff.