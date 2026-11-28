# Site Searchability & AI Readiness Framework

## Overview
Rather than inflating scores with basic "site is online" checks, this framework evaluates how well a website performs across three core questions:

1. **Technical Health & Crawlability (30%)** — *Can search and AI bots reliably access, render, and trust the technical quality of the site?*
2. **On-Page & Search Relevance (40%)** — *How clearly do pages signal topical relevance, depth, and structure for relevant business search queries?*
3. **GEO & Answer Readiness (30%)** — *How easily can AI engines extract, verify, and safely quote answers from the site?*

---

## Combined Score & Weighting Formula

### Overall Score (`0–100`)
$$\text{Overall Score} = 0.30 \times S_{\text{Technical}} + 0.40 \times S_{\text{OnPage}} + 0.30 \times S_{\text{GEO}}$$

### Anti-Inflation Rules (Preventing "False 90s")
* **Gate, Don't Inflate:** Basic reachability checks (`c.status`, `c.https`, `c.robots`, `c.sitemap`, `g.bots_search`) act as baseline hygiene. Passing them prevents penalties rather than carrying a poor site above 85.
* **Sub-Metric Caps:** Within each pillar, weak quality signals cap the pillar score:
  * If >40% of pages lack meta descriptions or have duplicate titles/descriptions, cap **On-Page** at `65`.
  * If average body depth is thin (`g.depth < 0.5`) or H1 structure is broken, cap **On-Page** at `70`.
  * If `g.answer_first < 0.25` or core schema/trust signals are missing, cap **GEO** at `65`.
* **Site-Wide Aggregation:** Weight the homepage (`1.5x`) alongside core content pages, while still penalizing orphan or thin indexed URLs.

---

## Pillar Breakdown & Metric Mapping

### 1. Technical Health & Crawlability (`30%`)
Evaluates site engineering, crawl/index cleanliness, speed, and rendering health—independent of keywords or AI quoting.

* **Crawl & Index Hygiene (35% of pillar)**
  * `c.status` — HTTP 200 status codes without 4xx/5xx errors
  * `c.redirects` — Clean redirect chains and canonical consistency
  * `c.https` — Valid HTTPS enforcement
  * `c.robots` & `c.sitemap` — Valid `robots.txt` and accurate XML sitemap
  * `g.bots_search` — Search engine crawler access
  * `o.links` — Zero broken internal/external links and clean anchor paths
* **Performance & Core Web Vitals (40% of pillar)**
  * `p.cwv` — LCP, TBT/INP, and CLS thresholds
  * `p.ttfb` — Server response time (Time to First Byte)
  * `p.assets` — Image sizing, modern formats, and render-blocking assets
* **Rendering, Semantics & Accessibility (25% of pillar)**
  * `g.ssr` — Server-rendered HTML parity vs. client-only JS
  * `c.html` / `o.html` — Valid semantic HTML structure
  * `a.axe` — Accessibility compliance (contrast, form labels, landmarks, ARIA)

---

### 2. On-Page & Search Relevance (`40%`)
Evaluates how clearly pages communicate their topic, depth, and structure to rank for relevant business searches.

* **Snippet & Metadata Clarity (40% of pillar)**
  * `o.title` — Unique, descriptive `<title>` tags within optimal length
  * `o.description` — Unique, non-truncated meta descriptions present across pages
  * `s.og` — Complete Open Graph / social preview tags (not copy-pasted boilerplate)
  * *Uniqueness check:* Penalize identical strings reused across title, description, OG tags, and body copy.
* **Heading & Information Architecture (30% of pillar)**
  * `o.headings` — Single clear `<h1>` per page and logical `H1 -> H2 -> H3` hierarchy
  * `o.links` (internal structure) — No orphan pages; clear internal linking between core service/topic pages
  * `o.images` — Descriptive image `alt` text (penalizing filenames, missing alts, or repetitive stuffing)
* **Content Depth & Topical Substance (30% of pillar)**
  * `g.depth` — Substantive word count and topical coverage per indexed page (penalizing thin <250-word pages)
  * *Optional expansion:* Target keyword coverage and search intent alignment per landing page

---

### 3. GEO & Answer Readiness (`30%`)
Evaluates how easily generative AI engines can parse, trust, and cite the site in answers.

* **Answer Extractability & Quotability (45% of pillar)**
  * `g.answer_first` — Concise, direct answer summaries immediately following headings
  * `g.quotability` — Specific, verifiable facts, numbers, definitions, and structured lists/tables
* **Entity & Structured Data Clarity (30% of pillar)**
  * `s.jsonld` — Valid JSON-LD schema (`Organization`, `LocalBusiness`, `Service`, `FAQPage`, `Article`)
  * `g.attribution` — Author/organization attribution and `sameAs` links to authoritative external profiles
  * `g.freshness` — Clear publication or last-updated dates where relevant
* **AI Crawler Access & Business Trust (25% of pillar)**
  * `g.bots_ai` — Explicit access for AI search/citation crawlers
  * `g.llms_txt` — Presence and quality of `/llms.txt`
  * `g.trust` — Verifiable business identity (domain-matched email, address/phone, privacy policy, terms, registration details)

---

## Summary Table

| Pillar | Weight | Core Question Answered | Primary Report Rules Included |
| :--- | :---: | :--- | :--- |
| **1. Technical Health & Crawlability** | **30%** | Can bots load, render, and trust the technical foundation? | `c.status`, `c.redirects`, `c.https`, `c.robots`, `c.sitemap`, `g.bots_search`, `o.links`, `p.cwv`, `p.ttfb`, `p.assets`, `g.ssr`, `a.axe` |
| **2. On-Page & Search Relevance** | **40%** | How clearly do pages match and rank for relevant business queries? | `o.title`, `o.description`, `s.og`, `o.headings`, `o.images`, `o.links` (orphans), `g.depth` |
| **3. GEO & Answer Readiness** | **30%** | Will AI understand, trust, and quote the site's content? | `g.answer_first`, `g.quotability`, `s.jsonld`, `g.attribution`, `g.freshness`, `g.bots_ai`, `g.llms_txt`, `g.trust` |