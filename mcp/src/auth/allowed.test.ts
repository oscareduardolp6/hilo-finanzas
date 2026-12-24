import { describe, expect, it } from 'vitest';
import { isAllowedEmail, isAllowedRedirect } from './allowed';

describe('quién entra', () => {
  it('solo la cuenta configurada, sin importar mayúsculas', () => {
    expect(isAllowedEmail('Yo@Example.com', 'yo@example.com')).toBe(true);
    expect(isAllowedEmail('otra@example.com', 'yo@example.com')).toBe(false);
    expect(isAllowedEmail('yo@example.com.mx', 'yo@example.com')).toBe(false);
  });

  it('sin configurar, nadie', () => expect(isAllowedEmail('', '')).toBe(false));
});

describe('a dónde va el acceso', () => {
  const prod = 'https://hilo-mcp.example.workers.dev';
  it.each([
    ['https://claude.ai/api/mcp/auth_callback', true],
    ['https://claude.com/api/mcp/auth_callback', true],
    ['http://claude.ai/api/mcp/auth_callback', false],
    ['https://claude.ai.malo.example/callback', false],
    ['https://malo.example/claude.ai', false],
    ['http://localhost:3000/callback', false],
  ])('%s → %s', (uri, ok) => expect(isAllowedRedirect(uri, prod)).toBe(ok));

  it('localhost solo cuando el Worker corre en local', () => {
    expect(isAllowedRedirect('http://localhost:3000/callback', 'http://localhost:8787')).toBe(true);
  });
});
