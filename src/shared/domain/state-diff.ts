/* Qué registros cambiaron entre dos estados, y cómo volver a aplicarlos.

   Es lo que permite guardar SOLO lo que el usuario tocó: antes cada cambio
   reescribía el estado completo, y un dispositivo con datos viejos borraba lo de
   los demás. Todo es puro; quien escribe en Firestore es
   `shared/infrastructure/cloud/`. */

import type { DataState } from './types';

export const COLLECTIONS = [
  'accounts', 'categories', 'transactions', 'installmentPlans', 'tombstones', 'benefitPrograms',
] as const satisfies readonly (keyof DataState)[];

export type Collection = typeof COLLECTIONS[number];

/** Un registro cualquiera, visto solo como "algo con id". */
export type AnyRecord = { id: string; [field: string]: unknown };

/** `before: null` = alta; `after: null` = borrado; ambos = edición. */
export type RecordChange = {
  readonly collection: Collection;
  readonly id: string;
  readonly before: AnyRecord | null;
  readonly after: AnyRecord | null;
};

const recordsOf = (state: DataState, collection: Collection): AnyRecord[] =>
  (state[collection] ?? []) as unknown as AnyRecord[];

/** Igualdad por contenido, sin importar el orden de los campos. Un campo
 *  `undefined` y uno ausente son lo mismo: ninguno se guarda. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, i) => sameValue(value, b[i]));
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (!sameValue(x[key], y[key])) return false;
  }
  return true;
}

export function diffState(prev: DataState, next: DataState): RecordChange[] {
  const changes: RecordChange[] = [];
  for (const collection of COLLECTIONS) {
    const before = recordsOf(prev, collection);
    const after = recordsOf(next, collection);
    if (before === after) continue;
    const previous = new Map(before.map((r) => [r.id, r]));
    const seen = new Set<string>();
    for (const record of after) {
      seen.add(record.id);
      const old = previous.get(record.id);
      if (old === undefined) changes.push({ collection, id: record.id, before: null, after: record });
      else if (old !== record && !sameValue(old, record)) {
        changes.push({ collection, id: record.id, before: old, after: record });
      }
    }
    for (const record of before) {
      if (!seen.has(record.id)) changes.push({ collection, id: record.id, before: record, after: null });
    }
  }
  return changes;
}

/** Aplica los cambios conservando el orden: lo editado queda en su sitio y lo
 *  nuevo al final. Las colecciones sin cambios conservan su referencia. */
export function applyChanges(state: DataState, changes: readonly RecordChange[]): DataState {
  if (changes.length === 0) return state;
  const next: Record<string, unknown> = { ...state };
  for (const collection of COLLECTIONS) {
    const own = new Map(changes.filter((c) => c.collection === collection).map((c) => [c.id, c.after]));
    if (own.size === 0) continue;
    const out: AnyRecord[] = [];
    for (const record of recordsOf(state, collection)) {
      if (!own.has(record.id)) { out.push(record); continue; }
      const after = own.get(record.id);
      if (after) out.push(after);
      own.delete(record.id);
    }
    for (const after of own.values()) if (after) out.push(after);
    next[collection] = out;
  }
  return next as DataState;
}

const stampOf = (r: AnyRecord): number => Number(r['updatedAt'] ?? r['createdAt'] ?? 0) || 0;

const splitGroupOf = (r: AnyRecord | null): string | null =>
  (r?.['split'] as { groupId?: string } | null | undefined)?.groupId ?? null;

export type ResolvedChanges = {
  /** Los que sí proceden, con `before` ya corregido al valor vigente. */
  readonly apply: RecordChange[];
  /** Los que otro dispositivo dejó sin efecto: se descartan. */
  readonly conflicts: RecordChange[];
};

/** Confronta los cambios con lo que hay AHORA en el servidor.
 *
 *  - Ya está igual (se guardó y la confirmación se perdió): nada que hacer.
 *  - Se editó algo que otro dispositivo borró: no revive.
 *  - Los dos lo editaron: gana la edición más reciente.
 *  - Una pierna de un ticket dividido en conflicto descarta el ticket entero,
 *    para no dejar piernas huérfanas. */
export function resolveChanges(
  changes: readonly RecordChange[],
  currentOf: (change: RecordChange) => AnyRecord | null | undefined,
  wasDeleted: (id: string) => boolean = () => false,
): ResolvedChanges {
  const apply: RecordChange[] = [];
  const conflicts: RecordChange[] = [];
  for (const change of changes) {
    const current = currentOf(change) ?? null;
    if (!change.after) {
      if (current) apply.push({ ...change, before: current });
      continue;
    }
    if (current && sameValue(current, change.after)) continue;
    if (!current) {
      const gone = change.before !== null || (change.collection !== 'tombstones' && wasDeleted(change.id));
      if (gone) conflicts.push(change);
      else apply.push(change);
      continue;
    }
    const untouched = change.before !== null && sameValue(current, change.before);
    if (!untouched && stampOf(current) > stampOf(change.after)) conflicts.push(change);
    else apply.push({ ...change, before: current });
  }

  const brokenGroups = new Set(
    conflicts.flatMap((c) => [splitGroupOf(c.before), splitGroupOf(c.after)]).filter((g) => g !== null),
  );
  if (brokenGroups.size === 0) return { apply, conflicts };
  const inBrokenGroup = (c: RecordChange) =>
    [splitGroupOf(c.before), splitGroupOf(c.after)].some((g) => g !== null && brokenGroups.has(g));
  const dropped = new Set(apply.filter(inBrokenGroup).map((c) => c.id));
  return {
    apply: apply.filter((c) => !dropped.has(c.id)),
    conflicts: [...conflicts, ...apply.filter((c) => dropped.has(c.id) && c.collection !== 'tombstones')],
  };
}

/** `resolveChanges` contra un estado completo recién leído. */
export function resolveAgainst(changes: readonly RecordChange[], server: DataState): ResolvedChanges {
  if (changes.length === 0) return { apply: [], conflicts: [] };
  const index = new Map<Collection, Map<string, AnyRecord>>();
  const lookup = (collection: Collection) => {
    let map = index.get(collection);
    if (!map) {
      map = new Map(recordsOf(server, collection).map((r) => [r.id, r]));
      index.set(collection, map);
    }
    return map;
  };
  return resolveChanges(
    changes,
    (c) => lookup(c.collection).get(c.id),
    (id) => lookup('tombstones').has(id),
  );
}
