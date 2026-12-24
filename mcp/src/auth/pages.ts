/* Las dos únicas páginas del Worker: pedir permiso y explicar un error. */

import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

/** Todo lo que viene del cliente lo escribió alguien más: nunca va sin escapar. */
const escape = (value: string): string => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string): string => `<!doctype html>
<html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 12vh auto; padding: 0 1.25rem; }
  h1 { font-size: 1.35rem; line-height: 1.3; }
  form { display: flex; gap: .75rem; margin-top: 1.5rem; }
  button { font: inherit; padding: .7rem 1.2rem; border-radius: .6rem; border: 1px solid currentColor; background: none; color: inherit; cursor: pointer; }
  button[value=approve] { flex: 1; font-weight: 600; background: #1f6f5c; border-color: #1f6f5c; color: #fff; }
</style></head><body>${body}</body></html>`;

export function consentPage(details: ConsentDescription, handle: string): string {
  const name = escape(details.clientName);
  const origin = details.clientDomain
    ? `Lo publica <strong>${escape(details.clientDomain)}</strong>.`
    : 'Esta aplicación se registró sola: su nombre no está verificado.';
  return page('Conectar con Hilo', `<h1>¿Permitir que ${name} use tu Hilo?</h1>
<p>Podrá ver tus cuentas, categorías y saldos, y registrar movimientos nuevos. No puede editar ni borrar.</p>
<p>${origin} El acceso se enviará a <strong>${escape(details.redirectHost)}</strong>.</p>
<form method="post"><input type="hidden" name="handle" value="${escape(handle)}">
<button name="decision" value="deny">Cancelar</button><button name="decision" value="approve">Continuar con Google</button></form>`);
}

export const errorPage = (message: string): string =>
  page('No se pudo conectar', `<h1>No se pudo conectar</h1><p>${escape(message)}</p>`);
