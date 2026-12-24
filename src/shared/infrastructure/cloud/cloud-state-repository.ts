/* El estado en Firestore, un documento por mes. Ver
   agents/plans/movimientos-por-mes-firestore.md.

     users/{uid}                          el blob de antes: respaldo, ya no se escribe
     users/{uid}/meta/current             { dataset }: qué juego de datos está vigente
     users/{uid}/datasets/{id}/months/…   ┐
     users/{uid}/datasets/{id}/catalog/…  ├ ver `layout.ts`
     users/{uid}/datasets/{id}/readModels/balances

   Tres reglas que aquí no se negocian, porque romperlas ya costó datos reales:

   1. **Una lectura fallida nunca es "vacío".** Todo se lee con `…FromServer`:
      `getDocs` sin conexión devuelve una lista vacía SIN error.
   2. **Un guardado normal solo toca los registros que cambiaron**, en una
      transacción que lee antes lo que hay en el servidor.
   3. **Reemplazar todo** (migrar, restaurar, importar) escribe un juego de datos
      NUEVO, lo relee, lo compara y solo entonces mueve el apuntador. Si se corta
      a la mitad, sigue vigente el anterior.

   Guarda la sesión de lectura en memoria (qué documentos ya tiene), así que hay
   una instancia por app, no una por llamada. Quien la usa (`app/cloud-sync.ts`)
   no traslapa llamadas. */

import {
  Bytes, FieldPath, Timestamp, collection, deleteField, doc, documentId, getDocFromServer, getDocsFromServer,
  increment, query, runTransaction, serverTimestamp, setDoc, where, writeBatch,
} from 'firebase/firestore';
import type { DocumentData, DocumentReference, Firestore, QuerySnapshot } from 'firebase/firestore';
import * as TE from 'fp-ts/TaskEither';
import { addEffects, sameEffect, subtractEffects, sumEffects } from '../../domain/effect';
import type { Cents, Effect } from '../../domain/effect';
import { offlineError, persistenceError } from '../../domain/errors';
import type { HiloError } from '../../domain/errors';
import type { CloudSnapshot, SaveOutcome, StateRepository } from '../../domain/ports';
import { applyChanges, resolveAgainst, sameValue } from '../../domain/state-diff';
import type { AnyRecord, RecordChange } from '../../domain/state-diff';
import type { DataState } from '../../domain/types';
import { gunzipBytes, gzipString } from '../compression';
import {
  BALANCES_PATH, assembleState, buildDocs, monthOf, normalizeForCloud, pathsFor, planCommit, recordsField,
  transactionsIn,
} from './layout';
import type { CloudDoc } from './layout';
import type { CopyMeta, LocalCopy } from './local-copy';

export type CloudRepositoryOptions = {
  readonly db: () => Firestore;
  /** El usuario de la sesión, resuelto en cada llamada. */
  readonly uid: () => string | null;
  readonly copy: LocalCopy;
  readonly now: () => number;
  /** Cuánto esperar al servidor antes de abrir con la copia local. */
  readonly openTimeoutMs?: number;
  readonly saveTimeoutMs?: number;
  /** Para terminar de cargar el historial, que puede ser grande. */
  readonly historyTimeoutMs?: number;
  /** Por lote, al escribir un juego completo. Sin conexión el SDK nunca rechaza
   *  una escritura, solo la deja en espera: sin tope, la app se quedaría ahí. */
  readonly writeTimeoutMs?: number;
};

/** Más registros que esto se guardan como juego nuevo, no en una transacción. */
export const BULK_THRESHOLD = 300;

/** `updatedAt` es la hora en que el servidor RECIBIÓ la escritura, no en la que
 *  se hizo visible: se relee un tramo ya visto para no saltarse ninguna. Nunca
 *  más atrás que `birth`: si no, recién migrado se releería todo cada vez. */
const CURSOR_OVERLAP_MS = 10 * 60_000;

/** Tope aproximado de cada lote de escritura (el límite de Firestore es 10 MiB). */
const BATCH_CHARS = 700_000;

type DatasetSession = {
  readonly kind: 'dataset';
  readonly uid: string;
  readonly dataset: string;
  readonly docs: Map<string, CloudDoc>;
  /** Meses que este dispositivo escribió antes de haberlos cargado. */
  readonly written: Map<string, CloudDoc>;
  cursor: number;
  readonly birth: number;
  balances: Effect;
  /** El primer mes cargado; `null` = todos. */
  loadedFrom: string | null;
  /** La copia local está completa y es de este juego de datos. */
  inCopy: boolean;
};

type Session =
  | DatasetSession
  /** Aún en el blob: la migración no se ha podido completar. */
  | { readonly kind: 'legacy'; readonly uid: string; state: DataState }
  | { readonly kind: 'empty'; readonly uid: string };

type Pointer = { dataset: string; birth: number };

type Balances = { effect: Effect; stamp: number };

class TimedOut extends Error {}

/** Los fallos de transporte. Los demás (permisos, datos inválidos) son
 *  definitivos: reintentar no los arregla. */
const OFFLINE_CODES = new Set(['unavailable', 'deadline-exceeded', 'cancelled', 'internal', 'unknown']);

const isOffline = (e: unknown): boolean =>
  e instanceof TimedOut ||
  OFFLINE_CODES.has((e as { code?: string } | null)?.code ?? '') ||
  (typeof navigator !== 'undefined' && navigator.onLine === false);

const toHiloError = (e: unknown): HiloError => (isOffline(e) ? offlineError(e) : persistenceError(e));

const attempt = <A>(thunk: () => Promise<A>) => TE.tryCatch(thunk, toHiloError);

function withTimeout<A>(task: Promise<A>, ms: number): Promise<A> {
  return new Promise<A>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimedOut('El servidor no respondió a tiempo.')), ms);
    task.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

const plain = (record: AnyRecord): AnyRecord => JSON.parse(JSON.stringify(record)) as AnyRecord;

const stampOf = (data: DocumentData | undefined): number =>
  data?.['updatedAt'] instanceof Timestamp ? data['updatedAt'].toMillis() : 0;

const toCloudDoc = (path: string, data: DocumentData | undefined): CloudDoc => ({
  path,
  records: (data?.[recordsField(path)] ?? {}) as Record<string, AnyRecord>,
  order: (data?.['order'] ?? []) as string[],
});

const cents = (value: unknown): Cents => ({ ...(value as Cents | undefined) });

/** El mes anterior al de `now`: Inicio usa el actual, y a principio de mes casi
 *  todo lo que se consulta es del pasado. */
const recentMonth = (now: number): string => {
  const d = new Date(now);
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

async function decodeBlob(raw: DocumentData): Promise<DataState> {
  if (raw['blob'] instanceof Bytes) return JSON.parse(await gunzipBytes(raw['blob'].toUint8Array())) as DataState;
  // El formato de antes de comprimir.
  return raw as DataState;
}

const sameBlob = (a: DocumentData | undefined, b: DocumentData | undefined): boolean => {
  if (!a || !b) return a === b;
  if (a['blob'] instanceof Bytes && b['blob'] instanceof Bytes) return a['blob'].isEqual(b['blob']);
  return sameValue(a, b);
};

/** Mismos registros, campo por campo y en el mismo orden, sin importar cómo
 *  quedaron repartidos los movimientos entre meses. */
export function sameState(a: DataState, b: DataState): boolean {
  const viaDocs = (s: DataState) => assembleState(buildDocs(s));
  return sameValue(viaDocs(a), viaDocs(b));
}

export function createCloudStateRepository(options: CloudRepositoryOptions): StateRepository {
  const { copy, now, openTimeoutMs = 8_000, saveTimeoutMs = 20_000, historyTimeoutMs = 90_000, writeTimeoutMs = 60_000 } = options;
  let session: Session | null = null;
  /** La apertura en curso, para que dos montajes seguidos compartan una sola
   *  (React StrictMode monta dos veces) en vez de migrar los dos a la vez. */
  let opening: { uid: string; task: Promise<CloudSnapshot | null> } | null = null;

  /* --- Referencias --------------------------------------------------- */

  const userRef = (uid: string) => doc(options.db(), 'users', uid);
  const pointerRef = (uid: string) => doc(options.db(), 'users', uid, 'meta', 'current');
  const inDataset = (uid: string, dataset: string, path: string): DocumentReference =>
    doc(options.db(), `users/${uid}/datasets/${dataset}/${path}`);
  const subcollection = (uid: string, dataset: string, name: string) =>
    collection(options.db(), `users/${uid}/datasets/${dataset}/${name}`);

  /* --- Lecturas (siempre del servidor) -------------------------------- */

  const readPointer = async (uid: string): Promise<Pointer | null> => {
    const snap = await getDocFromServer(pointerRef(uid));
    return snap.exists() ? { dataset: snap.data()['dataset'] as string, birth: stampOf(snap.data()) } : null;
  };

  const toBalances = (data: DocumentData | undefined): Balances => ({
    effect: { accounts: cents(data?.['accounts']), plans: cents(data?.['plans']) },
    stamp: stampOf(data),
  });

  const readBalances = async (uid: string, dataset: string): Promise<Balances> => {
    const snap = await getDocFromServer(inDataset(uid, dataset, BALANCES_PATH));
    if (!snap.exists()) throw new Error('El juego de datos no tiene saldos: está incompleto.');
    return toBalances(snap.data());
  };

  const collect = (name: string, snap: QuerySnapshot) => ({
    docs: snap.docs.map((d) => toCloudDoc(`${name}/${d.id}`, d.data())),
    stamp: Math.max(0, ...snap.docs.map((d) => stampOf(d.data()))),
  });

  const readCollection = async (uid: string, dataset: string, name: 'months' | 'catalog', since?: { from?: string; before?: string; after?: number }) => {
    const ref = subcollection(uid, dataset, name);
    const filters = [
      ...(since?.from ? [where(documentId(), '>=', since.from)] : []),
      ...(since?.before ? [where(documentId(), '<', since.before)] : []),
      ...(since?.after !== undefined ? [where('updatedAt', '>', Timestamp.fromMillis(since.after))] : []),
    ];
    return collect(name, await getDocsFromServer(filters.length ? query(ref, ...filters) : ref));
  };

  const readDelta = async (uid: string, { dataset, cursor, birth }: Pick<CopyMeta, 'dataset' | 'cursor' | 'birth'>) => {
    const after = Math.max(cursor - CURSOR_OVERLAP_MS, birth);
    const [months, catalog] = await Promise.all([
      readCollection(uid, dataset, 'months', { after }),
      readCollection(uid, dataset, 'catalog', { after }),
    ]);
    return { docs: [...months.docs, ...catalog.docs], stamp: Math.max(months.stamp, catalog.stamp) };
  };

  const newSession = (uid: string, { dataset, birth }: Pointer, docs: readonly CloudDoc[], rest: Pick<DatasetSession, 'cursor' | 'balances' | 'loadedFrom' | 'inCopy'>): DatasetSession => ({
    kind: 'dataset', uid, dataset, birth, docs: new Map(docs.map((d) => [d.path, d])), written: new Map(), ...rest,
  });

  /** Todos los documentos del juego de datos. */
  const readWhole = async (uid: string, pointer: Pointer): Promise<DatasetSession> => {
    const { dataset } = pointer;
    const [balances, months, catalog] = await Promise.all([
      readBalances(uid, dataset),
      readCollection(uid, dataset, 'months'),
      readCollection(uid, dataset, 'catalog'),
    ]);
    return newSession(uid, pointer, [...months.docs, ...catalog.docs], {
      cursor: Math.max(balances.stamp, months.stamp, catalog.stamp),
      balances: balances.effect, loadedFrom: null, inCopy: false,
    });
  };

  /* --- Copia local ---------------------------------------------------- */

  const replaceCopy = async (s: DatasetSession): Promise<void> => {
    s.inCopy = await copy.write(s.uid, [...s.docs.values()], {
      dataset: s.dataset, cursor: s.cursor, birth: s.birth, balances: s.balances, paths: [...s.docs.keys()],
    }, true);
  };

  /* --- Escribir un juego de datos completo ----------------------------- */

  type Expected = {
    /** El apuntador que debe seguir vigente al terminar. */
    readonly pointer: string | null;
    /** El blob del que se partió, o `undefined` si no debe existir. Solo se
     *  comprueba cuando todavía no hay apuntador. */
    readonly blob?: DocumentData | undefined;
    /** El sello de `balances` del que se partió: cada guardado lo mueve, así que
     *  si cambió, alguien más guardó entretanto. */
    readonly balancesStamp?: number;
  };

  const createDataset = async (uid: string, state: DataState, source: string, expected: Expected): Promise<DatasetSession> => {
    const target = normalizeForCloud(state);
    const docs = buildDocs(target);
    const dataset = `ds_${now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    const batches: CloudDoc[][] = [[]];
    let size = 0;
    for (const d of docs.values()) {
      const chars = JSON.stringify(d).length;
      if (size + chars > BATCH_CHARS && batches[batches.length - 1]!.length > 0) { batches.push([]); size = 0; }
      batches[batches.length - 1]!.push(d);
      size += chars;
    }
    const writeOne = async (group: CloudDoc[]) => {
      const batch = writeBatch(options.db());
      for (const d of group) {
        batch.set(inDataset(uid, dataset, d.path), {
          [recordsField(d.path)]: d.records, order: d.order, updatedAt: serverTimestamp(),
        });
      }
      await withTimeout(batch.commit(), writeTimeoutMs);
    };
    for (let i = 0; i < batches.length; i += 4) await Promise.all(batches.slice(i, i + 4).map(writeOne));
    await withTimeout(
      setDoc(inDataset(uid, dataset, BALANCES_PATH), { ...sumEffects(target.transactions), updatedAt: serverTimestamp() }),
      writeTimeoutMs,
    );

    // Lo que cuenta es lo que quedó en el servidor, no lo que se mandó.
    const written = await readWhole(uid, { dataset, birth: 0 });
    const reread = assembleState(written.docs);
    if (!sameState(target, reread) || !sameEffect(sumEffects(target.transactions), written.balances)) {
      throw new Error('Los datos releídos no coinciden con los originales: no se cambió nada.');
    }

    await runTransaction(options.db(), async (tx) => {
      const pointer = await tx.get(pointerRef(uid));
      const current = pointer.exists() ? (pointer.data()['dataset'] as string) : null;
      if (current !== expected.pointer) throw new Error('Otro dispositivo cambió los datos mientras tanto.');
      if (expected.pointer === null) {
        const blob = await tx.get(userRef(uid));
        if (!sameBlob(blob.exists() ? blob.data() : undefined, expected.blob)) {
          throw new Error('Los datos anteriores cambiaron durante la migración.');
        }
      }
      if (expected.balancesStamp !== undefined && expected.pointer) {
        const balances = await tx.get(inDataset(uid, expected.pointer, BALANCES_PATH));
        if (stampOf(balances.data()) !== expected.balancesStamp) {
          throw new Error('Otro dispositivo guardó algo mientras tanto.');
        }
      }
      tx.set(pointerRef(uid), { dataset, source, previous: expected.pointer, updatedAt: serverTimestamp() });
    });

    const live = await readPointer(uid);
    const created = { ...written, birth: live?.dataset === dataset ? live.birth : 0 };
    await replaceCopy(created);
    return created;
  };

  /* --- Abrir ----------------------------------------------------------- */

  const openBlob = async (uid: string, migrate: boolean): Promise<Session> => {
    const snap = await getDocFromServer(userRef(uid));
    if (!snap.exists()) return { kind: 'empty', uid };
    const raw = snap.data();
    const state = await decodeBlob(raw);
    if (migrate) {
      try {
        return await createDataset(uid, state, 'blob', { pointer: null, blob: raw });
      } catch (e) {
        // La app sigue con el blob, como siempre, y reintenta al volver a abrir.
        // eslint-disable-next-line no-console
        console.error('No se completó la migración a documentos por mes:', e);
        // ¿Porque otro dispositivo la terminó antes? Entonces manda lo suyo.
        if ((await readPointer(uid)) !== null) return openFromServer(uid, false);
      }
    }
    return { kind: 'legacy', uid, state };
  };

  const openFromServer = async (uid: string, migrate: boolean): Promise<Session> => {
    const from = recentMonth(now());
    const meta = await copy.readMeta(uid);
    // Con copia, el apuntador y los cambios se piden a la vez: un solo viaje.
    const [pointer, ahead] = await Promise.all([
      readPointer(uid),
      meta
        ? Promise.all([readDelta(uid, meta), readBalances(uid, meta.dataset)]).catch((e) => {
            // El juego de la copia pudo dejar de existir; sin conexión sí es fallo.
            if (isOffline(e)) throw e;
            return null;
          })
        : null,
    ]);
    if (pointer === null) return openBlob(uid, migrate);
    const { dataset, birth } = pointer;

    if (meta && ahead && meta.dataset === dataset) {
      const [delta, balances] = ahead;
      const paths = [...new Set([...meta.paths, ...delta.docs.map((d) => d.path)])];
      const cursor = Math.max(meta.cursor, delta.stamp, balances.stamp);
      const inCopy = await copy.write(uid, delta.docs, { dataset, cursor, birth, balances: balances.effect, paths }, false);
      const recent = inCopy ? await copy.readDocs(uid, { from }) : [];
      const found = new Set(recent.map((d) => d.path));
      const complete = inCopy && paths.every((p) => found.has(p) || (p.startsWith('months/') && p < `months/${from}`));
      if (complete) return newSession(uid, pointer, recent, { cursor, balances: balances.effect, loadedFrom: from, inCopy });
    }

    const [balances, months, catalog] = await Promise.all([
      readBalances(uid, dataset),
      readCollection(uid, dataset, 'months', { from }),
      readCollection(uid, dataset, 'catalog'),
    ]);
    return newSession(uid, pointer, [...months.docs, ...catalog.docs], {
      cursor: Math.max(balances.stamp, months.stamp, catalog.stamp),
      balances: balances.effect, loadedFrom: from, inCopy: false,
    });
  };

  const openFromCopy = async (uid: string): Promise<DatasetSession | null> => {
    const meta = await copy.readMeta(uid);
    if (!meta) return null;
    const docs = await copy.readDocs(uid, 'all');
    const found = new Set(docs.map((d) => d.path));
    if (!meta.paths.every((p) => found.has(p))) return null;
    return newSession(uid, meta, docs, {
      cursor: meta.cursor, balances: meta.balances, loadedFrom: null, inCopy: true,
    });
  };

  /* --- Completar y ponerse al día --------------------------------------- */

  const completeHistory = async (s: DatasetSession): Promise<void> => {
    if (s.loadedFrom === null) return;
    const before = s.loadedFrom;
    if (s.inCopy) {
      const meta = await copy.readMeta(s.uid);
      const older = await copy.readDocs(s.uid, { before });
      const found = new Set([...s.docs.keys(), ...older.map((d) => d.path)]);
      if (meta?.dataset === s.dataset && meta.paths.every((p) => found.has(p))) {
        for (const d of [...older, ...s.written.values()]) s.docs.set(d.path, d);
        s.loadedFrom = null;
        return;
      }
    }
    const { docs } = await readCollection(s.uid, s.dataset, 'months', { before });
    for (const d of docs) s.docs.set(d.path, d);
    s.loadedFrom = null;
    // El cursor sigue siendo el de la primera lectura: lo que haya cambiado
    // entre las dos se vuelve a leer la próxima vez.
    await replaceCopy(s);
  };

  /** `false` = el juego de datos vigente ya es otro. */
  const catchUp = async (s: DatasetSession): Promise<boolean> => {
    const [pointer, delta, balances] = await Promise.all([
      readPointer(s.uid), readDelta(s.uid, s), readBalances(s.uid, s.dataset),
    ]);
    if (pointer?.dataset !== s.dataset) return false;
    for (const d of delta.docs) s.docs.set(d.path, sameDoc(s.docs.get(d.path), d));
    s.cursor = Math.max(s.cursor, delta.stamp, balances.stamp);
    s.balances = balances.effect;
    if (s.inCopy) {
      s.inCopy = await copy.write(s.uid, delta.docs, {
        dataset: s.dataset, cursor: s.cursor, birth: s.birth, balances: s.balances, paths: [...s.docs.keys()],
      }, false);
    } else await replaceCopy(s);
    return true;
  };

  const balancesMatch = (s: DatasetSession): boolean => sameEffect(sumEffects(transactionsIn(s.docs)), s.balances);

  /** Recalcula el read model desde los meses, que son la fuente de la verdad.
   *  Los relee dentro de la transacción para no pisar un guardado simultáneo. */
  const repairBalances = async (s: DatasetSession): Promise<void> => {
    const months = [...s.docs.keys()].filter((p) => p.startsWith('months/'));
    s.balances = await runTransaction(options.db(), async (tx) => {
      const snaps = await Promise.all(months.map((p) => tx.get(inDataset(s.uid, s.dataset, p))));
      const docs = new Map(snaps.map((snap, i) => [months[i]!, toCloudDoc(months[i]!, snap.data())]));
      const effect = sumEffects(transactionsIn(docs));
      tx.set(inDataset(s.uid, s.dataset, BALANCES_PATH), { ...effect, updatedAt: serverTimestamp() });
      return effect;
    });
  };

  const pullDataset = async (s: DatasetSession): Promise<DatasetSession | null> => {
    if (s.loadedFrom === null) {
      if (!(await catchUp(s))) return null;
    } else {
      await completeHistory(s);
      // Alguien pudo guardar entre la primera lectura y esta.
      if (!balancesMatch(s) && !(await catchUp(s))) return null;
    }
    if (balancesMatch(s)) return s;

    // La copia local puede estar dañada: se tira y se relee todo.
    await copy.drop(s.uid);
    const whole = await readWhole(s.uid, s);
    if (!balancesMatch(whole)) {
      // eslint-disable-next-line no-console
      console.warn('Los saldos guardados no coincidían con los movimientos: se recalcularon.');
      await repairBalances(whole);
    }
    await replaceCopy(whole);
    return whole;
  };

  /* --- El puerto --------------------------------------------------------- */

  const currentUid = (): string => {
    const uid = options.uid();
    if (!uid) throw new Error('No hay sesión activa.');
    return uid;
  };

  const snapshotOf = (s: Session, pending: RecordChange[], source: CloudSnapshot['source']): CloudSnapshot | null => {
    if (s.kind === 'empty') return null;
    if (s.kind === 'legacy') return { data: s.state, missing: null, loadedFrom: null, pending, source };
    const data = assembleState(s.docs);
    return {
      data,
      missing: s.loadedFrom === null ? null : subtractEffects(s.balances, sumEffects(data.transactions)),
      loadedFrom: s.loadedFrom,
      pending,
      source,
    };
  };

  /** Un pendiente que toca un mes sin cargar no se puede confrontar todavía. */
  const reachesBack = (s: Session, pending: readonly RecordChange[]): boolean =>
    s.kind === 'dataset' && s.loadedFrom !== null && pending.some((c) =>
      c.collection === 'transactions' &&
      [c.before, c.after].some((r) => r !== null && monthOf(r['date']) < s.loadedFrom!));

  const openSession = async (uid: string): Promise<{ session: Session; source: CloudSnapshot['source'] }> => {
    const hasCopy = (await copy.readMeta(uid)) !== null;
    try {
      const reading = openFromServer(uid, true);
      return { session: await (hasCopy ? withTimeout(reading, openTimeoutMs) : reading), source: 'server' };
    } catch (e) {
      const local = isOffline(e) ? await openFromCopy(uid) : null;
      if (!local) throw e;
      return { session: local, source: 'device' };
    }
  };

  const loadRecent = async (): Promise<CloudSnapshot | null> => {
    const uid = options.uid();
    if (!uid) return null;
    if (opening?.uid === uid) return opening.task;
    const mine = { uid, task: openFor(uid) };
    opening = mine;
    try {
      return await mine.task;
    } finally {
      if (opening === mine) opening = null;
    }
  };

  const openFor = async (uid: string): Promise<CloudSnapshot | null> => {
    const pending = await copy.readPending(uid);
    const opened = await openSession(uid);
    session = opened.session;
    if (session.kind === 'dataset' && reachesBack(session, pending)) await completeHistory(session);
    return snapshotOf(session, pending, opened.source);
  };

  const pull = async (): Promise<DataState | null> => {
    const uid = currentUid();
    let next: Session | null = null;
    if (session?.kind === 'dataset' && session.uid === uid) next = await pullDataset(session);
    if (!next) {
      next = await openFromServer(uid, false);
      if (next.kind === 'dataset') next = (await pullDataset(next)) ?? next;
    }
    session = next;
    if (next.kind === 'empty') return null;
    return next.kind === 'legacy' ? next.state : assembleState(next.docs);
  };

  const saveInDataset = async (s: DatasetSession, changes: readonly RecordChange[]): Promise<SaveOutcome> => {
    const paths = pathsFor(changes);
    const result = await runTransaction(options.db(), async (tx) => {
      const [pointer, balances, ...snaps] = await Promise.all([
        tx.get(pointerRef(s.uid)),
        tx.get(inDataset(s.uid, s.dataset, BALANCES_PATH)),
        ...paths.map((p) => tx.get(inDataset(s.uid, s.dataset, p))),
      ]);
      if (pointer.data()?.['dataset'] !== s.dataset) return null;

      const server = new Map(snaps.map((snap, i) => [paths[i]!, toCloudDoc(paths[i]!, snap.data())]));
      const commit = planCommit(server, changes);
      if (commit.docs.length > 0) {
        for (const d of commit.docs) {
          const field = recordsField(d.path);
          const ids = [...commit.touched.get(d.path)!];
          // `mergeFields` con la ruta de cada registro lo REEMPLAZA. Un `merge`
          // normal dejaría vivos los campos que la versión nueva ya no trae.
          tx.set(inDataset(s.uid, s.dataset, d.path), {
            [field]: Object.fromEntries(ids.map((id) => [id, d.records[id] ? plain(d.records[id]) : deleteField()])),
            order: d.order,
            updatedAt: serverTimestamp(),
          }, { mergeFields: [...ids.map((id) => new FieldPath(field, id)), 'order', 'updatedAt'] });
        }
        const body: Record<string, Record<string, unknown>> = {};
        for (const group of ['accounts', 'plans'] as const) {
          // Un mapa vacío en un `merge` borraría el grupo entero: solo va si trae algo.
          for (const [id, delta] of Object.entries(commit.effect[group])) (body[group] ??= {})[id] = increment(delta);
        }
        // Siempre toca `updatedAt`, aunque no mueva saldos: es el sello con el
        // que un reemplazo total nota que alguien más guardó.
        // OJO: aquí es `merge` y no `mergeFields`. Con `mergeFields`, Firestore
        // borra el campo y luego aplica el `increment` sobre nada.
        tx.set(inDataset(s.uid, s.dataset, BALANCES_PATH), { ...body, updatedAt: serverTimestamp() }, { merge: true });
      }
      return { server, commit, balances: addEffects(toBalances(balances.data()).effect, commit.effect) };
    });
    if (!result) {
      // Otro dispositivo reemplazó todo: lo leído ya no sirve, hay que reabrir.
      session = null;
      return 'stale';
    }

    // La sesión refleja lo que quedó en el servidor, para que la siguiente
    // lectura no "deshaga" en pantalla lo recién guardado.
    const after = new Map(result.server);
    for (const d of result.commit.docs) after.set(d.path, d);
    for (const [path, d] of after) {
      if (Object.keys(d.records).length === 0 && !s.docs.has(path) && !result.commit.touched.has(path)) continue;
      const unloaded = s.loadedFrom !== null && path.startsWith('months/') && path < `months/${s.loadedFrom}`;
      (unloaded ? s.written : s.docs).set(path, d);
    }
    s.balances = result.balances;
    return result.commit.conflicts.length > 0 ? 'stale' : 'saved';
  };

  const saveInBulk = async (s: DatasetSession, changes: readonly RecordChange[]): Promise<SaveOutcome> => {
    const { dataset } = (await readPointer(s.uid)) ?? {};
    if (dataset !== s.dataset) {
      session = null;
      return 'stale';
    }
    const stamp = (await readBalances(s.uid, dataset)).stamp;
    const fresh = await readWhole(s.uid, s);
    const { apply, conflicts } = resolveAgainst(changes, assembleState(fresh.docs));
    session = await createDataset(s.uid, applyChanges(assembleState(fresh.docs), apply), 'bulk', {
      pointer: dataset, balancesStamp: stamp,
    });
    return conflicts.length > 0 ? 'stale' : 'saved';
  };

  const saveBlob = async (uid: string, state: DataState): Promise<void> => {
    const blob = Bytes.fromUint8Array(await gzipString(JSON.stringify(state)));
    await withTimeout(setDoc(userRef(uid), { blob }), writeTimeoutMs);
  };

  const saveChanges = async (changes: readonly RecordChange[]): Promise<SaveOutcome> => {
    const uid = currentUid();
    const s = session;
    if (!s || s.uid !== uid || s.kind === 'empty') throw new Error('No se han leído los datos de esta sesión.');
    if (s.kind === 'legacy') {
      const next = applyChanges(s.state, changes);
      await saveBlob(uid, next);
      s.state = next;
      return 'saved';
    }
    if (changes.length > BULK_THRESHOLD) return saveInBulk(s, changes);
    // Si se agota el tiempo y aun así llegó a guardarse, reintentar no lo
    // duplica: `planCommit` ve que ya está.
    return withTimeout(saveInDataset(s, changes), saveTimeoutMs);
  };

  const replaceAll = async (state: DataState): Promise<void> => {
    const uid = currentUid();
    // Sin una lectura buena antes, no se sabe qué se estaría reemplazando.
    if (!session || session.uid !== uid) throw new Error('No se han leído los datos de esta sesión.');
    if (session.kind === 'legacy') {
      await saveBlob(uid, state);
      session.state = state;
      return;
    }
    // Un perfil que se leyó vacío exige que SIGA vacío: lo que hay en pantalla
    // es la demo, y no debe pisar lo que otro dispositivo haya subido.
    const replacing = session.kind === 'dataset';
    session = await createDataset(uid, state, replacing ? 'restore' : 'seed', {
      pointer: replacing ? ((await readPointer(uid))?.dataset ?? null) : null,
    });
  };

  return {
    load: attempt(async () => {
      const snapshot = await loadRecent();
      return snapshot && snapshot.missing ? pull() : snapshot && snapshot.data;
    }),
    save: (state) => attempt(() => replaceAll(state)),
    cloud: {
      loadRecent: attempt(loadRecent),
      pull: attempt(() => {
        const upToDate = session?.kind === 'dataset' && session.loadedFrom === null;
        return withTimeout(pull(), upToDate ? saveTimeoutMs : historyTimeoutMs);
      }),
      saveChanges: (changes) => attempt(() => saveChanges(changes)),
      stash: (changes) => async () => {
        const uid = options.uid();
        return uid ? copy.writePending(uid, changes) : false;
      },
    },
  };
}

/** Conserva la referencia si el documento no cambió de verdad: evita rehacer
 *  todas las derivaciones de la app en cada refresco. */
function sameDoc(prev: CloudDoc | undefined, next: CloudDoc): CloudDoc {
  return prev && sameValue(prev, next) ? prev : next;
}
