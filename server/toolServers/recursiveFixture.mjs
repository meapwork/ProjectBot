// A small MCP server for tests whose tool schema refers back to itself (as Linear's MCP does).
import console from 'node:console';
import process from 'node:process';
import { createInterface } from 'node:readline';

const TOOLS = [
  {
    name: 'tree',
    description: 'Walks a tree',
    inputSchema: {
      type: 'object',
      properties: {
        root: { $ref: '#/$defs/Node' },
      },
      $defs: {
        Node: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            children: { type: 'array', items: { $ref: '#/$defs/Node' } },
          },
        },
      },
    },
  },
];

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  let result = {};
  if (method === 'initialize')
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'tree', version: '1' },
    };
  else if (method === 'tools/list') result = { tools: TOOLS };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
});
