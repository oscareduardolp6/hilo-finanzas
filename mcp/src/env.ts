/* La configuración del Worker. Todo llega como secreto (ver `.dev.vars.example`). */

import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export type Env = {
  readonly OAUTH_KV: KVNamespace;
  /** Lo agrega la librería de OAuth. */
  readonly OAUTH_PROVIDER: OAuthHelpers;

  readonly PUBLIC_URL: string;
  readonly GOOGLE_CLIENT_ID: string;
  readonly GOOGLE_CLIENT_SECRET: string;
  readonly FIREBASE_API_KEY: string;
  readonly FIREBASE_PROJECT_ID: string;
  readonly ALLOWED_EMAIL: string;
  readonly ALLOWED_UID: string;

  /* Solo para pruebas locales: apuntan al emulador. En producción no existen. */
  readonly GOOGLE_AUTHORIZE_URL?: string;
  readonly GOOGLE_TOKEN_URL?: string;
  readonly IDENTITY_URL?: string;
  readonly SECURE_TOKEN_URL?: string;
  readonly FIRESTORE_URL?: string;
};

export const endpoints = (env: Env) => ({
  googleAuthorize: env.GOOGLE_AUTHORIZE_URL ?? 'https://accounts.google.com/o/oauth2/v2/auth',
  googleToken: env.GOOGLE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token',
  identity: env.IDENTITY_URL ?? 'https://identitytoolkit.googleapis.com',
  secureToken: env.SECURE_TOKEN_URL ?? 'https://securetoken.googleapis.com',
  firestore: env.FIRESTORE_URL ?? 'https://firestore.googleapis.com',
});
