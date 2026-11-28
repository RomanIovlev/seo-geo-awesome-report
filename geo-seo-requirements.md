# `geo-seo-requirements.md` — Full-Scale SEO + GEO Website Validator

## 1. Product Vision
`seo-geo-reporter` is a full-stack web application that accepts a website URL, discovers and samples representative routes across the entire site, runs deterministic technical SEO + GEO checks alongside live performance and AI-bot probes, synthesizes developer-ready code patches via LLM, and tracks re-audit progress until the site reaches a `95–100` readiness score.

Unlike partial online checkers or standalone HTML/W3C validators, it correlates cross-page contradictions, groups template bugs by root cause, outputs copy-paste code/config patches, and mathematically ties every fix to an estimated score gain.

---

## 2. End-to-End 4-Step Pipeline

### Step 1: Collect Raw Facts (100% Deterministic)
Store a raw JSON snapshot per scan before scoring or calling AI.
* **Hybrid URL Discovery & Stratified Sampling:**
  * Parse `robots.txt` (`Sitemap:` directives and user-agent rules).
  * Recursively parse `/sitemap.xml`, `/sitemap_index.xml`, and `/llms.txt` / `/llms-full.txt`.
  * Run a bounded internal-link BFS crawl (same-origin, respecting SSRF IP guardrails and depth/count caps) to catch orphan/non-sitemap routes.
  * Select a stratified sample of **20–25 representative URLs** (Homepage, core landing/service pages, category/collection templates, article/product/doc detail templates, plus any flagged sitemap anomalies) or allow a full-site crawl mode.
* **Playwright Dual-Render Capture:**
  * Fetch raw initial HTTP HTML + response headers/redirect chain (`0` hops ideal; flag `>1` hop or loops) AND post-JS hydrated DOM.
  * Compute **Raw HTML vs. Hydrated DOM Parity** (`raw_html_word_count / rendered_dom_word_count`) and detect critical text, links, prices, specs, or headings hidden behind client-side JS or collapsed tabs/accordions.
* **AI Bot & Edge/WAF Probes:**
  * Evaluate `robots.txt` rules AND send real HTTP probes with user-agents (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Google-Extended`, `ClaudeBot`, `Claude-SearchBot`, `Applebot-Extended`, `GPTBot`) to catch CDN/WAF `403`/`429` or JS challenge blocks.
* **Unified Markup & Link Extraction:**
  * Extract `<head>` metadata, canonicals, `hreflang` pairs, heading hierarchy (`H1–H6`), semantic HTML5 landmarks (`<main>`, `<article>`, `<nav>`, `<header>`, `<footer>`, `<time datetime>`), `<img>` attributes (`alt`, `width`/`height`, `WebP`/`AVIF`, eager/lazy LCP loading), and broken internal/external links (`linkinator`).
  * Extract and normalize **all** structured data formats: **JSON-LD (`application/ld+json`)**, **Microdata (`itemscope`/`itemprop`)**, **RDFa (`vocab`/`typeof`/`property`)**, **OpenGraph (`og:*`)**, and **Twitter/X Cards**.
* **Performance & Core Web Vitals:**
  * Query **Google PageSpeed Insights API v5** (mobile + desktop) for field CrUX and lab metrics (**LCP**, **INP/TBT**, **CLS**, accessibility, and render-blocking diagnostics) across key templates.
* **Optional Authenticated Ground Truth:**
  * Optional OAuth connector for **Google Search Console API** (real indexing coverage, canonical selection, and AI Overviews/AI Mode impressions) when the user verifies domain ownership.

---

### Step 2: Process, Score & Synthesize
#### 2A. Deterministic Rule, Conflict & Scoring Engine (Pure Code)
Score **four pillars** (`0–100` each) and compute the weighted **Overall Readiness Score**:

$$\text{Score}_{\text{overall}} = 0.30\,S_{\text{crawl}} + 0.25\,S_{\text{perf}} + 0.25\,S_{\text{onpage}} + 0.20\,S_{\text{geo}}$$

| Pillar (Weight) | Core Checks & Pass Targets |
| :--- | :--- |
| **Crawl & Index (`30%`)** | HTTP `200` rate, redirect chains (`<=1` hop), valid `robots.txt`, no unintended `noindex`, self-consistent canonicals, sitemap XML validity & sitemap-vs-indexable parity, HTTPS/no mixed content, reciprocal `hreflang` + `x-default`, soft-404 detection. |
| **Performance & UX (`25%`)** | **LCP** `<= 2.5s`, **INP** `<= 200ms` (or TBT proxy), **CLS** `<= 0.1`, raw HTML content parity `>= 85%`, image dimensions/modern formats/LCP non-lazy loading, mobile viewport readiness. |
| **On-Page & Schema (`25%`)** | Unique `<title>` (`30–60` chars), meta description (`70–155` chars), OpenGraph consistency, single `<h1>` + logical heading tree, semantic landmarks, `alt` coverage, broken-link check, valid JSON-LD / Microdata / RDFa with zero cross-format conflicts. |
| **GEO / AI Citation (`20%`)** | Search/citation AI bot access (`OAI-SearchBot`, `PerplexityBot`, `Google-Extended`, `Claude-SearchBot`) vs. training bot clarity (`GPTBot`, `ClaudeBot`), visible + schema freshness dates (`datePublished`/`dateModified`), author/org attribution (`@id`, `sameAs`), answer-first section structure, lists/tables, and optional `/llms.txt`. |

* **Hard Blocker Caps:** Cap `Score_overall <= 40` if the homepage/target URL returns `4xx`/`5xx`, has `noindex` or `robots.txt` disallow blocking search/AI retrieval bots, or hides primary body copy behind client-side JS (`raw_html_word_count < 100` when `rendered_dom_word_count >= 400`).
* **Cross-Signal Conflict Detection:** Automatically flag `noindex`/disallowed URLs inside `sitemap.xml`, canonicals pointing to redirects/404s, Microdata vs. JSON-LD property mismatches, and duplicate titles/descriptions across templates.
* **Template Deduplication & Exact Point Deltas:** Group identical template failures into one root cause and compute the exact `+points` gain each rule fix adds to its pillar and overall score.

#### 2B. AI Semantic & Code-Patch Generator (OpenRouter)
* Send only compact, sanitized page extracts + failed deterministic rules (never full raw HTML dumps) to **OpenRouter API** (`response_format` strict JSON schema).
* Support `:free` model fallbacks / `openrouter/free` with request pacing and a configurable paid model fallback for high-volume reliability.
* Generate:
  1. Semantic GEO evaluation (passage extractability, entity clarity, missing Q&A coverage).
  2. Valid, copy-paste **JSON-LD `@graph`** (`Organization`/`LocalBusiness`, `WebSite`, `BreadcrumbList`, `Article`/`Product`/`Service`/`FAQPage`) while preserving valid existing Microdata/RDFa unless broken/conflicting.
  3. Clean `robots.txt` and `/llms.txt` drafts.
  4. Grounded **answer-first heading/copy rewrites** derived strictly from verified page facts (zero hallucinated stats, prices, or dates).

---

### Step 3: Visualize Numbers & Interactive Action Roadmap
* **Executive Dashboard:** Overall `0–100` gauge (with active Blocker Cap alert banner), 4 pillar bars, Sitemap-vs-Crawl discrepancy summary, and an **AI Bot Access Matrix** (`Allowed` vs. `robots.txt Blocked` vs. `WAF Blocked`).
* **Interactive Score Simulator & Priority Roadmap:** Fixes sorted by Priority (`P0 Blocker`, `P1 High`, `P2 Medium`) and `+pts` gain; checking off fixes simulates the projected score climbing toward `95–100`.
* **Developer Fix Drawer:** Affected URLs, current vs. target values, copy-paste code patches, and the deterministic pass assertion.
* **Dynamic External Verification Checklist:** Tailored post-audit actions for **Google Search Console** (AI Overviews/AI Mode impressions, sitemap submission, URL inspection), **Bing Webmaster Tools / IndexNow**, **Cloudflare AI Crawl Control**, **Google Rich Results Test**, and **Google Business Profile** (auto-enabled when local address/phone/`LocalBusiness` signals exist).

---

### Step 4: Re-Audit Verification Loop
Persist scan snapshots (PostgreSQL/SQLite) so clicking **Re-Audit** after deploying fixes re-runs deterministic checks, compares assertions (`Fixed`, `Remaining`, `New Regression`), and displays real score progression (`e.g., 52 -> 94`).

---

## 3. Technical Stack & Security Guardrails
* **Stack:** Next.js (App Router) + TypeScript, Node.js worker queue, PostgreSQL/SQLite, `playwright`, `cheerio`, `robots-parser`, `fast-xml-parser`, `linkinator`, `schema-dts`, Google PageSpeed Insights API v5, and OpenRouter API.
* **Guardrails:** SSRF private/loopback IP blocking before every fetch, bounded crawl concurrency/timeouts, strict JSON schema validation on all LLM outputs, and zero secret/PII leakage to external LLM providers.