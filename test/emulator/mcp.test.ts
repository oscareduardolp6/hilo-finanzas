/* El MCP (`mcp/`) contra Firestore de verdad (emulador + `firestore.rules`),
   conviviendo con la app. Lo que se cuida: que nunca toque lo que ya existe, que
   un reintento no cuente doble y que los saldos sigan cuadrando.

   Ojo: el emulador es más permisivo que producción (acepta `beginTransaction`
   con sesión de usuario; producción no). */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFirestore } from '../../mcp/src/firestore/client';
import { createServer } from '../../mcp/src/mcp/server';
import { computeBalances } from '../../src/features/accounts/domain/balance';
import { computePlanProgress } from '../../src/features/installments/domain/progress';
import { isPending } from '../../src/shared/domain/pending';
import { diffState } from '../../src/shared/domain/state-diff';
import type { DataState, Transaction } from '../../src/shared/domain/types';
import { HOST, NOW, PORT, balancesOf, closeAll, device, monthsOf, newUid, ok, open, pull, writeBlob } from './helpers';

const base = (): DataState => ({
  accounts: [
    { id: 'nu', name: 'Nu', type: 'debito', color: '#000', initialBalance: 5000 },
    { id: 'amex', name: 'Amex', type: 'credito', color: '#111', initialBalance: 0 },
  ],
  categories: [
    { id: 'comida', name: 'Comida', icon: 'x', color: '#000', type: 'expense' },
    { id: 'sueldo', name: 'Sueldo', icon: 'x', color: '#000', type: 'income' },
  ],
  transactions: [
    { id: 'viejo', type: 'expense', accountId: 'nu', categoryId: 'comida', amount: 250.55, date: '2026-12-10', description: 'Súper', store: 'Oxxo', createdAt: 1, updatedAt: 1, breakdown: { items: [{ id: 'i', description: 'x', amount: 1 }], discounts: [] } } as unknown as Transaction,
    { id: 'de.antes-raro', type: 'transfer', fromAccountId: 'nu', toAccountId: 'amex', amount: 500, date: '2026-12-02', description: '', taggedAsExpense: false, createdAt: 2 } as Transaction,
  ],
  installmentPlans: [
    { id: 'tv', description: 'TV', totalAmount: 900, installmentsCount: 3, categoryId: 'comida', startDate: '2026-01-01' },
    { id: 'pagado', description: 'Silla', totalAmount: 100, installmentsCount: 1, categoryId: 'comida', startDate: '2026-01-01', completedAt: 5 },
  ],
  tombstones: [], benefitPrograms: [],
});

const jwt = (uid: string) => {
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${part({ alg: 'none', typ: 'JWT' })}.${part({
    iss: 'https://securetoken.google.com/demo-hilo', aud: 'demo-hilo', sub: uid, user_id: uid, iat: now, auth_time: now, exp: now + 3600, firebase: { sign_in_provider: 'google.com', identities: {} },
  })}.`;
};

/** Las herramientas como las llama Claude. `as`: con qué sesión entra. */
function claude(uid: string, as = uid) {
  const db = createFirestore({ baseUrl: `http://${HOST}:${PORT}`, projectId: 'demo-hilo', idToken: jwt(as) });
  const { tools } = createServer({ db, uid, now: () => NOW });
  return (name: string, args: Record<string, unknown> = {}) => tools.find((t) => t.name === name)!.run(args);
}

let uid: string;
let pc: ReturnType<typeof device>;
let antes: DataState;
let call: ReturnType<typeof claude>;

beforeEach(async () => {
  uid = newUid();
  pc = device(uid);
  await writeBlob(pc.db, uid, base());
  await open(pc);
  antes = await pull(pc);
  call = claude(uid);
});
afterEach(async () => { vi.unstubAllGlobals(); await closeAll(); });
afterAll(closeAll);

const guardados = async () => Object.values(await monthsOf(pc.db, uid)).flatMap((m) => Object.values(m));
const nuevos = async () => (await guardados()).filter((t) => t.source?.via === 'claude');

/** Los saldos guardados dicen lo mismo que las pantallas, y nada de lo anterior
 *  cambió ni un campo. */
async function expectIntact() {
  const model = await balancesOf(pc.db, uid);
  const todos = await guardados();
  const pantalla = computeBalances(antes.accounts, todos);
  for (const a of antes.accounts) expect(a.initialBalance + (model.accounts[a.id] ?? 0) / 100).toBeCloseTo(pantalla[a.id]!, 6);
  const avance = computePlanProgress(antes.installmentPlans, todos);
  for (const p of antes.installmentPlans) expect((model.plans[p.id] ?? 0) / 100).toBeCloseTo(avance[p.id]!.paid, 6);
  for (const t of antes.transactions) expect(todos.find((x) => x.id === t.id)).toEqual(t);
  const state = await pull(pc);
  expect(state.transactions).toHaveLength(todos.length);
  expect({ ...state, transactions: [] }).toEqual({ ...antes, transactions: [] });
  return state;
}

const gasto = { monto: 99.9, cuenta_id: 'nu', categoria_id: 'comida', tienda: ' OXXO ', descripcion: 'Café' };

describe('consultar', () => {
  it('el catálogo trae ids, la fecha de México y solo los planes activos', async () => {
    const catalogo = JSON.parse((await call('ver_catalogo')).text);
    expect(catalogo.hoy).toBe('2026-12-23');
    expect(catalogo.cuentas.map((c: { id: string }) => c.id)).toEqual(['nu', 'amex']);
    expect(catalogo.categorias_ingreso).toEqual([{ id: 'sueldo', nombre: 'Sueldo' }]);
    expect(catalogo.planes_msi_activos.map((p: { id: string }) => p.id)).toEqual(['tv']);
  });

  it('los saldos son los de la app', async () => {
    const saldos = JSON.parse((await call('consultar_saldos')).text);
    expect(saldos.saldo_total).toBe(4749.45);
    expect(saldos.cuentas.map((c: { saldo: number }) => c.saldo)).toEqual([4249.45, 500]);
  });

  it('analiza lo que la app guardó, y lo recién registrado, sin escribir nada', async () => {
    await call('registrar_gasto', { ...gasto, fecha: '2026-11-04' });
    const despues = await guardados();
    const resumen = JSON.parse((await call('resumen_gastos')).text);
    expect(resumen).toMatchObject({
      periodo: { desde: '2025-12', hasta: '2026-12' }, total: { gasto: 350.45, ingreso: 0 },
      gasto_por_categoria: [{ id: 'comida', nombre: 'Comida', total: 350.45, por_mes: { '2026-11': 99.9, '2026-12': 250.55 } }],
      gasto_por_tienda: [{ total: 350.45, compras: 2 }],
    });
    expect(resumen.meses_sin_movimientos).toHaveLength(11);

    const detalle = JSON.parse((await call('buscar_movimientos', { desde: '2026-11-01', hasta: '2026-12-31', categoria_id: 'comida', limite: 1 })).text);
    expect(detalle).toMatchObject({ encontrados: 2, fuera_por_el_limite: 1, total_gasto: 350.45, movimientos: [{ monto: 250.55, cuenta: 'Nu' }] });
    expect(await guardados()).toEqual(despues);
    await expectIntact();
  });
});

describe('registrar', () => {
  it('un gasto queda con la misma forma que si se hubiera hecho en la app', async () => {
    const { text, isError } = await call('registrar_gasto', gasto);
    expect(isError).toBe(false);
    expect(text).toContain('Nu: $4,149.55');
    const [t] = await nuevos();
    expect(t).toEqual({
      id: expect.stringMatching(/^txn_/), type: 'expense', accountId: 'nu', categoryId: 'comida', store: 'OXXO', amount: 99.9, date: '2026-12-23', description: 'Café',
      installmentPlanId: null, size: null, brand: null, quantity: null, breakdown: null, createdAt: NOW, updatedAt: NOW, source: { via: 'claude', key: expect.any(String) },
    });
    const state = await expectIntact();
    expect(state.transactions.at(-1)!.id).toBe(t!.id);
  });

  it('todos los tipos mueven los saldos y el avance de MSI igual que la app', async () => {
    for (const [tool, args] of [
      ['registrar_ingreso', { monto: 12000, cuenta_id: 'nu', categoria_id: 'sueldo' }],
      ['registrar_transferencia', { monto: 3000, cuenta_origen_id: 'nu', cuenta_destino_id: 'amex' }],
      ['registrar_transferencia', { monto: 10.01, cuenta_origen_id: 'nu', cuenta_destino_id: 'amex', categoria_id: 'comida', tienda: 'Fonda' }],
      ['registrar_transferencia', { monto: 300, cuenta_origen_id: 'nu', cuenta_destino_id: 'amex', plan_msi_id: 'tv' }],
      ['registrar_gasto', { monto: 150.5, cuenta_id: 'amex', plan_msi_id: 'tv' }],
    ] as const) expect((await call(tool, args)).isError).toBe(false);
    const todos = await nuevos();
    expect(todos).toHaveLength(5);
    const transfer = (monto: number) => todos.find((t) => t.amount === monto);
    expect(transfer(3000)).toMatchObject({ taggedAsExpense: false, categoryId: null, store: null });
    expect(transfer(10.01)).toMatchObject({ taggedAsExpense: true, categoryId: 'comida', store: 'Fonda' });
    expect(transfer(300)).toMatchObject({ taggedAsExpense: true, categoryId: 'comida', installmentPlanId: 'tv' });
    await expectIntact();
    expect(JSON.parse((await call('consultar_saldos')).text).planes_msi_activos[0]).toMatchObject({ pagado: 450.5, restante: 449.5 });
  });

  it('el primer movimiento de un mes crea su documento', async () => {
    await call('registrar_gasto', { ...gasto, fecha: '2025-03-04' });
    expect(Object.keys(await monthsOf(pc.db, uid)).sort()).toEqual(['2025-03', '2026-12']);
    await expectIntact();
  });

  it.each([
    ['cuenta inexistente', { cuenta_id: 'bbva' }],
    ['categoría inexistente', { categoria_id: 'x' }],
    ['categoría de ingreso en un gasto', { categoria_id: 'sueldo' }],
    ['sin categoría', { categoria_id: undefined }],
    ['plan inexistente', { plan_msi_id: 'x' }],
    ['plan ya liquidado', { plan_msi_id: 'pagado' }],
    ['monto negativo', { monto: -5 }],
    ['fecha futura', { fecha: '2026-12-24' }],
    ['campo desconocido', { categoria: 'comida' }],
  ])('rechaza sin escribir nada: %s', async (_caso, mal) => {
    await expect(call('registrar_gasto', { ...gasto, ...mal })).rejects.toThrow();
    expect(await nuevos()).toHaveLength(0);
    await expectIntact();
  });

  it('rechaza una transferencia a la misma cuenta', async () => {
    await expect(call('registrar_transferencia', { monto: 5, cuenta_origen_id: 'nu', cuenta_destino_id: 'nu' })).rejects.toThrow(/misma/);
  });
});

describe('reintentos y duplicados', () => {
  it('repetir la misma llamada no cuenta doble', async () => {
    await call('registrar_gasto', gasto);
    const { text } = await call('registrar_gasto', gasto);
    expect(text).toContain('Ya estaba registrado');
    expect(await nuevos()).toHaveLength(1);
    await expectIntact();
  });

  it('la misma llamada varias veces a la vez guarda una sola', async () => {
    await Promise.all([1, 2, 3, 4].map(() => call('registrar_gasto', gasto)));
    expect(await nuevos()).toHaveLength(1);
    await expectIntact();
  });

  it('si la respuesta del guardado se pierde, el reintento reconoce lo que ya hizo', async () => {
    const real = fetch;
    let perdidas = 0;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      const response = await real(...args);
      if (String(args[0]).includes(':commit') && perdidas === 0) { perdidas += 1; throw new TypeError('se cortó'); }
      return response;
    });
    const { text, isError } = await call('registrar_gasto', gasto);
    expect(perdidas).toBe(1);
    expect(isError).toBe(false);
    expect(text).toContain('Ya estaba registrado');
    expect(await nuevos()).toHaveLength(1);
    await expectIntact();
  });

  it('un parecido de la app avisa y no guarda hasta que se confirma', async () => {
    const parecido = { ...gasto, monto: 250.55, fecha: '2026-12-10' };
    const aviso = await call('registrar_gasto', parecido);
    expect(aviso.isError).toBe(true);
    expect(aviso.text).toContain('"repeticion": 2');
    expect(await nuevos()).toHaveLength(0);

    expect((await call('registrar_gasto', { ...parecido, repeticion: 2 })).isError).toBe(false);
    await call('registrar_gasto', { ...parecido, repeticion: 2 });
    expect(await nuevos()).toHaveLength(1);
    expect((await call('registrar_gasto', { ...parecido, repeticion: 2, descripcion: 'Otro' })).isError).toBe(true);
    await expectIntact();
  });

  it('dos compras iguales de verdad: la segunda entra al confirmarla', async () => {
    await call('registrar_gasto', gasto);
    await call('registrar_gasto', { ...gasto, repeticion: 2 });
    expect(await nuevos()).toHaveLength(2);
    await expectIntact();
  });

  it('borrado en la app, se puede volver a registrar', async () => {
    await call('registrar_gasto', gasto);
    const con = await pull(pc);
    const t = con.transactions.find((x) => x.source)!;
    await ok(pc.cloud.saveChanges(diffState(con, { ...con, transactions: con.transactions.filter((x) => x !== t) })));
    expect((await call('registrar_gasto', gasto)).text).toContain('Registrado');
    expect((await nuevos()).map((x) => x.id)).not.toContain(t.id);
  });
});

describe('pendientes de transferir', () => {
  const compra = { cuenta_origen_id: 'nu', cuenta_destino_id: 'amex', categoria_id: 'comida', pendiente: true };
  const pendientes = async () => JSON.parse((await call('consultar_pendientes')).text);

  it('se registran sin mover saldos; consolidar en la app los mueve una sola vez', async () => {
    const saldos = await balancesOf(pc.db, uid);
    const { text } = await call('registrar_transferencia', { ...compra, monto: 200, descripcion: 'Palomitas' });
    expect(text).toContain('Los saldos no cambian');
    await call('registrar_transferencia', { ...compra, monto: 20, descripcion: 'Agua' });
    // Misma cuenta, monto y día que el agua: pide confirmar, como cualquier parecido.
    const dulces = { ...compra, monto: 20, descripcion: 'Dulces' };
    expect((await call('registrar_transferencia', dulces)).isError).toBe(true);
    await call('registrar_transferencia', { ...dulces, repeticion: 2 });

    expect(await nuevos()).toHaveLength(3);
    expect((await balancesOf(pc.db, uid)).accounts).toEqual(saldos.accounts);
    expect(await pendientes()).toMatchObject({ total_por_transferir: 240, transferencias: [{ de: 'Nu', a: 'Amex', total: 240 }] });
    const con = await expectIntact();

    const hechas = con.transactions.map((t) => (isPending(t) ? { ...t, pending: false, updatedAt: NOW + 1 } : t));
    const cambios = diffState(con, { ...con, transactions: hechas });
    await ok(pc.cloud.saveChanges(cambios));
    await ok(pc.cloud.saveChanges(cambios));
    const despues = await balancesOf(pc.db, uid);
    expect(despues.accounts['nu']).toBe(saldos.accounts['nu']! - 24000);
    expect(despues.accounts['amex']).toBe(saldos.accounts['amex']! + 24000);
    expect(await pendientes()).toMatchObject({ total_por_transferir: 0 });

    // Reintentar el registro original no revive el pendiente.
    expect((await call('registrar_transferencia', { ...compra, monto: 200, descripcion: 'Palomitas' })).text).toContain('Ya estaba registrado');
    expect(await nuevos()).toHaveLength(3);
    await expectIntact();
  });

  it('un abono MSI pendiente avanza el plan sin mover cuentas', async () => {
    const saldos = await balancesOf(pc.db, uid);
    await call('registrar_transferencia', { monto: 300, cuenta_origen_id: 'nu', cuenta_destino_id: 'amex', plan_msi_id: 'tv', pendiente: true });
    expect(await balancesOf(pc.db, uid)).toMatchObject({ accounts: saldos.accounts, plans: { tv: 30000 } });
    await expectIntact();
  });

  it('sin la marca, el campo no se escribe; un gasto no la acepta', async () => {
    await call('registrar_transferencia', { ...compra, monto: 7, pendiente: false });
    expect((await nuevos())[0]).not.toHaveProperty('pending');
    await expect(call('registrar_gasto', { ...gasto, pendiente: true })).rejects.toThrow(/desconocido/);
    await expect(call('registrar_transferencia', { ...compra, monto: 8, pendiente: 'sí' })).rejects.toThrow(/true o false/);
  });
});

describe('junto con la app', () => {
  it('escribiendo a la vez no se pierde nada y los saldos cuadran', async () => {
    let state = antes;
    const app = async () => {
      for (let i = 0; i < 5; i += 1) {
        const next = { ...state, transactions: [...state.transactions, { id: `app${i}`, type: 'expense', accountId: 'nu', categoryId: 'comida', amount: 1.1 + i, date: '2026-12-20', description: '', createdAt: 3, updatedAt: 3 } as Transaction] };
        await ok(pc.cloud.saveChanges(diffState(state, next)));
        state = next;
      }
    };
    const worker = async () => {
      for (let i = 0; i < 5; i += 1) await call('registrar_gasto', { ...gasto, monto: 20 + i });
    };
    await Promise.all([app(), worker()]);
    expect(await guardados()).toHaveLength(antes.transactions.length + 10);
    await expectIntact();
  });

  it('editarlo en la app conserva la marca de origen', async () => {
    await call('registrar_gasto', gasto);
    const con = await pull(pc);
    const editado = con.transactions.map((t) => (t.source ? { ...t, amount: 5, updatedAt: NOW + 1 } : t));
    await ok(pc.cloud.saveChanges(diffState(con, { ...con, transactions: editado })));
    expect(await nuevos()).toMatchObject([{ amount: 5, source: { via: 'claude' } }]);
    await expectIntact();
  });
});

describe('sin permiso', () => {
  it('la sesión de otra persona no lee ni escribe', async () => {
    const intruso = claude(uid, newUid());
    await expect(intruso('ver_catalogo')).rejects.toThrow(/PERMISSION_DENIED/);
    await expect(intruso('resumen_gastos')).rejects.toThrow(/PERMISSION_DENIED/);
    await expect(intruso('buscar_movimientos', { desde: '2026-12-01', hasta: '2026-12-31' })).rejects.toThrow(/PERMISSION_DENIED/);
    await expect(intruso('registrar_gasto', gasto)).rejects.toThrow(/PERMISSION_DENIED/);
    await expectIntact();
  });

  it('una cuenta sin datos no se confunde con una vacía', async () => {
    const nadie = newUid();
    await expect(claude(nadie)('registrar_gasto', gasto)).rejects.toThrow(/No hay datos/);
    await expect(claude(nadie)('resumen_gastos')).rejects.toThrow(/No hay datos/);
  });
});
