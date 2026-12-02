// Shared contract between the audit pipeline (server) and the report UI (client).
// Keep this file free of Node-only imports.

/**
 * Three pillars, one question each (see improvements/site_searchability_ai_readiness_framework.md):
 *  - technical: can search and AI bots reliably access, render and trust the technical quality of the site?
 *  - onpage:    how clearly do pages signal topical relevance, depth and structure?
 *  - geo:       how easily can AI engines extract, verify and safely quote answers?
 */
export type Pillar = 'technical' | 'onpage' | 'geo';
export type Priority = 'P0' | 'P1' | 'P2';
export type RuleStatus = 'pass' | 'warn' | 'fail' | 'na';

export const PILLAR_WEIGHTS: Record<Pillar, number> = {
  technical: 0.3,
  onpage: 0.4,
  geo: 0.3,
};

export const PILLAR_META: Record<Pillar, { name: string; question: string; technical: string }> = {
  technical: {
    name: 'Technical health',
    question: 'Can search engines and AI bots reliably reach, render and trust your site?',
    technical: 'Technical Health & Crawlability',
  },
  onpage: {
    name: 'On-page relevance',
    question: 'Do your pages clearly signal what they are about, with enough depth and structure to rank?',
    technical: 'On-Page & Search Relevance',
  },
  geo: {
    name: 'AI answer readiness',
    question: 'Can ChatGPT, Perplexity, Claude and Google AI extract, verify and quote you?',
    technical: 'GEO & Answer Readiness',
  },
};

/** Sub-areas inside a pillar. A pillar score is the weighted mean of its group scores (weights sum to 1 per pillar). */
export type GroupId =
  | 'hygiene' | 'speed' | 'render'
  | 'snippet' | 'structure' | 'depth'
  | 'answers' | 'entity' | 'access';

export const GROUP_META: Record<GroupId, { pillar: Pillar; name: string; weight: number; hint: string }> = {
  hygiene: { pillar: 'technical', name: 'Crawl & index hygiene', weight: 0.35, hint: 'Canonicals, sitemap quality, Bing readiness, security headers, broken links' },
  speed: { pillar: 'technical', name: 'Speed & Core Web Vitals', weight: 0.4, hint: 'LCP, CLS, blocking time, server response, image weight' },
  render: { pillar: 'technical', name: 'Rendering & accessibility', weight: 0.25, hint: 'Content in the raw HTML, mobile setup, semantic HTML, WCAG' },
  snippet: { pillar: 'onpage', name: 'Snippet & metadata clarity', weight: 0.4, hint: 'Unique titles and descriptions, social preview tags' },
  structure: { pillar: 'onpage', name: 'Headings & page structure', weight: 0.3, hint: 'One H1, logical H2/H3 outline, meaningful image alt text' },
  depth: { pillar: 'onpage', name: 'Content depth & topics', weight: 0.3, hint: 'Substantial pages, dedicated topic pages, no orphans or thin pages' },
  answers: { pillar: 'geo', name: 'Answer extractability', weight: 0.45, hint: 'Answer-first sections, specific verifiable facts, lists and tables' },
  entity: { pillar: 'geo', name: 'Entity & structured data', weight: 0.3, hint: 'JSON-LD, who you are, official profiles, freshness' },
  access: { pillar: 'geo', name: 'AI access & business trust', weight: 0.25, hint: 'AI crawler policy, llms.txt, policies and contact details' },
};

export const GROUPS_OF: Record<Pillar, GroupId[]> = {
  technical: ['hygiene', 'speed', 'render'],
  onpage: ['snippet', 'structure', 'depth'],
  geo: ['answers', 'entity', 'access'],
};

// ---------- Collected facts ----------

export interface Hop {
  url: string;
  status: number;
}

export interface JsonLdBlock {
  types: string[];
  valid: boolean;
  error?: string;
  /** Parsed JSON (kept so the UI can show it and rules can inspect it). */
  data?: unknown;
}

export interface ImageStats {
  total: number;
  missingAlt: number;
  missingDimensions: number;
  modernFormat: number;
  firstIsLazy: boolean;
  missingAltSamples: string[];
}

export interface PageSignals {
  title: string;
  description: string;
  canonical: string;
  robotsMeta: string;
  lang: string;
  viewport: string;
  og: Record<string, string>;
  twitter: Record<string, string>;
  headings: { level: number; text: string }[];
  h1Count: number;
  landmarks: { main: boolean; article: boolean; nav: boolean; header: boolean; footer: boolean; timeTags: number };
  images: ImageStats;
  internalLinks: string[];
  externalLinkCount: number;
  jsonld: JsonLdBlock[];
  microdataTypes: string[];
  hreflang: { lang: string; href: string }[];
  socialLinks: string[];
  answerFirst: { headings: number; answered: number; questionHeadings: number };
  listsAndTables: number;
  datePublished: string;
  dateModified: string;
  isArticleLike: boolean;
  mixedContentRefs: number;
  textSample: string;
  /** `<link rel="icon">` hrefs (any variant). */
  icons: string[];
  /** `<link rel="manifest">` href (web app manifest), when declared. Absent on older snapshots. */
  manifest?: string;
  /** Addresses found in mailto: links (lower-cased, capped). */
  emails: string[];
  /** Links whose URL or text points at policy / contact pages. */
  legalLinks: { privacy: boolean; terms: boolean; contact: boolean; cookies: boolean };
  /** Cheap DOM accessibility counters (used when Lighthouse is unavailable). */
  a11y: { emptyLinks: number; emptyButtons: number; unlabeledInputs: number; zoomBlocked: boolean };
  /** Third-party video players embedded as iframes. `eager` = not lazy-loaded. */
  videoEmbeds: { total: number; eager: number; srcs: string[] };
  /** Heading → first block of text under it (for deterministic answer-first drafts). */
  sections: { level: number; heading: string; firstPara: string; words: number }[];
  /** Practitioner names with an honorific, e.g. "Dr. Jane Doe". */
  people: string[];
  /** Raw evidence for local-business / bilingual detection. */
  localHints: { places: string[]; phone: boolean; address: boolean; inPerson: boolean; nl: boolean; legalIds: boolean };
  /** Internal links that look like another language version (/nl/, ?lang=de …). */
  langLinks: string[];
  /** Alt-text QUALITY (beyond "is there an alt attribute"): filename/boilerplate, suspicious empty, duplicate spam. */
  altQuality: { total: number; meaningful: number; missing: number; filename: number; suspiciousEmpty: number; duplicate: number; samples: string[] };
  /** Captions / transcripts for video: native <video> tracks and embedded players with a text companion nearby. */
  media: { total: number; withAlternative: number };
  /** Distinct external, non-social sites linked from the main content (citations / references). */
  citations: number;
  /** Specificity of the main text: figures/dates/prices and named entities (for the quotability check). */
  facts: { mainWords: number; numbers: number; entities: number };
}

export type AxeImpact = 'critical' | 'serious' | 'moderate' | 'minor';

/** Compact axe-core result for one rendered page. */
export interface AxeResult {
  violations: { id: string; impact: AxeImpact; help: string; helpUrl: string; nodes: number; samples: string[]; wcag: boolean }[];
  /** Checks axe could not decide automatically (e.g. contrast over images) — need a human. */
  incomplete: { id: string; help: string; nodes: number }[];
  passes: number;
}

export interface PageSnapshot {
  url: string;
  finalUrl: string;
  isPrimary: boolean;
  status: number;
  hops: Hop[];
  ttfbMs: number;
  headers: Record<string, string>;
  xRobots: string;
  rawWords: number;
  renderedWords: number | null;
  /** raw / rendered, 0..1 (capped at 1). null when rendering was unavailable. */
  parity: number | null;
  signals: PageSignals | null;
  /** Where the signals came from. */
  signalSource: 'rendered' | 'raw' | 'none';
  /** axe-core run on the rendered page (absent when no browser, or the run failed / timed out). */
  axe?: AxeResult;
  error?: string;
  /** What the browser saw while loading this page: console output, failed requests, weight, lab timings (absent without a browser). */
  runtime?: PageRuntime;
}

/** One distinct console / exception message on a page load. `count` = times it fired. */
export interface RuntimeMessage {
  kind: 'error' | 'warning' | 'exception';
  text: string;
  /** Script / resource that logged it, when the browser says so. */
  source?: string;
  count: number;
}

export interface FailedRequest {
  url: string;
  /** HTTP status, or 0 when the request never completed (DNS, blocked, aborted by the page). */
  status: number;
  type: string;
  /** Browser-reported reason for status-0 failures, e.g. net::ERR_BLOCKED_BY_CLIENT. */
  reason?: string;
}

export interface PageRuntime {
  console: RuntimeMessage[];
  failed: FailedRequest[];
  /** Heaviest resources by transferred bytes (largest first, max 8). */
  heavy: { url: string; type: string; bytes: number }[];
  requests: number;
  totalBytes: number;
  /** Unthrottled lab numbers for THIS page (the report's speed section uses PageSpeed / the throttled run for the audited page). */
  perf: { lcpMs: number | null; cls: number | null; tbtMs: number | null; loadMs: number };
}

export interface SitemapInfo {
  url: string;
  status: number;
  valid: boolean;
  kind: 'urlset' | 'index' | 'invalid';
  urlCount: number;
  error?: string;
  /** Index this child was listed in. */
  parent?: string;
  /** First URL listed (urlset only) — probed to catch sitemap ↔ page contradictions. */
  sample?: string;
  /** Any <lastmod> present — Bing uses it to schedule re-crawls. */
  lastmod?: boolean;
  /** Diagnostics for sitemaps that failed: response content-type + first bytes of the body. */
  contentType?: string;
  snippet?: string;
}

/** One URL from each sitemap, fetched (not rendered) to catch sitemap ↔ page contradictions. */
export interface SitemapProbe {
  url: string;
  sitemap: string;
  status: number;
  noindex: boolean;
}

export interface LlmsQuality {
  hasTitle: boolean;
  hasSummary: boolean;
  sections: number;
  links: number;
  checkedLinks: number;
  brokenLinks: { url: string; status: number }[];
  /** Share of non-empty lines that repeat an earlier line (0..1). */
  duplicateShare: number;
  /** Placeholder / template text left in the file. */
  boilerplate: boolean;
}

export interface Discovery {
  robots: { url: string; status: number; text: string; sitemaps: string[]; valid: boolean };
  sitemaps: SitemapInfo[];
  /** URLs seen in sitemap(s) (capped). */
  sitemapUrls: string[];
  sitemapProbes?: SitemapProbe[];
  llms: { url: string; status: number; size: number; quality?: LlmsQuality };
  llmsFull: { url: string; status: number; size: number };
  /** /favicon.ico probe (only made when no <link rel="icon"> is declared). */
  favicon?: { status: number; contentType: string };
  /** Bingbot access: robots.txt + a live request with Bingbot's user-agent. Bing's index also feeds Copilot and other AI assistants. */
  bing?: { robots: 'allowed' | 'blocked'; probeStatus: number; probeBlocked: boolean };
  sampled: string[];
}

export interface A11ySummary {
  source: 'axe-core-local' | 'dom-heuristics';
  wcagTarget: string;
  /** 0–100 */
  score: number;
  counts: Record<AxeImpact, number>;
  altQuality: { total: number; meaningful: number; lowQualitySamples: string[] };
  mediaAlternatives: { embeds: number; withTranscriptOrTrack: number };
  topViolations: { id: string; impact: AxeImpact; help: string; helpUrl: string; nodeCount: number; pages: number; selectors: string[]; scoredUnder?: string }[];
  needsManualReview: { id: string; help: string; nodeCount: number }[];
  pagesChecked: number;
}

export interface GraphNode {
  url: string;
  /** Clicks from the start page. */
  depth: number;
  words: number;
  /** Distinct crawled pages linking here. */
  inlinks: number;
  status: number;
  noindex: boolean;
  /** The request needed more than one redirect hop to resolve. Absent on older snapshots. */
  redirected?: boolean;
}

/** Light internal-link crawl of raw HTML (no rendering): click depth, orphans, thin pages, topic clusters. */
export interface LinkGraph {
  crawled: number;
  /** True when the whole reachable site fit in the crawl budget — only then can "orphan" be trusted. */
  complete: boolean;
  maxDepth: number;
  nodes: GraphNode[];
  /** Sitemap URLs that no crawled page links to (only filled when `complete`). */
  orphans: string[];
  clusters: { segment: string; pages: number; avgWords: number }[];
}

export type SocialVerdict = 'ok' | 'dead' | 'unverified';
export interface SocialCheck {
  url: string;
  platform: string;
  status: number;
  verdict: SocialVerdict;
}

/** Optional numbers the user pastes from Ahrefs / Moz / Semrush. */
export interface OffsiteInput {
  dr?: number;
  referringDomains?: number;
  backlinks?: number;
  dofollowPct?: number;
}

export type BotKind = 'search' | 'training';
export type BotVerdict = 'allowed' | 'robots_blocked' | 'waf_blocked' | 'partial';

export interface BotResult {
  name: string;
  kind: BotKind;
  vendor: string;
  purpose: string;
  robots: 'allowed' | 'blocked' | 'unspecified-allowed';
  explicitInRobots: boolean;
  /** HTTP status of the live probe, null when no probe is sent for this token (robots-only tokens). */
  probeStatus: number | null;
  probeBlocked: boolean;
  verdict: BotVerdict;
}

export interface PsiResult {
  ok: boolean;
  error?: string;
  lcpMs?: number;
  cls?: number;
  tbtMs?: number;
  fcpMs?: number;
  inpMs?: number;
  seoScore?: number;
  accessibilityScore?: number;
  performanceScore?: number;
  fieldData?: boolean;
}

export interface LocalPerf {
  lcpMs: number | null;
  cls: number | null;
  loadMs: number | null;
  /** Total blocking time estimate from Long Tasks after first paint (lab, only meaningful when throttled). */
  tbtMs?: number | null;
  /** True when measured with mobile network + CPU throttling (Slow 4G, 4× CPU). */
  throttled?: boolean;
  note: string;
}

export interface LinkCheck {
  checked: number;
  broken: { url: string; status: number; from: string }[];
}

// ---------- Rules & scoring ----------

export interface CodeFix {
  label: string;
  lang: 'html' | 'json' | 'text' | 'xml';
  code: string;
  /** Where to put it, in plain words. */
  where?: string;
}

export interface RuleResult {
  id: string;
  pillar: Pillar;
  /** Sub-area inside the pillar (set from the taxonomy, so old snapshots can be re-classified). */
  group: GroupId;
  /**
   * Reachability / baseline check ("page loads", HTTPS, robots, sitemap …). Gates never ADD points — passing them only avoids a
   * penalty — so that basics every site passes cannot carry a weak site above 85.
   */
  gate: boolean;
  priority: Priority;
  /** Relative weight inside the pillar. */
  weight: number;
  /** 0..1, null when not applicable / not measured. */
  score: number | null;
  status: RuleStatus;
  /** True if this result currently triggers the hard blocker cap. */
  blocking: boolean;
  /** Plain-language name of the check. */
  title: string;
  /** Plain-language finding for this site. */
  summary: string;
  /** Plain-language reason it matters. */
  why: string;
  /** Technical evidence (what was actually measured). */
  found: string;
  /** Technical target / pass condition. */
  target: string;
  affected: string[];
  steps: string[];
  code: CodeFix[];
  /** Overall points gained if this rule is fully fixed (uncapped marginal). */
  gain: number;
  /** Same failure on 3+ pages → likely one template/root cause. */
  templateIssue: boolean;
}

/** A weak-quality signal that holds a whole pillar down, no matter how well the rest scores. */
export interface PillarCap {
  pillar: Pillar;
  cap: number;
  /** Plain-language reason (shown to the client). */
  reason: string;
  /** Pillar score before this cap. */
  from: number;
  /** Rule ids whose scores triggered the cap. */
  ruleIds: string[];
}

export interface ScoreBreakdown {
  overall: number;
  /** Overall before the hard blocker cap (pillar caps are already applied). */
  uncapped: number;
  /** Final pillar scores: group mean − gate penalty, then quality caps. */
  pillars: Record<Pillar, number | null>;
  /** Group (sub-area) scores, 0–100, null when nothing in the group could be measured. */
  groups: Record<GroupId, number | null>;
  /** Points deducted from each pillar because baseline gates failed (0 when all pass). */
  gatePenalty: Record<Pillar, number>;
  /** Quality caps that actually lowered a pillar. */
  pillarCaps: PillarCap[];
  /** Important factors that could not be measured this time and are therefore NOT in the score. */
  unmeasured?: { id: string; title: string }[];
  capped: boolean;
  capReasons: string[];
}

// ---------- AI (OpenRouter) ----------

export interface AiRewrite {
  heading: string;
  rewrittenHeading: string;
  answer: string;
  basedOn: string;
}

export interface AiResult {
  model: string;
  pageType: string;
  geoVerdict: string;
  strengths: string[];
  gaps: string[];
  rewrites: AiRewrite[];
  faq: { q: string; a: string }[];
  jsonldGraph: unknown | null;
}

export type AiState = 'ok' | 'disabled' | 'rate_limited' | 'error' | 'carried';

export interface AiStatus {
  state: AiState;
  model?: string;
  message: string;
}

// ---------- Per-page scoring ----------

/** One rule evaluated on ONE page. Passing rules keep only id + score to keep snapshots small. */
export interface PageRuleResult {
  id: string;
  /** 0..1, null = not applicable to this page. */
  score: number | null;
  summary?: string;
  found?: string;
}

export interface PageResult {
  url: string;
  finalUrl: string;
  /** Page score 0–100 from the same model as the site score (gates, groups, caps). null = page is not graded (noindex / utility / not loaded). */
  score: number | null;
  pillars: Record<Pillar, number | null>;
  groups: Record<GroupId, number | null>;
  rules: PageRuleResult[];
  /** Distinct audited / crawled pages linking to this one. */
  inlinks: number;
}

// ---------- Diff (re-audit) ----------

export interface AuditDiff {
  previousId: string;
  previousScore: number;
  previousAt: string;
  scoreDelta: number;
  fixed: { id: string; title: string }[];
  stillFailing: { id: string; title: string; gain: number }[];
  regressions: { id: string; title: string }[];
}

// ---------- Snapshot ----------

export interface Snapshot {
  version: 1;
  id: string;
  createdAt: string;
  durationMs: number;
  url: string;
  host: string;
  previousId?: string;
  discovery: Discovery;
  pages: PageSnapshot[];
  baseline: { status: number; ms: number };
  bots: BotResult[];
  psi: PsiResult | null;
  localPerf: LocalPerf | null;
  links: LinkCheck;
  rules: RuleResult[];
  score: ScoreBreakdown;
  /** Every audited page scored on its own (absent on snapshots saved before page-level scoring; rebuilt on read). */
  pageResults?: PageResult[];
  ai: AiResult | null;
  aiStatus: AiStatus;
  diff?: AuditDiff;
  /** Non-fatal problems the user should know about (e.g. no browser available). */
  notes: string[];
  isLocalBusiness: boolean;
  /**
   * `partial` = PageSpeed was unavailable, so speed numbers come from a throttled local lab run
   * and should be read as estimates.
   */
  telemetryStatus?: 'complete' | 'partial';
  /** Verification of the social profiles the site links to. */
  social?: SocialCheck[];
  graph?: LinkGraph;
  /** Accessibility summary across the audited pages (axe-core + alt quality + media). */
  a11y?: A11ySummary;
  /** Optional off-site numbers supplied by the user. */
  offsite?: OffsiteInput;
}

// ---------- Progress stream ----------

export type StepId =
  | 'discover'
  | 'fetch'
  | 'bots'
  | 'perf'
  | 'score'
  | 'ai';

export type StreamEvent =
  | { type: 'step'; step: StepId; label: string; state: 'start' | 'done' | 'skip'; detail?: string }
  | { type: 'result'; id: string }
  | { type: 'error'; message: string };
