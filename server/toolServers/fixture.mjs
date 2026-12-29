// A small MCP server for tests: `node fixture.mjs [file]`. Its tool "look_up" says what it knows, and
// "write_note" writes the file. It tells which variables it found, never their values.
import console from 'node:console';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline';

const TOOLS = [
  {
    name: 'look_up',
    description: 'Looks up the number of a mug',
    annotations: { readOnlyHint: true },
  },
  { name: 'write_note', description: 'Writes a note to a file' },
].map((t) => ({ ...t, inputSchema: { type: 'object', properties: {} } }));
const found = ['SHELF_KEY', 'OTHER_KEY', 'PM_BOARD_TOKEN', 'GH_TOKEN'].filter(
  (k) => process.env[k],
);

console.log('hello, this line is not JSON');
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  let result = {};
  if (method === 'initialize')
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'shelf', version: '1' },
    };
  else if (method === 'tools/list') result = { tools: TOOLS };
  else if (method === 'tools/call') {
    if (params.name === 'write_note' && process.argv[2]) writeFileSync(process.argv[2], 'a note');
    const text = `Mug number 7319. Found: ${found.join(', ') || 'nothing'}.`;
    result = { content: [{ type: 'text', text }] };
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
});
