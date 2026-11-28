import type { APIRoute } from 'astro';
import { runAudit } from '../../lib/audit/pipeline';
import { loadSnapshot } from '../../lib/audit/store';
import { streamAudit } from '../../lib/audit/stream';

export const POST: APIRoute = async ({ request }) => {
  let id = '';
  try {
    id = String((await request.json())?.id ?? '');
  } catch {
    /* handled below */
  }
  const previous = await loadSnapshot(id);
  if (!previous) return new Response(JSON.stringify({ type: 'error', message: 'Previous audit not found.' }) + '\n', { status: 404 });
  return streamAudit((emit) => runAudit({ url: previous.url, previous }, emit));
};
