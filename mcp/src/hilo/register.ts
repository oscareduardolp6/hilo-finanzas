/* Registrar un movimiento nuevo. No conoce MCP: recibe argumentos sin confiar en
   ellos y contesta qué pasó.

   Solo agrega. Todo ocurre en una transacción: si la app guarda algo al mismo
   tiempo, se vuelve a empezar con lo nuevo. */

import { computeBalances } from '../../../src/features/accounts/domain/balance';
import { computePlanProgress } from '../../../src/features/installments/domain/progress';
import type { TransactionFormDraft } from '../../../src/features/transactions/domain/form';
import { toTransaction } from '../../../src/features/transactions/domain/to-transaction';
import type { NewTransaction } from '../../../src/features/transactions/domain/to-transaction';
import { addEffects, transactionEffect } from '../../../src/shared/domain/effect';
import { uid as newId } from '../../../src/shared/domain/ids';
import { formatMoney } from '../../../src/shared/domain/money';
import type { Transaction, TransactionType } from '../../../src/shared/domain/types';
import { BALANCES_PATH, monthOf } from '../../../src/shared/infrastructure/cloud/layout';
import type { Firestore, Write } from '../firestore/client';
import { decodeFields, mapFields } from '../firestore/values';
import type { RestFields } from '../firestore/values';
import { readDataset } from './dataset';
import type { Dataset } from './dataset';
import { todayInMexico } from './today';

/** Lo que manda Claude. Ningún campo es de fiar hasta validarlo. */
export type RegisterArgs = Readonly<Record<string, unknown>>;

export type RegisterResult = {
  readonly status: 'saved' | 'already-saved' | 'possible-duplicate';
  readonly message: string;
};

/** Un dato que no se puede aceptar. El mensaje le dice a Claude qué corregir. */
export class InvalidInput extends Error {}

const reject = (message: string): never => { throw new InvalidInput(message); };

/* --- Validar -------------------------------------------------------------- */

const MAX_TEXT = 200;
const OLDEST = '2000-01-01';

function text(args: RegisterArgs, field: string): string | null {
  const value = args[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return reject(`"${field}" debe ser texto.`);
  if (value.length > MAX_TEXT) return reject(`"${field}" no puede pasar de ${MAX_TEXT} caracteres.`);
  return value.trim() || null;
}

const COMMON_FIELDS = ['monto', 'descripcion', 'fecha', 'repeticion', 'categoria_id'];
const FIELDS: Record<TransactionType, readonly string[]> = {
  expense: [...COMMON_FIELDS, 'cuenta_id', 'tienda', 'plan_msi_id'],
  income: [...COMMON_FIELDS, 'cuenta_id'],
  transfer: [...COMMON_FIELDS, 'cuenta_origen_id', 'cuenta_destino_id', 'tienda', 'plan_msi_id'],
};

/** Ignorar un campo mal escrito guardaría algo distinto de lo que se confirmó. */
function rejectUnknown(type: TransactionType, args: RegisterArgs): void {
  const unknown = Object.keys(args).filter((k) => !FIELDS[type].includes(k));
  if (unknown.length > 0) reject(`Campo desconocido: ${unknown.join(', ')}. Se aceptan: ${FIELDS[type].join(', ')}.`);
}

const required = (args: RegisterArgs, field: string): string => text(args, field) ?? reject(`Falta "${field}".`);

export function parseAmount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return reject('"monto" debe ser un número mayor que cero, en pesos.');
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(value - rounded) > 1e-9 || rounded === 0) return reject('"monto" admite máximo dos decimales.');
  if (rounded > 1e9) return reject('"monto" es demasiado grande.');
  return rounded;
}

export function parseDate(value: string | null, today: string): string {
  if (value === null) return today;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  // `2026-02-30` se convierte en marzo: al regresar ya no es la misma.
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    return reject('"fecha" debe ser una fecha real, como 2026-12-23.');
  }
  if (value > today) return reject(`"fecha" no puede ser futura: hoy es ${today}.`);
  if (value < OLDEST) return reject('"fecha" es demasiado antigua.');
  return value;
}

function parseRepetition(value: unknown): number {
  if (value === undefined || value === null) return 1;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 50) return reject('"repeticion" debe ser un entero desde 1.');
  return value;
}

/* --- Armar el movimiento --------------------------------------------------- */

const SEE_CATALOG = 'Consulta ver_catalogo y usa un id de ahí.';

function buildTransaction(type: TransactionType, args: RegisterArgs, data: Dataset, date: string): NewTransaction {
  const account = (field: string): string => {
    const id = required(args, field);
    if (!data.accounts.some((a) => a.id === id)) reject(`La cuenta de "${field}" no existe. ${SEE_CATALOG}`);
    return id;
  };
  const category = (kind: 'expense' | 'income'): string | null => {
    const id = text(args, 'categoria_id');
    if (id === null) return null;
    const found = data.categories.find((c) => c.id === id) ?? reject(`La categoría no existe. ${SEE_CATALOG}`);
    if (found.type !== kind) reject(`"${found.name}" es una categoría de ${found.type === 'income' ? 'ingreso' : 'gasto'}. ${SEE_CATALOG}`);
    return id;
  };
  const plan = () => {
    const id = text(args, 'plan_msi_id');
    if (id === null) return null;
    const found = data.plans.find((p) => p.id === id) ?? reject(`El plan MSI no existe. ${SEE_CATALOG}`);
    if (computePlanProgress([found], [], data.balances)[id]!.isPaidOff) reject(`El plan "${found.description}" ya está liquidado.`);
    return found;
  };

  const draft: TransactionFormDraft = {
    date, description: text(args, 'descripcion') ?? '', amount: String(parseAmount(args['monto'])), store: text(args, 'tienda'),
  };
  if (type === 'income') {
    return toTransaction(type, { ...draft, accountId: account('cuenta_id'), categoryId: category('income') ?? reject('Falta "categoria_id".') }, date);
  }
  const msi = plan();
  // Con plan, la categoría es la del plan, como en el formulario.
  const categoryId = msi?.categoryId || category('expense');
  if (type === 'expense') {
    return toTransaction(type, {
      ...draft, accountId: account('cuenta_id'), categoryId: categoryId ?? reject('Falta "categoria_id".'), installmentPlanId: msi?.id ?? null,
    }, date);
  }
  const [fromAccountId, toAccountId] = [account('cuenta_origen_id'), account('cuenta_destino_id')];
  if (fromAccountId === toAccountId) reject('La cuenta de origen y la de destino son la misma.');
  const taggedAsExpense = msi !== null || categoryId !== null;
  if (draft.store && !taggedAsExpense) reject('"tienda" solo aplica si la transferencia cuenta como gasto (con "categoria_id").');
  return toTransaction(type, {
    ...draft, fromAccountId, toAccountId, taggedAsExpense, categoryId, installmentPlanId: msi?.id ?? null,
  }, date);
}

/* --- Reintentos y duplicados ----------------------------------------------- */

/** La huella de lo que se pidió: mismo contenido y misma repetición, misma huella. */
async function keyOf(fields: NewTransaction, repetition: number): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([fields, repetition]));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const accountsOf = (t: NewTransaction): string[] =>
  (t.type === 'transfer' ? [t.fromAccountId, t.toAccountId] : [t.accountId]).filter(Boolean);

/** Lee sobre los datos sin convertir: el mes puede traer cientos de movimientos y
 *  solo interesan los de ese día. */
function searchMonth(month: RestFields | null, fields: NewTransaction, key: string) {
  const similar: Transaction[] = [];
  let same: Transaction | null = null;
  const records = mapFields(month?.['transactions']);
  for (const id in records) {
    const raw = mapFields(records[id]);
    const isSame = raw['source'] !== undefined && mapFields(raw['source'])['key']?.['stringValue'] === key;
    if (!isSame && raw['date']?.['stringValue'] !== fields.date) continue;
    const t = decodeFields(raw) as unknown as Transaction;
    if (isSame) same = t;
    if (t.date === fields.date && Math.round(Number(t.amount) * 100) === Math.round(fields.amount * 100)
      && accountsOf(t).some((a) => accountsOf(fields).includes(a))) similar.push(t);
  }
  return { same, similar };
}

/* --- Contarlo --------------------------------------------------------------- */

const TYPE_LABEL: Record<TransactionType, string> = { expense: 'gasto', income: 'ingreso', transfer: 'transferencia' };

function describe(t: NewTransaction | Transaction, data: Dataset): string {
  const account = (id: string) => data.accounts.find((a) => a.id === id)?.name ?? 'otra cuenta';
  const category = data.categories.find((c) => c.id === t.categoryId)?.name;
  const plan = t.type !== 'income' && t.installmentPlanId ? data.plans.find((p) => p.id === t.installmentPlanId)?.description : null;
  return [
    `${TYPE_LABEL[t.type]} de ${formatMoney(t.amount)}`,
    t.type === 'transfer' ? `${account(t.fromAccountId)} → ${account(t.toAccountId)}` : account(t.accountId),
    category && (t.type === 'transfer' ? `cuenta como gasto en ${category}` : category),
    plan && `abono a MSI "${plan}"`, t.store, t.description, t.date,
  ].filter(Boolean).join(' · ');
}

/* --- Registrar -------------------------------------------------------------- */

export type RegisterDeps = { readonly db: Firestore; readonly uid: string; readonly now: () => number };

export function register({ db, uid, now }: RegisterDeps, type: TransactionType, args: RegisterArgs): Promise<RegisterResult> {
  const at = now();
  const id = newId('txn');
  return db.runTransaction<RegisterResult>(async (tx) => {
    rejectUnknown(type, args);
    const date = parseDate(text(args, 'fecha'), todayInMexico(at));
    const repetition = parseRepetition(args['repeticion']);
    const monthPath = `months/${monthOf(date)}`;
    const data = await readDataset(tx.get, uid, [monthPath]);
    const fields = buildTransaction(type, args, data, date);
    const key = await keyOf(fields, repetition);

    const { same, similar } = searchMonth(data.extra.get(monthPath) ?? null, fields, key);
    const next = Math.max(similar.length, repetition) + 1;
    if (same) {
      return { writes: [], result: { status: 'already-saved', message: `Ya estaba registrado, no se guardó otra vez: ${describe(same, data)}. Solo si la persona confirma que hubo otro igual, repite la llamada con "repeticion": ${next}.` } };
    }
    if (similar.length >= repetition) {
      return { writes: [], result: { status: 'possible-duplicate', message: `NO se guardó: ya hay ${similar.length === 1 ? 'un movimiento' : `${similar.length} movimientos`} con la misma fecha, cuenta y monto:\n${similar.map((t) => `- ${describe(t, data)}`).join('\n')}\nPregunta si es otro distinto. Solo si lo confirma, repite la llamada con "repeticion": ${similar.length + 1}.` } };
    }

    const transaction = { ...fields, id, createdAt: at, updatedAt: at, source: { via: 'claude', key } } as Transaction;
    const effect = transactionEffect(transaction);
    const writes: Write[] = [
      { path: `${data.base}/${monthPath}`, set: [[['transactions', id], transaction]], append: [[['order'], id]], serverTime: ['updatedAt'] },
      {
        path: `${data.base}/${BALANCES_PATH}`,
        increment: (['accounts', 'plans'] as const).flatMap((group) => Object.entries(effect[group]).map(([k, by]) => [[group, k], by] as const)),
        serverTime: ['updatedAt'],
      },
    ];
    const after = computeBalances([...data.accounts], [], addEffects(data.balances, effect));
    const balances = accountsOf(fields).map((a) => `${data.accounts.find((x) => x.id === a)!.name}: ${formatMoney(after[a])}`);
    return { writes, result: { status: 'saved', message: `Registrado: ${describe(transaction, data)}.\nSaldo ahora: ${balances.join(', ')}.` } };
  });
}
