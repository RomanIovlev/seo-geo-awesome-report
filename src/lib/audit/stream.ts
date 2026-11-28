import type { Snapshot, StreamEvent } from './types';

let active = 0;
const MAX_ACTIVE = 2;

/** Run an audit and stream progress as newline-delimited JSON (one StreamEvent per line). */
export function streamAudit(run: (emit: (e: StreamEvent) => void) => Promise<Snapshot>): Response {
  if (active >= MAX_ACTIVE) {
    return new Response(JSON.stringify({ type: 'error', message: 'The auditor is busy with other scans. Please try again in a minute.' }) + '\n', {
      status: 429,
      headers: { 'content-type': 'application/x-ndjson' },
    });
  }
  active++;
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: StreamEvent) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + '\n'));
        } catch {
          /* client went away */
        }
      };
      try {
        const snap = await run(emit);
        emit({ type: 'result', id: snap.id });
      } catch (e: any) {
        emit({ type: 'error', message: String(e?.message || 'Audit failed.').slice(0, 300) });
      } finally {
        active--;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
  });
}
