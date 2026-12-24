/* El guardado con sesión de Google: mantiene de acuerdo la pantalla, la cola de
   este dispositivo y Firestore.

   La idea es una sola: `synced` es lo último que se sabe que está en Firestore,
   y **lo que difiera de `synced` es lo que falta guardar**. Con eso:

   - guardar es mandar la diferencia, y si sale bien `synced` avanza;
   - si falla no hay nada que deshacer: la diferencia sigue ahí y se reintenta;
   - al leer datos nuevos, la diferencia se vuelve a aplicar encima.

   La diferencia se anota en el dispositivo ANTES de mandarla, para que registrar
   algo sin señal y cerrar la app no lo pierda.

   Todo lo que habla con Firestore va en una sola fila (`enqueue`): una lectura
   que empezó antes de un guardado y termina después lo desharía en pantalla. */

import * as E from 'fp-ts/Either';
import {
  CHANGED_ELSEWHERE_MESSAGE, LOAD_FAILED_MESSAGE, SAVED_ON_DEVICE_MESSAGE, messageFor,
} from '../shared/domain/errors';
import type { HiloError } from '../shared/domain/errors';
import type { CloudSync } from '../shared/domain/ports';
import { COLLECTIONS, applyChanges, diffState, resolveAgainst } from '../shared/domain/state-diff';
import type { RecordChange } from '../shared/domain/state-diff';
import type { DataState } from '../shared/domain/types';
import { persist, persistChanges } from './application/persist';
import type { Deps } from './dependencies';
import { runRTE } from './run';
import { selectDataState } from './store';
import type { HiloStoreApi } from './store';

/** Al volver a la app no se relee si ya se leyó hace menos de esto. */
export const REFRESH_EVERY_MS = 30_000;
/** Cada cuánto se reintenta lo pendiente, además de al recuperar la señal. */
export const RETRY_EVERY_MS = 30_000;
/** Los cambios masivos (importar, borrar todo) no van a la cola del dispositivo. */
const STASH_LIMIT = 300;
/** Cede el paso a que Inicio se pinte antes de bajar el resto del historial. */
const HISTORY_DELAY_MS = 50;

export type CloudSyncHandle = {
  /** Alguna de las colecciones cambió. */
  readonly onChange: () => void;
  /** Terminó la hidratación: falta el resto del historial. */
  readonly onLoaded: () => void;
  readonly stop: () => void;
};

export function startCloudSync(store: HiloStoreApi, deps: Deps, cloud: CloudSync): CloudSyncHandle {
  let stopped = false;
  let queue: Promise<void> = Promise.resolve();
  let stashing: Promise<boolean> = Promise.resolve(true);
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let lastPull = 0;
  let flushQueued = false;
  /** El usuario cambió algo desde el último guardado bueno. Sin esto, un perfil
   *  nuevo subiría la demo sin que nadie la tocara. */
  let dirty = false;
  let replacesDone = store.getState().replaceRequests;

  const enqueue = (job: () => Promise<void>): void => {
    queue = queue.then(() => (stopped ? undefined : job())).catch((e) => {
      // eslint-disable-next-line no-console
      console.error('Fallo inesperado al sincronizar:', e);
    });
  };

  const mustReplace = (): boolean => {
    const { synced, replaceRequests } = store.getState();
    return synced === null || replaceRequests !== replacesDone;
  };

  const unsent = (): RecordChange[] => {
    const state = store.getState();
    return state.synced ? diffState(state.synced, selectDataState(state)) : [];
  };

  const stash = (): void => {
    if (mustReplace()) return;
    const changes = unsent();
    if (changes.length > STASH_LIMIT) return;
    // En fila: dos escrituras traslapadas podrían dejar la más vieja.
    stashing = stashing.then(() => cloud.stash(changes)());
  };

  const retryLater = (): void => {
    if (retryTimer || stopped) return;
    retryTimer = setTimeout(() => { retryTimer = null; wake(); }, RETRY_EVERY_MS);
  };

  const reportFailure = async (error: HiloError): Promise<void> => {
    // El toast es un texto fijo; la causa real solo se ve aquí.
    // eslint-disable-next-line no-console
    console.error('Fallo al guardar en Firestore:', error);
    const kept = !mustReplace() && unsent().length <= STASH_LIMIT && (await stashing);
    store.getState().setToast(error._tag === 'Offline' && kept ? SAVED_ON_DEVICE_MESSAGE : messageFor(error));
    retryLater();
  };

  /** Pone lo que dice el servidor, con lo que falta por enviar encima. */
  const adopt = (server: DataState): number => {
    const state = store.getState();
    // Un respaldo recién restaurado manda sobre lo que haya en el servidor.
    if (state.replaceRequests !== replacesDone) return 0;
    const current = selectDataState(state);
    const { apply, conflicts } = resolveAgainst(state.synced ? diffState(state.synced, current) : [], server);
    const next = applyChanges(server, apply);
    // Solo se tocan las colecciones que de verdad cambiaron: reemplazar 16 mil
    // movimientos por otros iguales obligaría a recalcular toda la pantalla.
    const changed = new Set(diffState(current, next).map((c) => c.collection));
    store.setState({
      ...Object.fromEntries(COLLECTIONS.filter((c) => changed.has(c)).map((c) => [c, next[c]])),
      synced: server,
      historyReady: true,
      historyFailed: false,
      missing: null,
      loadedFrom: null,
    });
    return conflicts.length;
  };

  const pull = async (): Promise<boolean> => {
    const result = await cloud.pull();
    if (stopped) return false;
    if (E.isLeft(result)) {
      // eslint-disable-next-line no-console
      console.warn('No se pudieron traer los datos más recientes:', result.left);
      if (!store.getState().historyReady) store.setState({ historyFailed: true });
      retryLater();
      return false;
    }
    lastPull = deps.clock();
    if (result.right && adopt(result.right) > 0) store.getState().setToast(CHANGED_ELSEWHERE_MESSAGE);
    return true;
  };

  const replaceAll = async (): Promise<boolean> => {
    const state = store.getState();
    const snapshot = selectDataState(state);
    const result = await runRTE(persist(snapshot), deps);
    if (stopped) return false;
    if (E.isLeft(result)) {
      await reportFailure(result.left);
      // Un perfil nuevo que dejó de estar vacío: otro dispositivo subió datos
      // reales, y esos ganan sobre la demo.
      if (result.left._tag !== 'Offline' && state.synced === null) await pull();
      return false;
    }
    replacesDone = state.replaceRequests;
    store.setState({ synced: snapshot });
    return true;
  };

  const sendChanges = async (): Promise<boolean> => {
    const snapshot = selectDataState(store.getState());
    const changes = unsent();
    if (changes.length === 0) return true;
    await stashing;
    const result = await runRTE(persistChanges(changes), deps);
    if (stopped) return false;
    if (E.isLeft(result)) {
      await reportFailure(result.left);
      // Con señal, un rechazo suele ser que esta sesión quedó atrás (p. ej. otro
      // dispositivo terminó la migración): se relee y se reintenta después.
      if (result.left._tag !== 'Offline') await pull();
      return false;
    }
    if (result.right === 'saved') { store.setState({ synced: snapshot }); return true; }
    // Otro dispositivo se adelantó: `pull` descarta lo que ya no procede.
    store.getState().setToast(CHANGED_ELSEWHERE_MESSAGE);
    return pull();
  };

  const flush = async (): Promise<void> => {
    flushQueued = false;
    // Más de una vuelta solo si el usuario siguió cambiando cosas mientras tanto.
    for (let turn = 0; turn < 10; turn += 1) {
      const { loaded, loadFailed } = store.getState();
      if (!loaded || loadFailed || !dirty) return;
      dirty = false;
      if (!(await (mustReplace() ? replaceAll() : sendChanges()))) { dirty = true; return; }
      stash();
    }
  };

  const requestFlush = (): void => {
    if (flushQueued) return;
    flushQueued = true;
    enqueue(flush);
  };

  /** Volvió la señal, o la app volvió a primer plano. */
  const wake = (): void => {
    const { loaded, loadFailed, synced, historyReady } = store.getState();
    if (stopped || !loaded || loadFailed) return;
    if (dirty) requestFlush();
    if (synced && (!historyReady || deps.clock() - lastPull >= REFRESH_EVERY_MS)) {
      enqueue(async () => {
        // No se relee encima de algo que no se pudo mandar.
        if (!dirty) await pull();
      });
    }
  };

  const onVisible = () => { if (document.visibilityState === 'visible') wake(); };
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', onVisible);

  return {
    onChange: () => {
      const { loaded, loadFailed, setToast } = store.getState();
      if (!loaded) return;
      if (loadFailed) { setToast(LOAD_FAILED_MESSAGE); return; }
      // Adoptar lo del servidor también cambia las colecciones, pero no deja nada
      // que mandar.
      if (!mustReplace() && unsent().length === 0) { stash(); return; }
      dirty = true;
      stash();
      requestFlush();
    },
    onLoaded: () => {
      if (store.getState().loadFailed || !store.getState().synced) return;
      setTimeout(() => enqueue(async () => { await pull(); }), HISTORY_DELAY_MS);
    },
    stop: () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
