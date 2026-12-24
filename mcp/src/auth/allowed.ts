/* Quién puede entrar y a dónde puede ir el acceso. */

/** A dónde puede volver el acceso. Una página que se haga pasar por Claude no
 *  llega ni a mostrar la pantalla de permiso. */
const REDIRECT_HOSTS = new Set(['claude.ai', 'claude.com']);

const isLocal = (url: string): boolean => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);

export const isAllowedRedirect = (redirectUri: string, publicUrl: string): boolean => {
  const { protocol, hostname } = new URL(redirectUri);
  return (protocol === 'https:' && REDIRECT_HOSTS.has(hostname)) || (isLocal(publicUrl) && isLocal(redirectUri));
};

export const isAllowedEmail = (email: string, allowed: string): boolean =>
  allowed.trim() !== '' && email.trim().toLowerCase() === allowed.trim().toLowerCase();
