// AI bot access: robots.txt rules AND live user-agent probes (to catch CDN/WAF blocks).
import robotsParser from 'robots-parser';
import { safeFetch } from './net';
import type { BotResult, BotVerdict } from './types';

interface BotDef {
  name: string;
  kind: 'search' | 'training';
  vendor: string;
  purpose: string;
  /** Full UA string for live probes; null = robots-only control token (no crawler UA to send). */
  ua: string | null;
}

export const BOTS: BotDef[] = [
  { name: 'OAI-SearchBot', kind: 'search', vendor: 'OpenAI', purpose: 'Finds pages to show and cite in ChatGPT search', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot' },
  { name: 'ChatGPT-User', kind: 'search', vendor: 'OpenAI', purpose: 'Opens your page when a ChatGPT user asks about it', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot' },
  { name: 'PerplexityBot', kind: 'search', vendor: 'Perplexity', purpose: 'Finds pages to cite in Perplexity answers', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)' },
  { name: 'Claude-SearchBot', kind: 'search', vendor: 'Anthropic', purpose: 'Finds pages to cite in Claude answers', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)' },
  { name: 'GPTBot', kind: 'training', vendor: 'OpenAI', purpose: 'Collects content to train OpenAI models', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot' },
  { name: 'ClaudeBot', kind: 'training', vendor: 'Anthropic', purpose: 'Collects content to train Claude models', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)' },
  { name: 'Google-Extended', kind: 'training', vendor: 'Google', purpose: 'Controls use of your content for Gemini training & grounding', ua: null },
  { name: 'Applebot-Extended', kind: 'training', vendor: 'Apple', purpose: 'Controls use of your content for Apple AI training', ua: null },
];

export const RETRIEVAL_BOTS = BOTS.filter((b) => b.kind === 'search').map((b) => b.name);

function robotsMentions(text: string, bot: string): boolean {
  const re = new RegExp(`^\\s*user-agent\\s*:\\s*${bot.replace(/[-]/g, '\\-')}\\s*$`, 'im');
  return re.test(text);
}

const CHALLENGE = /(just a moment|attention required|cf-browser-verification|captcha|access denied|enable javascript and cookies|request blocked|pardon our interruption|are you a robot)/i;

const BINGBOT_UA = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)';

/** Bingbot gets its own check: Bing's index feeds Copilot and several other AI assistants, but it is not one of the 4 "AI search" bots in the blocker cap. */
export async function checkBing(url: string, robotsUrl: string, robotsText: string): Promise<{ robots: 'allowed' | 'blocked'; probeStatus: number; probeBlocked: boolean }> {
  const allowed = robotsText ? robotsParser(robotsUrl, robotsText).isAllowed(url, 'bingbot') !== false : true;
  const base = await safeFetch(url, { timeoutMs: 10_000, maxBytes: 60_000, maxRedirects: 4 });
  const probe = await safeFetch(url, { ua: BINGBOT_UA, timeoutMs: 10_000, maxBytes: 60_000, maxRedirects: 4 });
  const probeBlocked = base.status > 0 && base.status < 400 && ([401, 403, 406, 429, 451, 503].includes(probe.status) || (probe.status === 200 && CHALLENGE.test(probe.body.slice(0, 4000)) && probe.body.length < 30_000));
  return { robots: allowed ? 'allowed' : 'blocked', probeStatus: probe.status, probeBlocked };
}

export async function checkBots(
  url: string,
  robotsUrl: string,
  robotsText: string,
  baseline: { status: number },
): Promise<BotResult[]> {
  const parser = robotsText ? robotsParser(robotsUrl, robotsText) : null;

  const probes = await Promise.all(
    BOTS.map(async (b) => {
      if (!b.ua) return null;
      const r = await safeFetch(url, { ua: b.ua, timeoutMs: 10_000, maxBytes: 60_000, maxRedirects: 4 });
      return r;
    }),
  );

  return BOTS.map((b, i) => {
    const allowedByRobots = parser ? parser.isAllowed(url, b.name) !== false : true;
    const explicit = robotsMentions(robotsText, b.name);
    const robots: BotResult['robots'] = !allowedByRobots ? 'blocked' : explicit ? 'allowed' : 'unspecified-allowed';

    const probe = probes[i];
    let probeBlocked = false;
    if (probe && baseline.status > 0 && baseline.status < 400) {
      probeBlocked =
        [401, 403, 406, 429, 451, 503].includes(probe.status) ||
        (probe.status === 200 && CHALLENGE.test(probe.body.slice(0, 4000)) && probe.body.length < 30_000);
    }

    let verdict: BotVerdict = 'allowed';
    if (robots === 'blocked') verdict = 'robots_blocked';
    else if (probeBlocked) verdict = 'waf_blocked';

    return {
      name: b.name,
      kind: b.kind,
      vendor: b.vendor,
      purpose: b.purpose,
      robots,
      explicitInRobots: explicit,
      probeStatus: probe ? probe.status : null,
      probeBlocked,
      verdict,
    };
  });
}
