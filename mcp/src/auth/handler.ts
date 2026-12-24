/* `/authorize` y `/callback`: permiso → Google → Firebase → de vuelta a Claude.
   Los tokens los emite y guarda la librería (`OAuthProvider` en `index.ts`). */

import { AuthorizationError, CimdFetchError, authorizationErrorRedirect } from '@cloudflare/workers-oauth-provider';
import type { AuthRequest } from '@cloudflare/workers-oauth-provider';
import { endpoints } from '../env';
import type { Env } from '../env';
import { isAllowedEmail, isAllowedRedirect } from './allowed';
import { signInWithGoogle } from './firebase';
import type { FirebaseAuthConfig, FirebaseSession } from './firebase';
import { createVerifier, exchangeGoogleCode, googleAuthorizeUrl } from './google';
import type { GoogleClient } from './google';
import { consentPage, errorPage } from './pages';

/** Lo que acompaña a cada token de Claude, cifrado por la librería. */
export type SessionProps = FirebaseSession;

const googleClient = (env: Env): GoogleClient => ({
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
  redirectUri: `${env.PUBLIC_URL}/callback`,
  authorizeUrl: endpoints(env).googleAuthorize,
  tokenUrl: endpoints(env).googleToken,
});

export const firebaseAuth = (env: Env): FirebaseAuthConfig => ({
  apiKey: env.FIREBASE_API_KEY,
  identityUrl: endpoints(env).identity,
  secureTokenUrl: endpoints(env).secureToken,
});

const html = (body: string, status = 200, headers = new Headers()): Response => {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(body, { status, headers });
};

const redirect = (location: string, headers = new Headers()): Response => {
  headers.set('Location', location);
  return new Response(null, { status: 302, headers });
};

async function askConsent(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  if (!isAllowedRedirect(authRequest.redirectUri, env.PUBLIC_URL)) {
    return html(errorPage('Este servidor solo acepta conexiones de Claude.'), 403);
  }
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  return html(consentPage(details, consent.handle), 200, consent.headers);
}

async function startGoogle(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get('handle'));
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const verifier = createVerifier();
  const { state, headers } = await oauth.beginUpstream(approved.request, { data: { verifier }, headers: approved.headers });
  return redirect(await googleAuthorizeUrl(googleClient(env), state, verifier), headers);
}

const refuse = (authRequest: AuthRequest, headers: Headers): Response =>
  redirect(authorizationErrorRedirect(authRequest, 'access_denied'), headers);

async function finishGoogle(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const { request: authRequest, data, headers } = await oauth.finishUpstream<{ verifier: string }>(request);
  const code = new URL(request.url).searchParams.get('code');
  if (!code) return refuse(authRequest, headers);

  const identity = await exchangeGoogleCode(googleClient(env), code, data.verifier);
  // Antes de tocar Firebase: entrar ahí crearía un usuario en el proyecto.
  if (!isAllowedEmail(identity.email, env.ALLOWED_EMAIL)) return refuse(authRequest, headers);
  const session = await signInWithGoogle(firebaseAuth(env), identity.idToken);
  if (session.uid !== env.ALLOWED_UID) return refuse(authRequest, headers);

  const { redirectTo } = await oauth.completeAuthorization({
    request: authRequest,
    userId: session.uid,
    metadata: {},
    scope: authRequest.scope,
    props: session satisfies SessionProps,
  });
  return redirect(redirectTo, headers);
}

export const authHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    try {
      if (route === 'GET /authorize') return await askConsent(request, env);
      if (route === 'POST /authorize') return await startGoogle(request, env);
      if (route === 'GET /callback') return await finishGoogle(request, env);
      return new Response('No encontrado', { status: 404 });
    } catch (e) {
      if (e instanceof AuthorizationError && e.redirectTo) return redirect(e.redirectTo);
      if (e instanceof AuthorizationError) return html(errorPage('El permiso caducó o ya se usó. Vuelve a conectar desde Claude.'), 400);
      if (e instanceof CimdFetchError) return html(errorPage('No se pudo verificar la aplicación que pide acceso.'), 400);
      // Los mensajes propios no llevan tokens ni datos personales.
      console.error('Falló el inicio de sesión:', e instanceof Error ? e.message : 'desconocido');
      return html(errorPage('Algo falló al iniciar sesión. Vuelve a intentarlo desde Claude.'), 502);
    }
  },
};
