/* La copia local de lo que hay en Firestore, y la cola de lo que falta enviar.

   Viven en el mismo IndexedDB que las demás claves del dispositivo, una entrada
   por documento, para reescribir solo los que cambiaron:

     cloud:{uid}:meta          qué juego de datos es, hasta cuándo está al día
     cloud:{uid}:doc:{path}    un documento tal como está en el servidor
     cloud:{uid}:pending       cambios de este dispositivo sin confirmar

   La copia es desechable: solo ahorra lecturas y sirve para abrir sin conexión.
   Por eso ninguna función lanza — si IndexedDB falla, se trabaja sin copia. La
   cola NO es desechable: `writePending` avisa si no pudo. */

import type { Effect } from '../../domain/effect';
import type { RecordChange } from '../../domain/state-diff';
import { openDb } from '../indexed-db';
import type { CloudDoc } from './layout';

export type CopyMeta = {
  readonly dataset: string;
  /** `updatedAt` más reciente que ya está incluido (epoch en ms). */
  readonly cursor: number;
  /** Cuándo se puso vigente el juego de datos: antes de eso nadie lo escribió. */
  readonly birth: number;
  readonly balances: Effect;
  /** Todos los documentos que la forman: si falta uno, la copia no sirve. */
  readonly paths: readonly string[];
};

/** Meses desde `from`, o anteriores a `before`. El catálogo va con los recientes. */
export type DocRange = 'all' | { readonly from: string } | { readonly before: string };

export type LocalCopy = {
  readonly readMeta: (uid: string) => Promise<CopyMeta | null>;
  readonly readDocs: (uid: string, range: DocRange) => Promise<CloudDoc[]>;
  /** `replace` tira lo que hubiera antes. `false` = no se pudo escribir. */
  readonly write: (uid: string, docs: readonly CloudDoc[], meta: CopyMeta, replace: boolean) => Promise<boolean>;
  readonly drop: (uid: string) => Promise<void>;
  readonly readPending: (uid: string) => Promise<RecordChange[]>;
  readonly writePending: (uid: string, changes: readonly RecordChange[]) => Promise<boolean>;
};

const STORE = 'state';
const PREFIX = 'cloud:';
const metaKey = (uid: string) => `${PREFIX}${uid}:meta`;
const pendingKey = (uid: string) => `${PREFIX}${uid}:pending`;
const docKey = (uid: string, path: string) => `${PREFIX}${uid}:doc:${path}`;
const END = '\uffff';

async function withStore<A>(
  mode: IDBTransactionMode,
  body: (store: IDBObjectStore) => IDBRequest<A> | void,
): Promise<A | undefined> {
  const db = await openDb();
  try {
    return await new Promise<A | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = body(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const quietly = async <A>(task: () => Promise<A>, fallback: A): Promise<A> => {
  try {
    return await task();
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('Copia local no disponible:', e);
    return fallback;
  }
};

const getRange = async (lower: string, upper: string, upperOpen = false): Promise<CloudDoc[]> =>
  (await withStore<CloudDoc[]>('readonly', (s) =>
    s.getAll(IDBKeyRange.bound(lower, upper, false, upperOpen)) as IDBRequest<CloudDoc[]>)) ?? [];

export const indexedDbLocalCopy: LocalCopy = {
  readMeta: (uid) =>
    quietly(async () => (await withStore<CopyMeta>('readonly', (s) => s.get(metaKey(uid)))) ?? null, null),

  readDocs: (uid, range) =>
    quietly(async () => {
      const root = docKey(uid, '');
      if (range === 'all') return getRange(root, root + END);
      if ('before' in range) return getRange(docKey(uid, 'months/'), docKey(uid, `months/${range.before}`), true);
      const [catalog, months] = await Promise.all([
        getRange(docKey(uid, 'catalog/'), docKey(uid, 'catalog/') + END),
        getRange(docKey(uid, `months/${range.from}`), docKey(uid, 'months/') + END),
      ]);
      return [...catalog, ...months];
    }, []),

  // Una sola transacción: la copia y su `meta` cambian juntas o no cambian.
  write: (uid, docs, meta, replace) =>
    quietly(async () => {
      await withStore('readwrite', (s) => {
        if (replace) s.delete(IDBKeyRange.bound(docKey(uid, ''), docKey(uid, '') + END));
        for (const doc of docs) s.put(doc, docKey(uid, doc.path));
        s.put(meta, metaKey(uid));
      });
      return true;
    }, false),

  drop: (uid) =>
    quietly(async () => {
      await withStore('readwrite', (s) => {
        s.delete(metaKey(uid));
        s.delete(IDBKeyRange.bound(docKey(uid, ''), docKey(uid, '') + END));
      });
    }, undefined),

  readPending: (uid) =>
    quietly(async () => (await withStore<RecordChange[]>('readonly', (s) => s.get(pendingKey(uid)))) ?? [], []),

  writePending: (uid, changes) =>
    quietly(async () => {
      await withStore('readwrite', (s) => {
        if (changes.length === 0) s.delete(pendingKey(uid));
        else s.put(changes, pendingKey(uid));
      });
      return true;
    }, false),
};

/** Al cerrar sesión: no dejar los datos en un navegador que puede ser ajeno. La
 *  cola de pendientes se conserva, porque no existe en ningún otro lado. */
export const clearLocalCopies = (): Promise<void> =>
  quietly(async () => {
    await withStore('readwrite', (s) => {
      const cursor = s.openCursor(IDBKeyRange.bound(PREFIX, PREFIX + END));
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) return;
        if (!String(at.key).endsWith(':pending')) at.delete();
        at.continue();
      };
    });
  }, undefined);

/** Para test, y para trabajar sin IndexedDB. */
export function inMemoryLocalCopy(): LocalCopy & { pending: () => readonly RecordChange[] } {
  let meta: CopyMeta | null = null;
  let docs = new Map<string, CloudDoc>();
  let pending: readonly RecordChange[] = [];
  return {
    pending: () => pending,
    readMeta: async () => meta,
    readDocs: async (_uid, range) =>
      [...docs.values()].filter(({ path }) => {
        if (range === 'all') return true;
        if ('before' in range) return path.startsWith('months/') && path < `months/${range.before}`;
        return !path.startsWith('months/') || path >= `months/${range.from}`;
      }),
    write: async (_uid, next, nextMeta, replace) => {
      if (replace) docs = new Map();
      for (const doc of next) docs.set(doc.path, structuredClone(doc));
      meta = structuredClone(nextMeta);
      return true;
    },
    drop: async () => { meta = null; docs = new Map(); },
    readPending: async () => structuredClone([...pending]),
    writePending: async (_uid, changes) => { pending = structuredClone([...changes]); return true; },
  };
}
