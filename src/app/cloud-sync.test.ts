/* El guardado con sesión, de punta a punta en el store: qué se manda, qué se ve
   mientras falta historial y qué pasa sin conexión. La red es de mentira
   (`fake-cloud.ts`); Firestore de verdad se prueba en `test/emulator/`. */

import * as TE from 'fp-ts/TaskEither';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectBalances, selectEditingAccountCanDelete } from '../features/accounts/store/selectors';
import { selectPlanProgress } from '../features/installments/store/selectors';
import { CHANGED_ELSEWHERE_MESSAGE, SAVED_ON_DEVICE_MESSAGE } from '../shared/domain/errors';
import type { DataState, Transaction } from '../shared/domain/types';
import {
  fakeDownloadGateway, fakeGatewayLog, inMemoryHideBalancesRepository, inMemoryOcrSettingsRepository, inMemoryStateRepository,
} from '../shared/infrastructure/in-memory';
import { fakeCloud, fakeServer } from '../test/fake-cloud';
import type { FakeCloud, FakeServer } from '../test/fake-cloud';
import { createDeps } from './dependencies';
import { subscribePersistence } from './persistence';
import { createHiloStore, selectDataState } from './store';

const gasto = (id: string, date: string, amount: number, extra: object = {}): Transaction => ({
  id, type: 'expense', accountId: 'nu', categoryId: 'c', amount, date, description: id, createdAt: 1, updatedAt: 1, ...extra,
} as Transaction);

const historia = (): DataState => ({
  accounts: [
    { id: 'nu', name: 'Nu', type: 'debito', color: '#000', initialBalance: 1000 },
    { id: 'otra', name: 'Otra', type: 'debito', color: '#000', initialBalance: 0 },
  ],
  categories: [],
  transactions: [
    gasto('v1', '2020-01-01', 100, { installmentPlanId: 'tv' }), gasto('v2', '2021-01-01', 1, { accountId: 'otra' }),
    gasto('n1', '2026-12-01', 50), gasto('n2', '2026-12-02', 25),
  ],
  installmentPlans: [{ id: 'tv', description: 'TV', totalAmount: 300, installmentsCount: 3, startDate: '2020-01-01' }],
  tombstones: [],
  benefitPrograms: [],
});

const stops: (() => void)[] = [];
afterEach(() => { stops.splice(0).forEach((stop) => stop()); vi.restoreAllMocks(); });

async function abrir(server: FakeServer, repo: FakeCloud = fakeCloud(server)) {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  let hora = 1_800_000_000_000;
  let n = 0;
  const log = fakeGatewayLog();
  const deps = createDeps({
    stateRepository: repo,
    legacyLocalStateRepository: inMemoryStateRepository({ initial: null }),
    hideBalancesRepository: inMemoryHideBalancesRepository(),
    ocrSettingsRepository: inMemoryOcrSettingsRepository(),
    downloadGateway: fakeDownloadGateway(log),
    clock: () => (hora += 60_000),
    idGenerator: (p) => `${p}_${(n += 1)}`,
  });
  const store = createHiloStore(deps);
  stops.push(subscribePersistence(store, deps));
  await store.getState().hydrateFromRepositories();
  return { store, repo, server, log };
}

/** Un historial que no llega hasta que se suelta. */
function historialLento(server: FakeServer) {
  const repo = fakeCloud(server);
  let soltar = () => {};
  repo.gate = new Promise((resolve) => { soltar = () => { repo.gate = null; resolve(); }; });
  return { repo, soltar: () => soltar() };
}

const ids = (s: { transactions: Transaction[] }) => s.transactions.map((t) => t.id).sort();
const agrega = (store: Awaited<ReturnType<typeof abrir>>['store'], t: Transaction) =>
  store.getState().setTransactions((prev) => [...prev, t]);

describe('abrir por partes', () => {
  it('muestra desde el inicio los saldos y el avance de MSI correctos, y luego completa', async () => {
    const { repo, soltar } = historialLento(fakeServer(historia()));
    const { store } = await abrir(fakeServer(historia()), repo);

    expect(store.getState().historyReady).toBe(false);
    expect(ids(store.getState())).toEqual(['n1', 'n2']);
    expect(selectBalances(store.getState())).toEqual({ nu: 825, otra: -1 });
    expect(selectPlanProgress(store.getState())['tv']!.paid).toBe(100);

    soltar();
    await vi.waitFor(() => expect(store.getState().historyReady).toBe(true));
    expect(ids(store.getState())).toEqual(['n1', 'n2', 'v1', 'v2']);
    expect(selectBalances(store.getState())).toEqual({ nu: 825, otra: -1 });
  });

  it('abrir no escribe nada', async () => {
    const server = fakeServer(historia());
    const { store } = await abrir(server);
    await vi.waitFor(() => expect(store.getState().historyReady).toBe(true));
    expect(server.commits).toEqual([]);
  });

  it('registrar, editar y borrar antes de tener el historial: ni duplica ni descuadra', async () => {
    const server = fakeServer(historia());
    const { repo, soltar } = historialLento(server);
    const { store } = await abrir(server, repo);

    agrega(store, gasto('nuevo', '2026-12-23', 10));
    store.getState().setTransactions((prev) => prev
      .filter((t) => t.id !== 'n2')
      .map((t) => (t.id === 'n1' ? { ...t, date: '2020-01-15', amount: 60, updatedAt: 9 } : t)));
    expect(selectBalances(store.getState())['nu']).toBe(830);

    soltar();
    await vi.waitFor(() => {
      expect(store.getState().historyReady).toBe(true);
      expect(ids(server.state())).toEqual(['n1', 'nuevo', 'v1', 'v2']);
    });
    expect(ids(store.getState())).toEqual(['n1', 'nuevo', 'v1', 'v2']);
    expect(selectBalances(store.getState())['nu']).toBe(830);
    expect(server.balances.accounts['nu']).toBe(-17000);
  });

  it('nada toma el historial a medias por completo', async () => {
    const server = fakeServer(historia());
    const { repo, soltar } = historialLento(server);
    const { store, log } = await abrir(server, repo);

    store.getState().openAccountForm(store.getState().accounts[1]!);
    expect(selectEditingAccountCanDelete(store.getState())).toBe(false);
    store.getState().downloadBackup();
    store.getState().resetTransactions();
    expect(log.downloaded).toEqual([]);
    expect(store.getState().transactions).toHaveLength(2);

    soltar();
    await vi.waitFor(() => expect(log.downloaded).toHaveLength(1));
    const { payload } = log.downloaded[0]! as { payload: { data: DataState } };
    expect(payload.data.transactions).toHaveLength(4);
    await vi.waitFor(() => expect(server.state().transactions).toEqual([]));
    expect(server.state().tombstones).toHaveLength(4);
  });
});

describe('guardar', () => {
  it('manda solo lo que cambió', async () => {
    const server = fakeServer(historia());
    const { store } = await abrir(server);
    agrega(store, gasto('nuevo', '2026-12-23', 10));
    await vi.waitFor(() => expect(server.commits).toHaveLength(1));
    expect(server.commits[0]!.map((c) => c.id)).toEqual(['nuevo']);
  });

  it('dos dispositivos registran sin verse: quedan los dos', async () => {
    const server = fakeServer(historia());
    const [pc, celular] = [await abrir(server), await abrir(server)];
    agrega(pc.store, gasto('pc', '2026-12-23', 1));
    agrega(celular.store, gasto('cel', '2026-12-23', 2));
    await vi.waitFor(() => expect(server.commits).toHaveLength(2));
    expect(ids(server.state())).toEqual(['cel', 'n1', 'n2', 'pc', 'v1', 'v2']);
  });

  it('al volver a primer plano se ve lo del otro dispositivo', async () => {
    const server = fakeServer(historia());
    const [pc, celular] = [await abrir(server), await abrir(server)];
    await vi.waitFor(() => expect(pc.store.getState().historyReady).toBe(true));
    agrega(celular.store, gasto('cel', '2026-12-23', 2));
    await vi.waitFor(() => expect(server.commits).toHaveLength(1));

    document.dispatchEvent(new Event('visibilitychange'));

    await vi.waitFor(() => expect(ids(pc.store.getState())).toContain('cel'));
  });

  it('editar lo que otro borró: avisa, no revive y se pone al día', async () => {
    const server = fakeServer(historia());
    const [pc, celular] = [await abrir(server), await abrir(server)];
    // Que ya haya leído todo: si no, su primera lectura ya vendría sin 'n1'.
    await vi.waitFor(() => expect(celular.store.getState().historyReady).toBe(true));
    pc.store.getState().deleteTransaction('n1');
    await vi.waitFor(() => expect(server.commits).toHaveLength(1));

    celular.store.getState().setTransactions((prev) => prev.map((t) => (t.id === 'n1' ? { ...t, amount: 7, updatedAt: 99 } : t)));

    await vi.waitFor(() => expect(ids(celular.store.getState())).toEqual(['n2', 'v1', 'v2']));
    expect(celular.store.getState().toast).toBe(CHANGED_ELSEWHERE_MESSAGE);
    expect(ids(server.state())).toEqual(['n2', 'v1', 'v2']);
  });

  it('restaurar un respaldo reemplaza todo, aunque falte historial por cargar', async () => {
    const server = fakeServer(historia());
    const { repo, soltar } = historialLento(server);
    const { store } = await abrir(server, repo);
    const respaldo = { ...historia(), transactions: [gasto('solo', '2025-01-01', 5)] };

    store.getState().restoreBackup(respaldo);
    soltar();

    await vi.waitFor(() => expect(ids(server.state())).toEqual(['solo']));
    expect(ids(store.getState())).toEqual(['solo']);
  });

  it('un perfil nuevo no sube la demo hasta el primer cambio real', async () => {
    const server = fakeServer(null);
    const { store } = await abrir(server);
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 80));
    expect(server.docs).toBeNull();

    agrega(store, gasto('primero', '2026-12-23', 1));
    await vi.waitFor(() => expect(ids(server.state())).toContain('primero'));
  });
});

describe('mala conexión', () => {
  it('registrar sin señal queda en el dispositivo y se envía al reconectar', async () => {
    const server = fakeServer(historia());
    const { store, repo } = await abrir(server);
    await vi.waitFor(() => expect(store.getState().historyReady).toBe(true));
    repo.online = false;

    agrega(store, gasto('metro', '2026-12-23', 5));
    await vi.waitFor(() => expect(store.getState().toast).toBe(SAVED_ON_DEVICE_MESSAGE));
    expect(repo.pending.map((c) => c.id)).toEqual(['metro']);
    expect(ids(store.getState())).toContain('metro');

    repo.online = true;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(ids(server.state())).toContain('metro'));
    await vi.waitFor(() => expect(repo.pending).toEqual([]));
    expect(server.state().transactions).toHaveLength(5);
  });

  it('cerrar la app sin señal no pierde lo registrado', async () => {
    const server = fakeServer(historia());
    const primera = await abrir(server);
    primera.repo.online = false;
    agrega(primera.store, gasto('metro', '2026-12-23', 5));
    await vi.waitFor(() => expect(primera.repo.pending).toHaveLength(1));
    stops.splice(0).forEach((stop) => stop());

    const segunda = await abrir(server, fakeCloud(server, { pending: primera.repo.pending }));

    expect(ids(segunda.store.getState())).toContain('metro');
    await vi.waitFor(() => expect(ids(server.state())).toEqual(['metro', 'n1', 'n2', 'v1', 'v2']));
    expect(server.balances.accounts['nu']).toBe(-18000);
  });

  it('el historial que no carga se dice, no se pinta vacío; y se completa al reconectar', async () => {
    const server = fakeServer(historia());
    const repo = fakeCloud(server);
    const { cloud } = repo;
    repo.cloud = { ...cloud, loadRecent: async () => { const r = await cloud.loadRecent(); repo.online = false; return r; } };
    const { store } = await abrir(server, repo);

    await vi.waitFor(() => expect(store.getState().historyFailed).toBe(true));
    expect(store.getState().historyReady).toBe(false);
    expect(selectBalances(store.getState())['nu']).toBe(825);

    repo.online = true;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(store.getState().historyReady).toBe(true));
    expect(store.getState().transactions).toHaveLength(4);
  });

  it('un rechazo definitivo no se disfraza de "sin conexión"', async () => {
    const server = fakeServer(historia());
    const repo = fakeCloud(server);
    repo.cloud = { ...repo.cloud, saveChanges: () => TE.left({ _tag: 'PersistenceError', cause: 'permisos' }) };
    const { store } = await abrir(server, repo);
    agrega(store, gasto('x', '2026-12-23', 5));
    await vi.waitFor(() => expect(store.getState().toast).toBe('No se pudo guardar el cambio localmente'));
    expect(selectDataState(store.getState()).transactions.map((t) => t.id)).toContain('x');
    expect(repo.pending.map((c) => c.id)).toEqual(['x']);
  });
});
