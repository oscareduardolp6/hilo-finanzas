/* La sesión de Firebase del usuario, por la API REST de Authentication.

   El Worker actúa como el usuario, no con una cuenta de servicio: así
   `firestore.rules` se aplica igual que en la app. */

export type FirebaseAuthConfig = {
  readonly apiKey: string;
  readonly identityUrl: string;
  readonly secureTokenUrl: string;
};

export type FirebaseSession = {
  readonly uid: string;
  readonly idToken: string;
  readonly refreshToken: string;
  /** Epoch en ms. */
  readonly expiresAt: number;
};

/** La sesión ya no sirve (revocada, cuenta deshabilitada…): hay que volver a
 *  entrar. Cualquier otro fallo es pasajero. */
export class SessionRevoked extends Error {}

const REVOKED = /TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|INVALID_GRANT/;

const failure = async (response: Response, action: string): Promise<Error> => {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  // Solo el código de Google (`USER_DISABLED`…), nunca la respuesta completa.
  const code = /^[A-Z_]+/.exec(body?.error?.message ?? '')?.[0] ?? String(response.status);
  return REVOKED.test(code) ? new SessionRevoked(code) : new Error(`${action}: ${code}`);
};

const expiry = (seconds: unknown): number => Date.now() + (Number(seconds) || 0) * 1000;

export async function signInWithGoogle(config: FirebaseAuthConfig, googleIdToken: string): Promise<FirebaseSession> {
  const response = await fetch(`${config.identityUrl}/v1/accounts:signInWithIdp?key=${config.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      postBody: new URLSearchParams({ id_token: googleIdToken, providerId: 'google.com' }).toString(),
      requestUri: 'http://localhost',
      returnSecureToken: true,
    }),
  });
  if (!response.ok) throw await failure(response, 'Firebase rechazó el inicio de sesión');
  const data = (await response.json()) as { localId?: string; idToken?: string; refreshToken?: string; expiresIn?: string };
  if (!data.localId || !data.idToken || !data.refreshToken) throw new Error('Firebase no devolvió una sesión.');
  return { uid: data.localId, idToken: data.idToken, refreshToken: data.refreshToken, expiresAt: expiry(data.expiresIn) };
}

export async function refreshSession(config: FirebaseAuthConfig, refreshToken: string): Promise<FirebaseSession> {
  const response = await fetch(`${config.secureTokenUrl}/v1/token?key=${config.apiKey}`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  });
  if (!response.ok) throw await failure(response, 'Firebase no renovó la sesión');
  const data = (await response.json()) as { user_id?: string; id_token?: string; refresh_token?: string; expires_in?: string };
  if (!data.user_id || !data.id_token) throw new Error('Firebase no devolvió una sesión.');
  return { uid: data.user_id, idToken: data.id_token, refreshToken: data.refresh_token ?? refreshToken, expiresAt: expiry(data.expires_in) };
}
