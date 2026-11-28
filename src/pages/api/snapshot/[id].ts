import type { APIRoute } from 'astro';
import { loadSnapshot } from '../../../lib/audit/store';

export const GET: APIRoute = async ({ params }) => {
  const snap = await loadSnapshot(params.id ?? '');
  if (!snap) return new Response('Not found', { status: 404 });
  return new Response(JSON.stringify(snap, null, 2), {
    headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="audit-${snap.host}-${snap.id}.json"` },
  });
};
