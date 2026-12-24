/* Leer los datos vigentes de Hilo. La forma de los documentos la define
   `src/shared/infrastructure/cloud/layout.ts`, que se reutiliza tal cual. */

import type { Effect } from '../../../src/shared/domain/effect';
import type { AnyRecord } from '../../../src/shared/domain/state-diff';
import type { Account, Category, InstallmentPlan } from '../../../src/shared/domain/types';
import { BALANCES_PATH, assembleState } from '../../../src/shared/infrastructure/cloud/layout';
import type { Docs } from '../firestore/client';
import { decode, decodeFields, mapFields } from '../firestore/values';
import type { RestFields } from '../firestore/values';

export type ReadDocs = (paths: readonly string[]) => Promise<Docs>;

export type Dataset = {
  /** La ruta del juego de datos vigente. */
  readonly base: string;
  readonly accounts: readonly Account[];
  readonly categories: readonly Category[];
  readonly plans: readonly InstallmentPlan[];
  /** Lo que suman todos los movimientos, en centavos. */
  readonly balances: Effect;
  /** Los documentos extra que se pidieron, por su ruta corta. */
  readonly extra: ReadonlyMap<string, RestFields | null>;
};

const CATALOG = ['catalog/accounts', 'catalog/categories', 'catalog/installmentPlans'] as const;

export async function readDataset(get: ReadDocs, uid: string, extra: readonly string[] = []): Promise<Dataset> {
  const pointerPath = `users/${uid}/meta/current`;
  const pointer = decodeFields((await get([pointerPath])).get(pointerPath) ?? undefined);
  if (typeof pointer['dataset'] !== 'string') throw new Error('No hay datos de Hilo en esta cuenta. Abre la app una vez con conexión.');

  const base = `users/${uid}/datasets/${pointer['dataset']}`;
  const docs = await get([...CATALOG, BALANCES_PATH, ...extra].map((p) => `${base}/${p}`));
  // Estos cuatro existen siempre, aunque estén vacíos: si falta uno, algo está mal.
  const required = (path: string): RestFields => {
    const doc = docs.get(`${base}/${path}`);
    if (!doc) throw new Error('Los datos de Hilo están incompletos. Abre la app para repararlos.');
    return doc;
  };

  const { accounts, categories, installmentPlans } = assembleState(new Map(CATALOG.map((path) => {
    const doc = required(path);
    return [path, {
      path,
      records: decodeFields(mapFields(doc['records'])) as Record<string, AnyRecord>,
      order: doc['order'] ? (decode(doc['order']) as string[]) : [],
    }];
  })));
  const balances = required(BALANCES_PATH);
  return {
    base, accounts, categories, plans: installmentPlans,
    balances: {
      accounts: decodeFields(mapFields(balances['accounts'])) as Record<string, number>,
      plans: decodeFields(mapFields(balances['plans'])) as Record<string, number>,
    },
    extra: new Map(extra.map((path) => [path, docs.get(`${base}/${path}`) ?? null])),
  };
}
