import { describe, expect, it } from 'vitest';
import { InvalidInput } from '../hilo/register';
import { handleMcp } from './protocol';
import type { McpServer } from './protocol';

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const server: McpServer = {
  name: 'x', title: 'X', version: '1', instructions: 'lee esto',
  tools: [
    { name: 'eco', title: 'Eco', description: 'd', inputSchema: { type: 'object' }, annotations, run: async (args) => ({ text: JSON.stringify(args) }) },
    { name: 'falla', title: 'F', description: 'd', inputSchema: { type: 'object' }, annotations, run: async () => { throw new InvalidInput('monto inválido'); } },
  ],
};
const send = async (body: unknown, method = 'POST') => {
  const response = await handleMcp(new Request('https://x/mcp', method === 'POST' ? { method, body: typeof body === 'string' ? body : JSON.stringify(body) } : { method }), server);
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};
const rpc = (method: string, params?: object) => send({ jsonrpc: '2.0', id: 7, method, params });

describe('protocolo MCP', () => {
  it('acuerda la versión y entrega las instrucciones', async () => {
    const { body } = await rpc('initialize', { protocolVersion: '2025-06-18' });
    expect(body).toMatchObject({ id: 7, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, instructions: 'lee esto' } });
    expect((await rpc('initialize', { protocolVersion: '2099-01-01' })).body.result.protocolVersion).toBe('2025-11-25');
  });

  it('lista las herramientas sin su implementación', async () => {
    const { tools } = (await rpc('tools/list')).body.result;
    expect(tools.map((t: { name: string }) => t.name)).toEqual(['eco', 'falla']);
    expect(tools[0]).toHaveProperty('inputSchema');
    expect(tools[0]).not.toHaveProperty('run');
  });

  it('llama una herramienta; un fallo llega como resultado, no como error del protocolo', async () => {
    expect((await rpc('tools/call', { name: 'eco', arguments: { a: 1 } })).body.result).toEqual({ content: [{ type: 'text', text: '{"a":1}' }], isError: false });
    const failed = (await rpc('tools/call', { name: 'falla' })).body.result;
    expect(failed.isError).toBe(true);
    expect(failed.content[0].text).toContain('monto inválido');
  });

  it('responde bien a lo que no conoce', async () => {
    expect((await rpc('ping')).body.result).toEqual({});
    expect((await rpc('server/discover')).body.error.code).toBe(-32601);
    expect((await rpc('tools/call', { name: 'borrar_todo' })).body.error.code).toBe(-32602);
    expect(await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ status: 202, body: null });
    expect((await send('{')).status).toBe(400);
    expect((await send([])).status).toBe(400);
    expect((await send(null, 'GET')).status).toBe(405);
  });
});
