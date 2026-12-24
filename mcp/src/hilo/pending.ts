/* Cuánto falta transferir. Solo consulta: marcarlo como hecho se hace en la app. */

import { computePendingRoutes, sumAmounts } from '../../../src/features/consolidation/domain/routes';
import type { Transaction } from '../../../src/shared/domain/types';
import { decodeFields, mapFields } from '../firestore/values';
import { monthsBack } from './analysis';
import type { AnalysisDeps } from './analysis';
import { readDataset } from './dataset';
import { rejectUnknown } from './input';
import type { ToolArgs } from './input';
import { todayInMexico } from './today';

/** El mes en curso y los dos anteriores: un pendiente se resuelve en días, y leer
 *  todo el historial no cabe en la CPU del Worker. La app sí los ve todos. */
const MONTHS = 3;

export async function pendingTransfers({ db, uid, now }: AnalysisDeps, args: ToolArgs) {
  rejectUnknown(args, []);
  const months = monthsBack(todayInMexico(now()).slice(0, 7), MONTHS);
  const data = await readDataset(db.get, uid, months.map((m) => `months/${m}`));
  // La marca se mira antes de convertir: casi ningún movimiento la tiene.
  const pending = [...data.extra.values()].flatMap((doc) =>
    Object.values(mapFields(doc?.['transactions']))
      .map(mapFields)
      .filter((raw) => raw['pending']?.['booleanValue'] === true)
      .map((raw) => decodeFields(raw) as unknown as Transaction));
  const account = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? 'Cuenta borrada';
  const routes = computePendingRoutes(pending);

  return {
    meses_revisados: { desde: months[0], hasta: months[months.length - 1] },
    total_por_transferir: sumAmounts(routes.flatMap((r) => r.transactions)),
    transferencias: routes.map((r) => ({
      de: account(r.fromAccountId),
      a: account(r.toAccountId),
      total: r.total,
      movimientos: r.transactions.map((t) => ({
        fecha: t.date,
        monto: t.amount,
        descripcion: t.description || undefined,
        tienda: t.store || undefined,
        categoria: data.categories.find((c) => c.id === t.categoryId)?.name,
      })),
    })),
  };
}
