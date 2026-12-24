/* Las pruebas que necesitan un Firestore de verdad: el emulador oficial, con las
   reglas de `firestore.rules`. Van aparte de `npm test` porque exigen Java y el
   emulador corriendo; ver "Probar contra el emulador" en README.md. */

import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    globals: true,
    include: ['test/emulator/**/*.test.ts'],
    testTimeout: 30000,
  },
});
