/* El Worker: OAuth hacia Claude y, detrás, el servidor MCP. Cada petición es
   independiente; lo único guardado (KV) son los permisos concedidos. */

import { GrantType, OAuthError, OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { env as globalEnv } from 'cloudflare:workers';
import { SessionRevoked, refreshSession } from './auth/firebase';
import { authHandler, firebaseAuth } from './auth/handler';
import type { SessionProps } from './auth/handler';
import { endpoints } from './env';
import type { Env } from './env';
import { createFirestore } from './firestore/client';
import { handleMcp } from './mcp/protocol';
import { createServer } from './mcp/server';

const { PUBLIC_URL } = globalEnv as unknown as Env;
const DAY = 86_400;

/** El token de Claude caduca antes que la sesión de Firebase que lleva dentro. */
const ttlOf = (session: SessionProps): number =>
  Math.max(60, Math.floor((session.expiresAt - Date.now()) / 1000) - 300);

const mcpHandler = {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const session = (ctx as unknown as { props: SessionProps }).props;
    const db = createFirestore({
      baseUrl: endpoints(env).firestore, projectId: env.FIREBASE_PROJECT_ID, idToken: session.idToken,
    });
    return handleMcp(request, createServer({ db, uid: session.uid }));
  },
};

export default new OAuthProvider<Env>({
  apiRoute: '/mcp',
  apiHandler: mcpHandler,
  defaultHandler: authHandler,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/oauth/token',
  scopesSupported: ['hilo', 'offline_access'],
  requiredScopes: ['hilo'],
  resourceMetadata: { resource: `${PUBLIC_URL}/mcp`, authorization_servers: [PUBLIC_URL] },
  // Claude se identifica con un documento público en su dominio. No hay registro
  // abierto: nadie más puede dejar datos en KV.
  clientIdMetadataDocumentEnabled: true,
  refreshTokenTTL: 90 * DAY,
  refreshTokenIdleTTL: 90 * DAY,

  async tokenExchangeCallback({ grantType, props, env }) {
    const current = props as SessionProps;
    if (grantType === GrantType.AUTHORIZATION_CODE) return { accessTokenTTL: ttlOf(current) };
    if (grantType !== GrantType.REFRESH_TOKEN) return;
    try {
      const next: SessionProps = await refreshSession(firebaseAuth(env), current.refreshToken);
      if (next.uid !== env.ALLOWED_UID) throw new SessionRevoked('OTHER_USER');
      return { newProps: next, accessTokenTTL: ttlOf(next) };
    } catch (e) {
      // `invalid_grant` borra el permiso y Claude pide conectar de nuevo.
      if (e instanceof SessionRevoked) throw new OAuthError('invalid_grant', { description: 'La sesión de Hilo terminó. Vuelve a conectar.' });
      throw new OAuthError('temporarily_unavailable', { description: 'No se pudo renovar la sesión.', statusCode: 503 });
    }
  },
});
