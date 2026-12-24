/* Ensayo de la migración con un respaldo real, SOLO contra el emulador local.

     HILO_RESPALDO=C:/ruta/hilo-respaldo.json npx vitest run -c vitest.emulator.config.js rehearsal

   Sin esa variable no corre. Nunca imprime los datos, solo conteos y tiempos. */

import { readFileSync } from 'node:fs';
import { doc, getDoc } from 'firebase/firestore';
import { afterAll, expect, it } from 'vitest';
import { computeBalances } from '../../src/features/accounts/domain/balance';
import { computePlanProgress } from '../../src/features/installments/domain/progress';
import { parseExportText } from '../../src/shared/domain/export-payload';
import { diffState } from '../../src/shared/domain/state-diff';
import type { DataState, Transaction } from '../../src/shared/domain/types';
import { gunzipBytes } from '../../src/shared/infrastructure/compression';
import { sameState } from '../../src/shared/infrastructure/cloud/cloud-state-repository';
import { balancesOf, closeAll, device, firestoreFor, newUid, ok, open, pull, writeBlob } from './helpers';

const file = process.env['HILO_RESPALDO'];
afterAll(closeAll);

const cents = (n: number) => Math.round(n * 100);

it.skipIf(!file)('el respaldo real migra completo', { timeout: 120_000 }, async () => {
  const { accounts, categories, transactions, installmentPlans, tombstones, benefitPrograms } = await parseExportText(readFileSync(file!, 'utf8'));
  const real: DataState = { accounts, categories, transactions, installmentPlans, tombstones, benefitPrograms };
  const uid = newUid();
  const tiempos: Record<string, string> = {};
  const medir = async <A>(nombre: string, task: () => Promise<A>): Promise<A> => {
    const t = performance.now();
    const out = await task();
    tiempos[nombre] = `${Math.round(performance.now() - t)} ms`;
    return out;
  };

  const pc = device(uid);
  await writeBlob(pc.db, uid, real);
  // Lo de hoy: bajar el blob dos veces (migrar + hidratar) y descomprimirlo.
  const viejo = firestoreFor(uid);
  await getDoc(doc(viejo, 'users', uid)).then(() => medir('ANTES abrir', async () => {
    for (let i = 0; i < 2; i += 1) {
      const raw = (await getDoc(doc(viejo, 'users', uid))).data()!;
      JSON.parse(await gunzipBytes(raw['blob'].toUint8Array()));
    }
  }));
  await medir('ANTES guardar', () => writeBlob(viejo, uid, real));

  await medir('migrar (una sola vez)', () => open(pc));
  const migrado = await pull(pc);

  // Todo está, campo por campo.
  expect(migrado.transactions).toHaveLength(real.transactions.length);
  expect(diffState(real, migrado)).toEqual([]);
  expect(sameState(real, migrado)).toBe(true);
  // Mismos saldos y mismo avance de MSI, con el código de las pantallas.
  const [a, b] = [computeBalances(real.accounts, real.transactions), computeBalances(migrado.accounts, migrado.transactions)];
  const modelo = await balancesOf(pc.db, uid);
  for (const c of real.accounts) {
    expect(cents(b[c.id]!)).toBe(cents(a[c.id]!));
    expect(cents(Number(c.initialBalance) || 0) + (modelo.accounts[c.id] ?? 0)).toBe(cents(a[c.id]!));
  }
  const [p, q] = [computePlanProgress(real.installmentPlans, real.transactions), computePlanProgress(migrado.installmentPlans, migrado.transactions)];
  for (const plan of real.installmentPlans) {
    expect(cents(q[plan.id]!.paid)).toBe(cents(p[plan.id]!.paid));
    expect(q[plan.id]!.isPaidOff).toBe(p[plan.id]!.isPaidOff);
    expect(modelo.plans[plan.id] ?? 0).toBe(cents(p[plan.id]!.paid));
  }

  // Dispositivo sin copia, y luego con ella.
  const celular = device(uid);
  await open(device(uid)); // calentar
  const parcial = await medir('AHORA ver Inicio, primera vez', () => open(celular));
  const inicio = computeBalances(parcial.data.accounts, parcial.data.transactions, parcial.missing);
  for (const c of real.accounts) expect(cents(inicio[c.id]!)).toBe(cents(a[c.id]!));
  await medir('AHORA historial, primera vez', () => pull(celular));
  const otraVez = device(uid, { copy: celular.copy });
  await otraVez.copy.readMeta(uid);
  await medir('AHORA ver Inicio, con copia', () => open(otraVez));
  const completo = await medir('AHORA historial, con copia', () => pull(otraVez));
  expect(sameState(completo, real)).toBe(true);
  const uno = { ...completo, transactions: [...completo.transactions, { ...real.transactions.at(-1)!, id: 'ensayo' } as Transaction] };
  await medir('AHORA guardar uno', () => ok(otraVez.cloud.saveChanges(diffState(completo, uno))));
  await medir('AHORA refrescar', () => pull(otraVez));

  console.log(`ENSAYO ${real.transactions.length} movimientos, ${real.accounts.length} cuentas, ${real.installmentPlans.length} planes: idénticos`);
  console.log(Object.entries(tiempos).map(([k, v]) => `ENSAYO ${k}: ${v}`).join('\n'));
});
