// Optional AI synthesis through OpenRouter. The report is complete without it:
// deterministic scoring + generated code never depend on this module.
import { buildJsonLd, siteName } from './fixes';
import type { Ctx } from './rules';
import type { AiResult, AiStatus, RuleResult } from './types';

const DEFAULT_MODELS = ['openrouter/free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'];
const PAGE_TYPES = ['WebPage', 'AboutPage', 'ContactPage', 'CollectionPage', 'FAQPage', 'Article', 'BlogPosting'];

const SCHEMA = {
  name: 'geo_synthesis',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['pageType', 'geoVerdict', 'strengths', 'gaps', 'rewrites', 'faq'],
    properties: {
      pageType: { type: 'string', enum: PAGE_TYPES },
      geoVerdict: { type: 'string', description: '1-2 plain sentences: how well can an AI assistant extract and cite this page?' },
      strengths: { type: 'array', maxItems: 3, items: { type: 'string' } },
      gaps: { type: 'array', maxItems: 3, items: { type: 'string' } },
      rewrites: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['heading', 'rewrittenHeading', 'answer', 'basedOn'],
          properties: {
            heading: { type: 'string', description: 'Existing heading text from the page' },
            rewrittenHeading: { type: 'string', description: 'Question-style or clearer heading' },
            answer: { type: 'string', description: '30-60 word answer-first opening paragraph using only page facts' },
            basedOn: { type: 'string', description: 'Short quote from the page that supports the answer' },
          },
        },
      },
      faq: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['q', 'a'],
          properties: { q: { type: 'string' }, a: { type: 'string' } },
        },
      },
    },
  },
};

const scrub = (s: string) =>
  s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[phone]');

const numbersIn = (s: string) => new Set((s.match(/\d[\d.,]*/g) || []).map((n) => n.replace(/[.,]+$/, '')));

export function aiConfigured(): boolean {
  return !!process.env.OPENROUTER_API_KEY;
}

export async function synthesize(c: Ctx, rules: RuleResult[]): Promise<{ ai: AiResult | null; status: AiStatus }> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    return { ai: null, status: { state: 'disabled', message: 'AI suggestions are off. Every fix still includes drafts built from your own page text (titles, descriptions, answer-first rewrites, FAQ and schema). Add OPENROUTER_API_KEY to .env for AI-written variants.' } };
  }
  const s = c.primary.signals;
  if (!s) return { ai: null, status: { state: 'error', message: 'No page content available for AI synthesis.' } };

  const models = (process.env.OPENROUTER_MODELS || '').split(',').map((x) => x.trim()).filter(Boolean);
  const modelList = models.length ? models : DEFAULT_MODELS;

  const failed = rules.filter((r) => r.status === 'fail' || r.status === 'warn').slice(0, 8).map((r) => ({ id: r.id, issue: r.summary.slice(0, 140) }));
  const sourceText = scrub(s.textSample);
  const payload = {
    url: c.primary.finalUrl,
    site: siteName(c),
    title: s.title,
    description: s.description,
    h1: s.headings.find((h) => h.level === 1)?.text,
    headings: s.headings.filter((h) => h.level >= 2 && h.level <= 3).slice(0, 14).map((h) => h.text),
    existingSchemaTypes: [...new Set(s.jsonld.flatMap((b) => b.types))],
    visibleText: sourceText,
    failedChecks: failed,
  };
  const body = JSON.stringify(payload);

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45_000);
  try {
    const res = await fetch((process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1') + '/chat/completions', {
      method: 'POST',
      signal: ctl.signal,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-title': 'SEO GEO Reporter' },
      body: JSON.stringify({
        model: modelList[0],
        models: modelList.slice(0, 3),
        temperature: 0.2,
        max_tokens: 1400,
        response_format: { type: 'json_schema', json_schema: SCHEMA },
        messages: [
          {
            role: 'system',
            content:
              'You are an SEO and Generative-Engine-Optimisation analyst. Use ONLY facts present in the provided page data. ' +
              'Never invent numbers, prices, dates, names, awards, locations or claims. If the data is too thin, return fewer items (empty arrays are fine). ' +
              'Rewrites must open with the direct answer, in plain language, and reuse the page’s own wording. Reply with JSON only.',
          },
          { role: 'user', content: body },
        ],
      }),
    });
    if (res.status === 429) return { ai: null, status: { state: 'rate_limited', message: 'The free AI tier is rate-limited right now. Everything else in the report is complete — re-audit later for AI suggestions.' } };
    if (!res.ok) return { ai: null, status: { state: 'error', message: `AI provider returned HTTP ${res.status}. Report is complete without it.` } };
    const j: any = await res.json();
    const content: string = j.choices?.[0]?.message?.content ?? '';
    const model: string = j.model || modelList[0];
    const parsed = parseJson(content);
    const ai = validate(parsed, sourceText + ' ' + s.description + ' ' + s.title, model);
    if (!ai) return { ai: null, status: { state: 'error', message: 'The AI answer did not match the expected format, so it was discarded.' } };
    ai.jsonldGraph = composeGraph(c, ai);
    return { ai, status: { state: 'ok', model, message: `Generated with ${model}. Content is checked against your page text; treat it as a draft.` } };
  } catch (e: any) {
    return { ai: null, status: { state: 'error', message: e?.name === 'AbortError' ? 'AI request timed out. Report is complete without it.' : 'AI provider unreachable. Report is complete without it.' } };
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text: string): any {
  const t = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(t);
  } catch {
    const m = t.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** Strict shape check + hallucination guard: drop any item that contains a number not present in the page. */
function validate(x: any, source: string, model: string): AiResult | null {
  if (!x || typeof x !== 'object') return null;
  const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const known = numbersIn(source);
  const grounded = (...texts: string[]) => [...numbersIn(texts.join(' '))].every((n) => known.has(n) || n.length < 2);
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);

  const rewrites = arr(x.rewrites)
    .map((r: any) => ({ heading: str(r?.heading, 160), rewrittenHeading: str(r?.rewrittenHeading, 160), answer: str(r?.answer, 500), basedOn: str(r?.basedOn, 200) }))
    .filter((r) => r.rewrittenHeading && r.answer && grounded(r.answer, r.rewrittenHeading))
    .slice(0, 3);
  const faq = arr(x.faq)
    .map((f: any) => ({ q: str(f?.q, 200), a: str(f?.a, 500) }))
    .filter((f) => f.q && f.a && grounded(f.a, f.q))
    .slice(0, 3);
  const verdict = str(x.geoVerdict, 400);
  if (!verdict && !rewrites.length && !faq.length) return null;
  return {
    model,
    pageType: PAGE_TYPES.includes(x.pageType) ? x.pageType : 'WebPage',
    geoVerdict: verdict,
    strengths: arr(x.strengths).map((s) => str(s, 200)).filter(Boolean).slice(0, 3),
    gaps: arr(x.gaps).map((s) => str(s, 200)).filter(Boolean).slice(0, 3),
    rewrites,
    faq,
    jsonldGraph: null,
  };
}

/** Deterministic graph + AI-chosen page type + validated FAQ. No AI-authored facts are written into JSON-LD except Q&A that passed the grounding check. */
function composeGraph(c: Ctx, ai: AiResult): object {
  const g: any = buildJsonLd(c);
  const page = g['@graph'].find((n: any) => ['WebPage', 'Article'].includes(n['@type']));
  if (page) {
    if (page['@type'] === 'WebPage' && ai.pageType !== 'WebPage' && ai.pageType !== 'Article' && ai.pageType !== 'BlogPosting') page['@type'] = ai.pageType;
    if (page['@type'] === 'Article' && ai.pageType === 'BlogPosting') page['@type'] = 'BlogPosting';
    if (ai.faq.length) {
      page.mainEntity = ai.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }));
      if (page['@type'] === 'WebPage') page['@type'] = 'FAQPage';
    }
  }
  return g;
}
