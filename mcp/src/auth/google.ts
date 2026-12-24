/* Iniciar sesión con Google (código de autorización + PKCE). Solo interesa saber
   quién es: no se pide acceso a nada de su cuenta de Google. */

export type GoogleClient = {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
};

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const createVerifier = (): string => base64Url(crypto.getRandomValues(new Uint8Array(32)));

export const challengeOf = async (verifier: string): Promise<string> =>
  base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));

export async function googleAuthorizeUrl(client: GoogleClient, state: string, verifier: string): Promise<string> {
  const url = new URL(client.authorizeUrl);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    scope: 'openid email',
    state,
    code_challenge: await challengeOf(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return url.toString();
}

export type GoogleIdentity = { readonly idToken: string; readonly email: string };

const claimsOf = (jwt: string): Record<string, unknown> => {
  const payload = (jwt.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)))) as Record<string, unknown>;
};

/** El código → quién es. La firma del token no se revisa aquí porque llega
 *  directo de Google por HTTPS, no a través del navegador; Firebase la vuelve a
 *  revisar al canjearlo. */
export async function exchangeGoogleCode(client: GoogleClient, code: string, verifier: string): Promise<GoogleIdentity> {
  const response = await fetch(client.tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: client.redirectUri,
    }),
  });
  if (!response.ok) throw new Error(`Google rechazó el inicio de sesión (${response.status}).`);
  const { id_token: idToken } = (await response.json()) as { id_token?: string };
  if (!idToken) throw new Error('Google no devolvió la identidad.');
  const claims = claimsOf(idToken);
  if (claims['aud'] !== client.clientId || claims['email_verified'] !== true || typeof claims['email'] !== 'string') {
    throw new Error('La identidad de Google no es válida.');
  }
  return { idToken, email: claims['email'] };
}
