/* Cómo se reparte el estado en documentos de Firestore, y cómo se vuelve a
   armar. Puro: no conoce el SDK (eso es `cloud-state-repository.ts`).

     months/2026-12              los movimientos de ese mes (`transactions`)
     months/sin-fecha            los de fecha ausente o inválida: no se descartan
     catalog/accounts …          una colección chica por documento (`records`)
     catalog/tombstones-2026-12  lápidas por mes de borrado

   Cada documento lleva sus registros en un mapa por `id`, para poder escribir
   uno sin tocar los demás, y `order`, porque un mapa no conserva el orden y la
   app sí depende de él (la primera cuenta es la que propone el formulario).

   `scripts/email-backup/lib.mjs` lee esta misma forma: si cambia, cambia allá. */

import { subtractEffects, sumEffects } from '../../domain/effect';
import type { Effect } from '../../domain/effect';
import { COLLECTIONS, resolveChanges } from '../../domain/state-diff';
import type { AnyRecord, Collection, RecordChange } from '../../domain/state-diff';
import type { DataState, Transaction } from '../../domain/types';

export const UNDATED_MONTH = 'sin-fecha';
export const BALANCES_PATH = 'readModels/balances';

export type CloudDoc = {
  readonly path: string;
  readonly records: Readonly<Record<string, AnyRecord>>;
  readonly order: readonly string[];
};

export type CloudDocs = ReadonlyMap<string, CloudDoc>;

const VALID_DATE = /^\d{4}-(0[1-9]|1[0-2])-\d{2}/;

/** `YYYY-MM`, o `sin-fecha`. */
export const monthOf = (date: unknown): string =>
  typeof date === 'string' && VALID_DATE.test(date) ? date.slice(0, 7) : UNDATED_MONTH;

const deletionMonth = (deletedAt: unknown): string => {
  const d = new Date(Number(deletedAt));
  return Number.isNaN(d.getTime()) || deletedAt == null ? UNDATED_MONTH : d.toISOString().slice(0, 7);
};

export function pathOf(collection: Collection, record: AnyRecord): string {
  if (collection === 'transactions') return `months/${monthOf(record['date'])}`;
  if (collection === 'tombstones') return `catalog/tombstones-${deletionMonth(record['deletedAt'])}`;
  return `catalog/${collection}`;
}

export const collectionOf = (path: string): Collection | null => {
  if (path.startsWith('months/')) return 'transactions';
  if (path.startsWith('catalog/tombstones-')) return 'tombstones';
  const name = path.slice('catalog/'.length);
  return path.startsWith('catalog/') && (COLLECTIONS as readonly string[]).includes(name) ? (name as Collection) : null;
};

/** El nombre del mapa de registros dentro del documento. */
export const recordsField = (path: string): 'transactions' | 'records' =>
  path.startsWith('months/') ? 'transactions' : 'records';

/** Deja el estado como se puede guardar en mapas por id, sin perder registros:
 *  un id ausente o repetido (posible en un respaldo viejo) recibe uno propio.
 *  Las lápidas repetidas sí se funden: solo importa la más reciente. */
export function normalizeForCloud(state: DataState): DataState {
  // El viaje por JSON es lo que ya hacía el blob: quita los `undefined`, que
  // Firestore rechaza.
  const clean = JSON.parse(JSON.stringify(state)) as Partial<DataState>;
  const out: Record<string, AnyRecord[]> = {};
  for (const collection of COLLECTIONS) {
    const records = (Array.isArray(clean[collection]) ? clean[collection] : []) as unknown as AnyRecord[];
    if (collection === 'tombstones') {
      const latest = new Map<string, AnyRecord>();
      for (const t of records) {
        if (!t?.id) continue;
        const prev = latest.get(t.id);
        if (!prev || Number(t['deletedAt']) > Number(prev['deletedAt'])) latest.set(t.id, t);
      }
      out[collection] = [...latest.values()];
      continue;
    }
    const used = new Set(records.map((r) => r.id));
    const seen = new Set<string>();
    out[collection] = records.map((r) => {
      let id = r.id;
      if (typeof id !== 'string' || !id || seen.has(id)) {
        const base = typeof id === 'string' && id ? id : `${collection}_sin_id`;
        let n = 2;
        while (used.has(`${base}_${n}`) || seen.has(`${base}_${n}`)) n += 1;
        id = `${base}_${n}`;
      }
      seen.add(id);
      return id === r.id ? r : { ...r, id };
    });
  }
  return out as unknown as DataState;
}

/** El estado completo → sus documentos. Las colecciones chicas siempre tienen
 *  el suyo, aunque esté vacío: así "vacío" nunca se confunde con "no se leyó". */
export function buildDocs(state: DataState): Map<string, CloudDoc> {
  const docs = new Map<string, { path: string; records: Record<string, AnyRecord>; order: string[] }>();
  const ensure = (path: string) => {
    let doc = docs.get(path);
    if (!doc) { doc = { path, records: {}, order: [] }; docs.set(path, doc); }
    return doc;
  };
  for (const collection of COLLECTIONS) {
    if (collection !== 'transactions' && collection !== 'tombstones') ensure(`catalog/${collection}`);
    for (const record of state[collection] as unknown as AnyRecord[]) {
      const doc = ensure(pathOf(collection, record));
      doc.records[record.id] = record;
      doc.order.push(record.id);
    }
  }
  return docs;
}

const orderedRecords = (doc: CloudDoc): AnyRecord[] => {
  const seen = new Set<string>();
  const out: AnyRecord[] = [];
  for (const id of [...doc.order, ...Object.keys(doc.records)]) {
    const record = doc.records[id];
    if (!record || seen.has(id)) continue;
    seen.add(id);
    out.push(record);
  }
  return out;
};

/** Los documentos → el estado, con los meses del más viejo al más nuevo. */
export function assembleState(docs: CloudDocs): DataState {
  const out: Record<Collection, AnyRecord[]> = {
    accounts: [], categories: [], transactions: [], installmentPlans: [], tombstones: [], benefitPrograms: [],
  };
  for (const path of [...docs.keys()].sort()) {
    const collection = collectionOf(path);
    if (collection) for (const record of orderedRecords(docs.get(path)!)) out[collection].push(record);
  }
  return out as unknown as DataState;
}

/** Los movimientos que hay en estos documentos. */
export const transactionsIn = (docs: CloudDocs): Transaction[] => assembleState(docs).transactions;

export type Commit = {
  /** Cómo queda cada documento tocado. */
  readonly docs: CloudDoc[];
  /** Los ids que se escriben o borran en cada uno. */
  readonly touched: ReadonlyMap<string, ReadonlySet<string>>;
  /** Cuánto se mueve el read model. */
  readonly effect: Effect;
  readonly conflicts: RecordChange[];
};

/** Los documentos que hay que leer para guardar estos cambios. */
export function pathsFor(changes: readonly RecordChange[]): string[] {
  const paths = new Set<string>();
  for (const c of changes) {
    if (c.before) paths.add(pathOf(c.collection, c.before));
    if (c.after) paths.add(pathOf(c.collection, c.after));
  }
  return [...paths].sort();
}

/** Calcula la escritura contra lo que hay AHORA en el servidor, no contra lo
 *  que este dispositivo recuerda. Por eso los saldos no se desfasan y reenviar
 *  un cambio ya guardado no lo cuenta dos veces. */
export function planCommit(server: CloudDocs, changes: readonly RecordChange[]): Commit {
  const currentOf = (c: RecordChange): AnyRecord | undefined => {
    for (const side of [c.before, c.after]) {
      const found = side && server.get(pathOf(c.collection, side))?.records[c.id];
      if (found) return found;
    }
    return undefined;
  };
  const { apply, conflicts } = resolveChanges(changes, currentOf);

  const docs = new Map<string, { path: string; records: Record<string, AnyRecord>; order: string[] }>();
  const touched = new Map<string, Set<string>>();
  const edit = (path: string, id: string) => {
    let doc = docs.get(path);
    if (!doc) {
      const current = server.get(path);
      doc = { path, records: { ...current?.records }, order: [...(current?.order ?? [])] };
      docs.set(path, doc);
      touched.set(path, new Set());
    }
    touched.get(path)!.add(id);
    return doc;
  };

  for (const { collection, id, before, after } of apply) {
    const from = before && pathOf(collection, before);
    const to = after && pathOf(collection, after);
    if (from && from !== to) {
      const doc = edit(from, id);
      delete doc.records[id];
      doc.order = doc.order.filter((x) => x !== id);
    }
    if (to) {
      const doc = edit(to, id);
      doc.records[id] = after;
      if (!doc.order.includes(id)) doc.order.push(id);
    }
  }

  const moved = apply.filter((c) => c.collection === 'transactions');
  const only = (side: 'before' | 'after') =>
    moved.map((c) => c[side]).filter((r) => r !== null) as unknown as Transaction[];
  return {
    docs: [...docs.values()],
    touched,
    effect: subtractEffects(sumEffects(only('after')), sumEffects(only('before'))),
    conflicts,
  };
}
