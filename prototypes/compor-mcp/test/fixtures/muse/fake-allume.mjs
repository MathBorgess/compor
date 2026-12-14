import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const mode = process.env.FAKE_ALLUME_MODE ?? 'read_only';
const board = JSON.parse(readFileSync(new URL('board.json', import.meta.url), 'utf8'));
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
const readTools = [
  { name: 'list_workspaces', inputSchema: { type: 'object', properties: {} } },
  { name: 'search', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
  { name: 'board_content', inputSchema: { type: 'object', properties: { board_id: { type: 'string' } } } },
  { name: 'card_content', inputSchema: { type: 'object', properties: { card_id: { type: 'string' }, contents: { type: 'string' } } } },
];
const writeTools = [{ name: 'delete', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } }];
const reply = (id, body) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...body })}\n`);
const text = value => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] });

if (mode === 'exit') process.exit(1);
createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  const { id, method, params } = message;
  if (mode === 'hang' && method !== 'initialize') return;
  if (method === 'initialize') return reply(id, { result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-allume', version: '0' } } });
  if (mode === 'disabled') return reply(id, { error: { code: -32000, message: 'MCP disabled. Enable it in Preferences → MCP.' } });
  if (mode === 'not_running') return reply(id, { error: { code: -32000, message: 'Allume not running' } });
  if (method === 'tools/list') return reply(id, { result: { tools: mode === 'read_write' ? [...readTools, ...writeTools] : readTools } });
  if (method !== 'tools/call') return reply(id, { error: { code: -32601, message: 'Method not found' } });
  const { name, arguments: args } = params;
  if (mode === 'garbage') return process.stdout.write('not json\n');
  if (name === 'board_content') {
    if (args.board_id !== board.board.id) return reply(id, { result: { ...text('Board not found'), isError: true } });
    return reply(id, { result: text(board) });
  }
  if (name === 'card_content') {
    if (args.contents !== 'raw') return reply(id, { result: text({ id: args.card_id }) });
    if (args.card_id === 'card_img_1') return reply(id, { result: { content: [{ type: 'image', data: png, mimeType: 'image/png' }] } });
    if (args.card_id === 'card_fake_png') return reply(id, { result: { content: [{ type: 'image', data: Buffer.from('GIF89a....').toString('base64'), mimeType: 'image/png' }] } });
    return reply(id, { result: text('plain note') });
  }
  return reply(id, { error: { code: -32602, message: `Unexpected tool ${name}` } });
});
