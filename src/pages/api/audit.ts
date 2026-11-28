import type { APIRoute } from 'astro';
import { cleanOffsite, runAudit } from '../../lib/audit/pipeline';
import { streamAudit } from '../../lib/audit/stream';

export const POST: APIRoute = async ({ request }) => {
  let url = '';
  let offsite: unknown;
  try {
    const body = await request.json();
    url = String(body?.url ?? '');
    offsite = body?.offsite;
  } catch {
    /* handled below */
  }
  if (!url.trim()) return new Response(JSON.stringify({ type: 'error', message: 'Please enter a URL.' }) + '\n', { status: 400 });
  return streamAudit((emit) => runAudit({ url, offsite: cleanOffsite(offsite) }, emit));
};
