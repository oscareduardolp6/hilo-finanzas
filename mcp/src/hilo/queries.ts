/* Consultas: qué hay para elegir y cuánto queda. Los saldos y el avance salen de
   las mismas funciones que usa la app, con el read model como "lo que falta". */

import { computeBalances, computeTotalBalance } from '../../../src/features/accounts/domain/balance';
import { computePlanProgress } from '../../../src/features/installments/domain/progress';
import type { Dataset } from './dataset';

const cents = (n: number): number => Math.round(n * 100) / 100;

const progressOf = ({ plans, balances }: Dataset) => computePlanProgress([...plans], [], balances);

export function describeCatalog(data: Dataset, today: string) {
  const progress = progressOf(data);
  const categories = (type: 'expense' | 'income') =>
    data.categories.filter((c) => c.type === type).map(({ id, name }) => ({ id, nombre: name }));
  return {
    hoy: today,
    cuentas: data.accounts.map(({ id, name, type }) => ({ id, nombre: name, tipo: type })),
    categorias_gasto: categories('expense'),
    categorias_ingreso: categories('income'),
    planes_msi_activos: data.plans.filter((p) => !progress[p.id]!.isPaidOff).map((p) => ({
      id: p.id, descripcion: p.description, tienda: p.store ?? null,
      pago_completo: cents(progress[p.id]!.per), restante: cents(progress[p.id]!.remaining),
    })),
  };
}

export function describeBalances(data: Dataset) {
  const balances = computeBalances([...data.accounts], [], data.balances);
  const progress = progressOf(data);
  return {
    saldo_total: cents(computeTotalBalance(balances)),
    cuentas: data.accounts.map((a) => ({ nombre: a.name, tipo: a.type, saldo: cents(balances[a.id]!) })),
    planes_msi_activos: data.plans.filter((p) => !progress[p.id]!.isPaidOff).map((p) => ({
      descripcion: p.description, tienda: p.store ?? null, total: p.totalAmount,
      pagado: cents(progress[p.id]!.paid), restante: cents(progress[p.id]!.remaining),
      pagos: `${cents(progress[p.id]!.installmentsPaid)} de ${p.installmentsCount}`,
    })),
  };
}
