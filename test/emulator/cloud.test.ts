/* El guardado por mes contra Firestore de verdad (emulador + `firestore.rules`).
   Son los casos en los que se podrían perder datos: dos dispositivos a la vez,
   migración interrumpida y mala conexión. */

import { deleteDoc, doc, getDocFromServer, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import * as E from 'fp-ts/Either';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { applyChanges, diffState, resolveAgainst } from '../../src/shared/domain/state-diff';
import type { DataState, Transaction } from '../../src/shared/domain/types';
import { sameState } from '../../src/shared/infrastructure/cloud/cloud-state-repository';
import { computeBalances } from '../../src/features/accounts/domain/balance';
import { computePlanProgress } from '../../src/features/installments/domain/progress';
import { balancesOf, cable, closeAll, device, firestoreFor, monthsOf, newUid, ok, open, pointerOf, pull, writeBlob } from './helpers';
import type { Device } from './helpers';

afterEach(closeAll);
afterAll(closeAll);

const gasto = (id: string, date: string, amount: number, extra: object = {}): Transaction => ({
  id, type: 'expense', accountId: 'nu', categoryId: 'comida', amount, date, description: id, createdAt: 1, updatedAt: 1, ...extra,
} as Transaction);

const base = (transactions: Transaction[]): DataState => ({
  accounts: [
    { id: 'nu', name: 'Nu', type: 'debito', color: '#000', initialBalance: 1000 },
    { id: 'amex', name: 'Amex', type: 'credito', color: '#111', initialBalance: 0 },
  ],
  categories: [{ id: 'comida', name: 'Comida', icon: 'x', color: '#000', type: 'expense' }],
  transactions,
  installmentPlans: [{ id: 'tv', description: 'TV', totalAmount: 900, installmentsCount: 3, startDate: '2024-01-01' }],
  tombstones: [{ id: 'viejo', deletedAt: 1_700_000_000_000 }],
  benefitPrograms: [],
});

const historia = (): DataState => base([
  gasto('t1', '2020-05-01', 10.1),
  gasto('t2', '2024-03-01', 300, { installmentPlanId: 'tv' }),
  gasto('t3', '2026-11-10', 250.55),
  gasto('t4', '2026-12-01', 99.99, { breakdown: { items: [{ id: 'i', description: 'x', amount: 1 }], discounts: [] } }),
  { id: 't5', type: 'transfer', fromAccountId: 'nu', toAccountId: 'amex', amount: 500, date: '2026-12-02', description: '', taggedAsExpense: false, createdAt: 2 } as Transaction,
  gasto('raro', '', 7),
]);

/** Un usuario ya migrado, con el estado dado. */
async function migrated(state = historia()) {
  const uid = newUid();
  const pc = device(uid);
  await writeBlob(pc.db, uid, state);
  await open(pc);
  expect(await pointerOf(pc.db, uid)).not.toBeNull();
  return { uid, pc, state: await pull(pc) };
}

/** Guarda la diferencia entre lo que el dispositivo cree y lo que quiere. */
const save = (d: Device, from: DataState, to: DataState) => ok(d.cloud.saveChanges(diffState(from, to)));

const withTx = (s: DataState, transactions: Transaction[]): DataState => ({ ...s, transactions });
const editTx = (s: DataState, id: string, patch: object) =>
  withTx(s, s.transactions.map((t) => (t.id === id ? { ...t, ...patch } as Transaction : t)));

/** La invariante central: el read model dice lo mismo que las pantallas. Se mira
 *  ANTES de `pull`, que lo repararía y taparía un guardado mal hecho. */
async function expectConsistent(d: Device, uid: string) {
  const model = await balancesOf(d.db, uid);
  const guardados = Object.values(await monthsOf(d.db, uid)).flatMap((m) => Object.values(m));
  const state = await pull(d);
  expect(state.transactions).toHaveLength(guardados.length);
  state.transactions = guardados;
  const balances = computeBalances(state.accounts, state.transactions);
  for (const a of state.accounts) {
    expect(a.initialBalance + (model.accounts[a.id] ?? 0) / 100).toBeCloseTo(balances[a.id]!, 6);
  }
  const progress = computePlanProgress(state.installmentPlans, state.transactions);
  for (const p of state.installmentPlans) expect((model.plans[p.id] ?? 0) / 100).toBeCloseTo(progress[p.id]!.paid, 6);
  return state;
}

describe('migración', () => {
  it('conserva todos los registros y saldos, y deja el blob intacto', async () => {
    const uid = newUid();
    const d = device(uid);
    await writeBlob(d.db, uid, historia());
    const antes = (await getDocFromServer(doc(d.db, 'users', uid))).data();

    const snapshot = await open(d);

    expect(sameState(snapshot.data, historia())).toBe(true);
    expect(Object.keys(await monthsOf(d.db, uid)).sort()).toEqual(['2020-05', '2024-03', '2026-11', '2026-12', 'sin-fecha']);
    await expectConsistent(d, uid);
    expect((await getDocFromServer(doc(d.db, 'users', uid))).data()).toEqual(antes);
  });

  it('abrir otra vez, o en otro dispositivo, no vuelve a migrar', async () => {
    const { uid, pc } = await migrated();
    const vigente = await pointerOf(pc.db, uid);

    const celular = device(uid);
    await open(celular);
    await open(pc);

    expect(await pointerOf(pc.db, uid)).toBe(vigente);
    expect(sameState(await pull(celular), historia())).toBe(true);
  });

  it('dos dispositivos migrando a la vez: gana uno y los dos ven todo', async () => {
    const uid = newUid();
    const [a, b] = [device(uid), device(uid)];
    await writeBlob(a.db, uid, historia());

    await Promise.all([open(a), open(b)]);

    expect(await pointerOf(a.db, uid)).not.toBeNull();
    expect(sameState(await pull(a), historia())).toBe(true);
    expect(sameState(await pull(b), historia())).toBe(true);
  });

  it('interrumpida: no cambia nada, la app sigue con el blob y luego se completa', async () => {
    const uid = newUid();
    const red = await cable();
    const d = device(uid, { port: red.port });
    await writeBlob(d.db, uid, historia());
    // Un reloj roto hace fallar la escritura del juego nuevo a media migración.
    const real = firestoreFor(uid);
    const sinPermiso = device(uid);
    const original = JSON.stringify;
    JSON.stringify = ((v: unknown, ...r: []) => {
      if (v && typeof v === 'object' && (v as { path?: string }).path === 'months/2026-12') throw new Error('corte');
      return original(v, ...r);
    }) as typeof JSON.stringify;
    let snapshot;
    try { snapshot = await open(sinPermiso); } finally { JSON.stringify = original; }

    expect(sameState(snapshot.data, historia())).toBe(true);
    expect(await pointerOf(real, uid)).toBeNull();
    // Mientras tanto se puede seguir guardando, en el blob.
    const con = withTx(snapshot.data, [...snapshot.data.transactions, gasto('nuevo', '2026-12-20', 5)]);
    expect(await save(sinPermiso, snapshot.data, con)).toBe('saved');

    const luego = await open(d);
    expect(await pointerOf(real, uid)).not.toBeNull();
    expect(sameState(luego.data, con)).toBe(true);
    red.close();
  });

  it('si no se puede leer, falla: nunca se toma por vacío ni se escribe', async () => {
    const uid = newUid();
    const real = firestoreFor(uid);
    await writeBlob(real, uid, historia());
    const red = await cable();
    red.set('cut');
    const d = device(uid, { port: red.port });

    expect(E.isLeft(await d.cloud.loadRecent())).toBe(true);
    expect(E.isLeft(await d.repo.save(base([]))())).toBe(true);
    // Y con señal otra vez, sigue todo.
    red.set('on');
    expect(sameState(await pull(device(uid)), historia())).toBe(true);

    expect(await pointerOf(real, uid)).toBeNull();
    red.close();
  });

  it('una app vieja ya no puede escribir el blob', async () => {
    const { uid } = await migrated();
    await expect(writeBlob(firestoreFor(uid), uid, base([]))).rejects.toThrow(/PERMISSION_DENIED|permission/i);
  });

  it('un perfil leído vacío no pisa lo que otro dispositivo subió después', async () => {
    const uid = newUid();
    const [nuevo, celular] = [device(uid), device(uid)];
    expect(await ok(nuevo.cloud.loadRecent)).toBeNull();
    expect(await ok(celular.cloud.loadRecent)).toBeNull();
    await ok(celular.repo.save(historia()));

    expect(E.isLeft(await nuevo.repo.save(base([]))())).toBe(true);
    expect(sameState(await pull(nuevo), historia())).toBe(true);
  });
});

describe('abrir por partes', () => {
  it('trae lo reciente con lo que falta, y al completar cuadra', async () => {
    const { uid } = await migrated();
    const celular = device(uid);

    const reciente = await open(celular);

    expect(reciente.loadedFrom).toBe('2026-11');
    expect(reciente.data.transactions.map((t) => t.id).sort()).toEqual(['raro', 't3', 't4', 't5']);
    expect(reciente.missing).toEqual({ accounts: { nu: -31010 }, plans: { tv: 30000 } });
    expect(sameState(await pull(celular), historia())).toBe(true);
  });

  it('con copia local solo baja lo que cambió, y ve lo de otros dispositivos', async () => {
    const { uid, pc, state } = await migrated();
    const celular = device(uid);
    await open(celular);
    await pull(celular);
    await save(pc, state, withTx(state, [...state.transactions, gasto('pc', '2020-05-03', 1)]));

    const otraVez = device(uid, { copy: celular.copy });
    const reciente = await open(otraVez);

    expect(reciente.missing!.accounts).toEqual({ nu: -31110 });
    expect((await pull(otraVez)).transactions.map((t) => t.id)).toContain('pc');
    await expectConsistent(otraVez, uid);
  });

  it('una copia local dañada se descarta y se relee', async () => {
    const { uid, pc } = await migrated();
    const meta = (await pc.copy.readMeta(uid))!;
    const mes = (await pc.copy.readDocs(uid, 'all')).find((d) => d.path === 'months/2020-05')!;
    await pc.copy.write(uid, [{ ...mes, records: {}, order: [] }], { ...meta, cursor: Date.now() + 3_600_000 }, false);

    const d = device(uid, { copy: pc.copy });
    await open(d);
    expect(sameState(await pull(d), historia())).toBe(true);
  });

  it('un read model desfasado se repara desde los meses', async () => {
    const { uid, pc } = await migrated();
    const dataset = await pointerOf(pc.db, uid);
    await updateDoc(doc(pc.db, `users/${uid}/datasets/${dataset}/readModels/balances`), { 'accounts.nu': 123, updatedAt: serverTimestamp() });

    const d = device(uid);
    await open(d);
    await pull(d);
    await expectConsistent(d, uid);
  });
});

describe('guardar', () => {
  it('escribe solo el registro y su saldo', async () => {
    const { uid, pc, state } = await migrated();
    expect(await save(pc, state, withTx(state, [...state.transactions, gasto('n', '2026-12-23', 0.1)]))).toBe('saved');
    const after = await expectConsistent(pc, uid);
    expect(after.transactions).toHaveLength(7);
  });

  it('editar quitando un campo lo borra de verdad', async () => {
    const { uid, pc, state } = await migrated();
    const { breakdown: _, ...sin } = state.transactions.find((t) => t.id === 't4') as Transaction & { breakdown: unknown };
    await save(pc, state, withTx(state, state.transactions.map((t) => (t.id === 't4' ? sin as Transaction : t))));
    expect((await monthsOf(pc.db, uid))['2026-12']!['t4']).not.toHaveProperty('breakdown');
  });

  it('cambiar de mes no duplica ni pierde, tampoco a un mes sin cargar', async () => {
    const { uid } = await migrated();
    const d = device(uid);
    const { data } = await open(d); // sin el historial completo
    expect(await save(d, data, editTx(data, 't3', { date: '2020-05-09', amount: 300 }))).toBe('saved');

    const months = await monthsOf(d.db, uid);
    expect(months['2026-11']).toEqual({});
    expect(Object.keys(months['2020-05']!).sort()).toEqual(['t1', 't3']);
    const after = await expectConsistent(d, uid);
    expect(after.transactions).toHaveLength(6);
  });

  it('borrar todo, o importar mucho, entra como un juego nuevo', async () => {
    const { uid, pc, state } = await migrated();
    const muchos = Array.from({ length: 700 }, (_, i) => gasto(`m${i}`, `2023-${String((i % 12) + 1).padStart(2, '0')}-05`, 1));
    const antes = await pointerOf(pc.db, uid);
    const con = withTx(state, [...state.transactions, ...muchos]);
    expect(await save(pc, state, con)).toBe('saved');
    expect(await pointerOf(pc.db, uid)).not.toBe(antes);
    expect((await expectConsistent(pc, uid)).transactions).toHaveLength(706);

    expect(await save(pc, con, withTx(con, []))).toBe('saved');
    expect((await expectConsistent(pc, uid)).transactions).toHaveLength(0);
  });

  it('restaurar reemplaza todo, incluidos los meses que el respaldo no trae', async () => {
    const { uid, pc } = await migrated();
    const respaldo = base([gasto('solo', '2025-01-01', 5)]);
    await ok(pc.repo.save(respaldo));
    expect(sameState(await pull(device(uid)), respaldo)).toBe(true);
    await expectConsistent(pc, uid);
  });

  it('una restauración cortada a la mitad deja vigente lo anterior', async () => {
    const { uid, pc } = await migrated();
    const red = await cable();
    const d = device(uid, { port: red.port });
    await open(d);
    const intento = d.repo.save(base([gasto('solo', '2025-01-01', 5)]))();
    red.set('cut');
    expect(E.isLeft(await intento)).toBe(true);
    expect(sameState(await pull(pc), historia())).toBe(true);
    red.close();
  });
});

describe('dos dispositivos', () => {
  it('registran a la vez: quedan los dos movimientos y el saldo correcto', async () => {
    const { uid, pc, state } = await migrated();
    const celular = device(uid);
    const enCelular = (await open(celular)).data;
    const con = (s: DataState, id: string) => withTx(s, [...s.transactions, gasto(id, '2026-12-23', 10)]);

    await Promise.all([save(pc, state, con(state, 'a')), save(celular, enCelular, con(enCelular, 'b'))]);

    const after = await expectConsistent(pc, uid);
    expect(after.transactions.map((t) => t.id)).toEqual(expect.arrayContaining(['a', 'b']));
  });

  it('editan el mismo: gana el más reciente y el saldo cuadra', async () => {
    const { uid, pc, state } = await migrated();
    const celular = device(uid);
    const viejo = (await open(celular)).data;
    expect(await save(pc, state, editTx(state, 't3', { amount: 300, updatedAt: 50 }))).toBe('saved');

    // Este editó antes, pero su cambio llega después.
    expect(await save(celular, viejo, editTx(viejo, 't3', { amount: 1, updatedAt: 40 }))).toBe('stale');
    expect(await save(celular, viejo, editTx(viejo, 't3', { amount: 400, updatedAt: 60 }))).toBe('saved');

    const after = await expectConsistent(pc, uid);
    expect(after.transactions.find((t) => t.id === 't3')!.amount).toBe(400);
  });

  it('uno edita lo que el otro borró: no revive', async () => {
    const { uid, pc, state } = await migrated();
    const celular = device(uid);
    const viejo = (await open(celular)).data;
    await save(pc, state, { ...withTx(state, state.transactions.filter((t) => t.id !== 't3')), tombstones: [...state.tombstones, { id: 't3', deletedAt: 5 }] });

    expect(await save(celular, viejo, editTx(viejo, 't3', { amount: 1, updatedAt: 99 }))).toBe('stale');

    const after = await expectConsistent(celular, uid);
    expect(after.transactions.map((t) => t.id)).not.toContain('t3');
  });

  it('los dos borran el mismo: el saldo se mueve una vez', async () => {
    const { uid, pc, state } = await migrated();
    const celular = device(uid);
    const viejo = (await open(celular)).data;
    const sin = (s: DataState) => withTx(s, s.transactions.filter((t) => t.id !== 't3'));
    await save(pc, state, sin(state));
    await save(celular, viejo, sin(viejo));
    await expectConsistent(pc, uid);
  });

  it('uno restaura un respaldo: el otro se entera antes de guardar encima', async () => {
    const { uid, pc } = await migrated();
    const celular = device(uid);
    const viejo = (await open(celular)).data;
    await ok(pc.repo.save(base([gasto('solo', '2025-01-01', 5)])));

    expect(await save(celular, viejo, withTx(viejo, [...viejo.transactions, gasto('n', '2026-12-23', 1)]))).toBe('stale');
    expect((await pull(celular)).transactions.map((t) => t.id)).toEqual(['solo']);
  });
});

describe('mala conexión', () => {
  it('se guardó pero la confirmación se perdió: reenviar no duplica ni mueve dos veces el saldo', async () => {
    const { uid, state } = await migrated();
    const red = await cable();
    const d = device(uid, { port: red.port, saveTimeoutMs: 2500 });
    const { data } = await open(d);
    const con = withTx(data, [...data.transactions, gasto('n', '2026-12-23', 10)]);

    // Deja pasar la lectura y pierde lo que responda la escritura.
    const envio = d.cloud.saveChanges(diffState(data, con))();
    const real = firestoreFor(uid);
    for (let i = 0; i < 200; i += 1) {
      if ((await monthsOf(real, uid))['2026-12']?.['n']) { red.set('lose-replies'); break; }
    }
    await envio;
    red.set('on');

    expect(await save(d, data, con)).toBe('saved');
    expect(await save(d, data, con)).toBe('saved');
    const after = await expectConsistent(d, uid);
    expect(after.transactions).toHaveLength(state.transactions.length + 1);
    red.close();
  });

  it('sin señal abre con la copia local, y lo registrado se envía al reabrir', async () => {
    const { uid, pc } = await migrated();
    const red = await cable();
    red.set('cut');
    const d = device(uid, { port: red.port, copy: pc.copy, openTimeoutMs: 3000 });

    const offline = await open(d);
    expect(offline.source).toBe('device');
    expect(sameState(offline.data, historia())).toBe(true);
    const con = withTx(offline.data, [...offline.data.transactions, gasto('n', '2026-12-23', 10)]);
    const cambios = diffState(offline.data, con);
    await d.cloud.stash(cambios)();
    const fallo = await d.cloud.saveChanges(cambios)();
    expect(E.isLeft(fallo) && fallo.left._tag).toBe('Offline');

    // Se cierra la app y se vuelve a abrir ya con señal.
    const reabierta = device(uid, { copy: d.copy });
    const { data, pending } = await open(reabierta);
    const { apply } = resolveAgainst(pending, data);
    expect(await save(reabierta, data, applyChanges(data, apply))).toBe('saved');
    expect((await expectConsistent(reabierta, uid)).transactions).toHaveLength(7);
    red.close();
  });

  it('un servidor que no contesta no deja la app esperando', async () => {
    const { uid, pc } = await migrated();
    const red = await cable();
    red.set('silent');
    const d = device(uid, { port: red.port, copy: pc.copy, openTimeoutMs: 1000 });
    expect((await open(d)).source).toBe('device');
    red.close();
  });

  it('un pendiente de un mes viejo carga el historial antes de confrontarlo', async () => {
    const { uid, pc, state } = await migrated();
    await pc.cloud.stash(diffState(state, editTx(state, 't1', { amount: 20, updatedAt: 9 })))();
    const d = device(uid, { copy: pc.copy });
    const snapshot = await open(d);
    expect(snapshot.missing).toBeNull();
    expect(resolveAgainst(snapshot.pending, snapshot.data).apply).toHaveLength(1);
  });
});

describe('reglas', () => {
  it('nadie lee ni escribe lo de otro, ni sin sesión', async () => {
    const { uid } = await migrated();
    const ajeno = firestoreFor(newUid());
    for (const path of [`users/${uid}`, `users/${uid}/meta/current`, `users/${uid}/datasets/x/months/2026-12`]) {
      await expect(getDocFromServer(doc(ajeno, path))).rejects.toThrow();
      await expect(setDoc(doc(ajeno, path), { dataset: 'x', updatedAt: serverTimestamp() })).rejects.toThrow();
    }
  });

  it('las otras apps del proyecto (Tareas y Hábitos) conservan su acceso, y solo a lo suyo', async () => {
    const uid = newUid();
    const [propio, ajeno] = [firestoreFor(uid), firestoreFor(newUid())];
    for (const path of [`todo/${uid}/tasks/t1`, `habits/${uid}/entries/e1`, `habits/${uid}/meta/m`]) {
      await setDoc(doc(propio, path), { x: 1 });
      expect((await getDocFromServer(doc(propio, path))).data()).toEqual({ x: 1 });
      await expect(getDocFromServer(doc(ajeno, path))).rejects.toThrow();
      await deleteDoc(doc(propio, path));
    }
  });

  it('no se borra nada, y la hora la pone el servidor', async () => {
    const { uid, pc } = await migrated();
    const dataset = await pointerOf(pc.db, uid);
    const mes = doc(pc.db, `users/${uid}/datasets/${dataset}/months/2026-12`);
    await expect(deleteDoc(mes)).rejects.toThrow();
    await expect(deleteDoc(doc(pc.db, 'users', uid))).rejects.toThrow();
    await expect(deleteDoc(doc(pc.db, `users/${uid}/meta/current`))).rejects.toThrow();
    await expect(updateDoc(mes, { updatedAt: new Date(0) })).rejects.toThrow();
  });
});
