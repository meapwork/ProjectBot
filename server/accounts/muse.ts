import { record } from '../agents/structured/channel.js';
import { lines } from './probe.js';
import type { Running } from './process.js';

/** One read on a short-lived Muse host. Only account/read needs experimental MSP. */
export async function readMuse(
  method: 'account/read' | 'model/list',
  start: (argv: string[], timeout: number, read: (chunk: string) => void) => Promise<Running>,
): Promise<Record<string, unknown>> {
  let reply: Record<string, unknown> = {};
  let expected = 1;
  const read = lines(({ id, error, result }) => {
    if (expected === 0 || id !== expected) return;
    if (!error && id === 1) {
      expected = 2;
      child.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }));
      child.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method,
          ...(method === 'model/list' && { params: {} }),
        }),
      );
      return;
    }
    expected = 0;
    if (!error) reply = record(result);
    child.kill();
  });
  const child = await start(
    ['muse', 'serve', '--no-session-log', '--disable-write', '--disable-shell'],
    15_000,
    read,
  );
  child.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        clientInfo: { name: 'projectbot', title: 'ProjectBot', version: '1.0.0' },
        ...(method === 'account/read' && { capabilities: { experimentalApi: true } }),
      },
    }),
  );
  await child.done;
  return reply;
}
