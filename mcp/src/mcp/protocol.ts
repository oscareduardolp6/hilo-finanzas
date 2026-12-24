/* MCP sobre HTTP, lo justo: herramientas, sin sesión y sin mensajes del servidor.

   No usa el SDK oficial a propósito. Arma sus validadores en cada arranque en
   frío, y un Worker con tan poco uso casi siempre arranca en frío: gastaba de 12
   a 25 ms de CPU por petición, y el plan gratuito de Cloudflare da 10. */

import { FirestoreError } from '../firestore/client';
import { InvalidInput } from '../hilo/register';

export type ToolResult = { readonly text: string; readonly isError?: boolean };

export type Tool = {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** JSON Schema de los argumentos. Es la guía para Claude, no la validación: esa
   *  la hace `run`, que no puede confiar en lo que recibe. */
  readonly inputSchema: object;
  readonly annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: boolean;
  };
  readonly run: (args: Readonly<Record<string, unknown>>) => Promise<ToolResult>;
};

export type McpServer = {
  readonly name: string;
  readonly title: string;
  readonly version: string;
  /** Lo que Claude debe saber antes de usar las herramientas. */
  readonly instructions: string;
  readonly tools: readonly Tool[];
};

/** De la más nueva a la más vieja. */
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const reply = (id: unknown, body: { result: unknown } | { error: { code: number; message: string } }, status = 200): Response =>
  Response.json({ jsonrpc: '2.0', id, ...body }, { status });

async function callTool(server: McpServer, params: Record<string, unknown>) {
  const tool = server.tools.find((t) => t.name === params['name']);
  if (!tool) return { error: { code: -32602, message: 'Esa herramienta no existe.' } };
  let outcome: ToolResult;
  try {
    outcome = await tool.run(isRecord(params['arguments']) ? params['arguments'] : {});
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Error desconocido.';
    // Solo la clase del error: el mensaje puede nombrar cuentas o categorías.
    if (!(e instanceof InvalidInput)) console.error(`Falló ${tool.name}: ${e instanceof FirestoreError ? e.status : 'error interno'}`);
    outcome = { text: `No se pudo completar: ${message}`, isError: true };
  }
  return { result: { content: [{ type: 'text', text: outcome.text }], isError: outcome.isError ?? false } };
}

export async function handleMcp(request: Request, server: McpServer): Promise<Response> {
  // GET abriría un canal para avisos del servidor, que aquí no hay.
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });

  const message: unknown = await request.json().catch(() => undefined);
  if (message === undefined) return reply(null, { error: { code: -32700, message: 'JSON inválido.' } }, 400);
  if (!isRecord(message) || typeof message['method'] !== 'string') {
    return reply(null, { error: { code: -32600, message: 'Petición inválida.' } }, 400);
  }
  const { id, method } = message;
  // Una notificación no lleva respuesta.
  if (id === undefined || id === null) return new Response(null, { status: 202 });
  const params = isRecord(message['params']) ? message['params'] : {};

  switch (method) {
    case 'initialize': {
      const asked = params['protocolVersion'];
      return reply(id, {
        result: {
          protocolVersion: VERSIONS.find((v) => v === asked) ?? VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: server.name, title: server.title, version: server.version },
          instructions: server.instructions,
        },
      });
    }
    case 'ping':
      return reply(id, { result: {} });
    case 'tools/list':
      return reply(id, { result: { tools: server.tools.map(({ run: _, ...tool }) => tool) } });
    case 'tools/call':
      return reply(id, await callTool(server, params));
    default:
      return reply(id, { error: { code: -32601, message: `Método no disponible: ${method}` } });
  }
}
