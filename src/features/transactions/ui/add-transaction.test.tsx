/* La feature `transactions` por su container, sin montar `<App/>`.

   Lo que se prueba aquí y no en `test/integration/transactions.test.jsx`: que la
   vertical container → slice → caso de uso → dominio está atada, y sobre todo
   que el alta inline de categorías y planes ya NO genera ids dentro del render
   — los pone el caso de uso desde `deps.idGenerator`. */

import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { Account, Category, Transaction } from '../../../shared/domain/types';
import { AHORA, renderFeature } from '../../../test/render-feature';
import { AddTransactionContainer } from './containers/AddTransactionContainer';

const efectivo: Account = {
  id: 'acc_1', name: 'Efectivo', type: 'efectivo', color: '#C9A24B',
  initialBalance: 1000, createdAt: 1, updatedAt: 1,
};
const nu: Account = {
  id: 'acc_2', name: 'NU', type: 'credito', color: '#8D5FB0',
  initialBalance: 0, createdAt: 1, updatedAt: 1,
};

const comida: Category = {
  id: 'comida', name: 'Comida', icon: 'UtensilsCrossed', color: '#E0793F', type: 'expense',
};

const state = { accounts: [efectivo, nu], categories: [comida] };

/** Abre la hoja: el container solo pinta cuando `sheetOpen` está en true. */
async function abrirHoja(tipo: 'expense' | 'income' | 'transfer', extra = {}) {
  const ctx = await renderFeature(<AddTransactionContainer />, { state: { ...state, ...extra } });
  ctx.store.getState().openAddSheet(tipo);
  await screen.findByText('Nuevo movimiento');
  return ctx;
}

describe('la hoja se monta desde el store', () => {
  it('cerrada no pinta nada', async () => {
    await renderFeature(<AddTransactionContainer />, { state });
    expect(screen.queryByText('Nuevo movimiento')).not.toBeInTheDocument();
  });

  it('abrirla en blanco preselecciona la primera cuenta y categoría', async () => {
    const { store } = await abrirHoja('expense');

    expect(store.getState().form).toMatchObject({ accountId: 'acc_1', categoryId: 'comida', amount: '' });
  });

  it('editar la siembra con el movimiento y el importe como texto', async () => {
    const gasto = {
      id: 't1', type: 'expense', date: '2026-01-15', amount: 250, description: 'Súper',
      accountId: 'acc_1', categoryId: 'comida', createdAt: 1, updatedAt: 1,
    } as Transaction;
    const { store } = await renderFeature(<AddTransactionContainer />, {
      state: { ...state, transactions: [gasto] },
    });

    store.getState().openEditSheet(gasto);

    expect(await screen.findByText('Editar gasto')).toBeInTheDocument();
    expect(store.getState().form).toMatchObject({ id: 't1', amount: '250' });
  });
});

describe('alta de gasto', () => {
  it('guardar corre el caso de uso y cierra la hoja', async () => {
    const { user, store } = await abrirHoja('expense');

    await user.type(screen.getByPlaceholderText('0.00'), '250');
    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    expect(store.getState().transactions).toEqual([
      {
        id: 'txn_nuevo', type: 'expense', date: expect.any(String), description: '', amount: 250,
        accountId: 'acc_1', categoryId: 'comida', store: null, installmentPlanId: null,
        // Sin desglose se escribe `null` explícito: así editar quitándolo lo borra.
        size: null, brand: null, quantity: null, breakdown: null, createdAt: AHORA, updatedAt: AHORA,
      },
    ]);
    expect(store.getState().toast).toBe('Movimiento agregado');
    expect(store.getState().sheetOpen).toBe(false);
    expect(screen.queryByText('Nuevo movimiento')).not.toBeInTheDocument();
  });

  it('sin importe el botón de guardar está deshabilitado', async () => {
    await abrirHoja('expense');
    expect(screen.getByRole('button', { name: 'Agregar' })).toBeDisabled();
  });
});

describe('cambiar de tipo', () => {
  it('conserva el importe ya tecleado', async () => {
    const { user, store } = await abrirHoja('expense');

    await user.type(screen.getByPlaceholderText('0.00'), '480');
    await user.click(screen.getByRole('button', { name: 'Ingreso' }));

    expect(store.getState().formType).toBe('income');
    expect(store.getState().form).toMatchObject({ amount: '480' });
  });

  it('de gasto a transferencia conserva el ticket y lo deja marcado como gasto', async () => {
    // Un ticket escaneado llega como gasto; si se pagó con tarjeta, se cambia
    // de pestaña y el desglose no se pierde.
    const { user, store } = await renderFeature(<AddTransactionContainer />, { state });
    store.getState().openPrefilledSheet('expense', {
      ...store.getState().form,
      date: '2026-09-01', description: 'Soriana', store: 'Soriana', amount: '40',
      accountId: 'acc_1', categoryId: 'comida', installmentPlanId: null,
      breakdown: { items: [{ id: 'bi', description: 'Leche', quantity: '', unitPrice: '', amount: '45.5', categoryId: null, size: '', brand: '' }], discounts: [] },
    });
    await screen.findByText('Nuevo movimiento');

    await user.click(screen.getByRole('button', { name: 'Transferencia' }));

    expect(store.getState().form).toMatchObject({
      amount: '40', date: '2026-09-01', store: 'Soriana', description: 'Soriana', categoryId: 'comida',
      taggedAsExpense: true, breakdown: { items: [{ description: 'Leche' }] },
    });

    // A ingreso solo viaja el importe, como siempre.
    await user.click(screen.getByRole('button', { name: 'Ingreso' }));
    expect(store.getState().form).toMatchObject({ amount: '40', description: '' });
    expect(store.getState().form).not.toHaveProperty('breakdown');
  });
});

describe('alta inline de categoría', () => {
  it('el id lo pone el caso de uso, no el componente, y queda seleccionada', async () => {
    const { user, store } = await abrirHoja('expense');

    await user.click(screen.getByRole('button', { name: /Nueva/ }));
    await user.type(screen.getByPlaceholderText('Nombre de la categoría'), 'Mascotas');
    await user.click(screen.getByRole('button', { name: 'Crear' }));

    // `idGenerator` de test devuelve `<prefijo>_nuevo`: si el id lo generara el
    // componente con `uid()`, sería aleatorio y este assert no existiría.
    expect(store.getState().categories).toEqual([
      comida,
      { id: 'cat_nuevo', name: 'Mascotas', icon: 'MoreHorizontal', color: '#E0793F', type: 'expense', updatedAt: AHORA },
    ]);
    expect(store.getState().toast).toBe('Categoría creada');
    // La recién creada queda elegida en el borrador.
    expect(store.getState().form).toMatchObject({ categoryId: 'cat_nuevo' });
  });
});

describe('transferencia', () => {
  it('marcarla como gasto pide categoría antes de dejar guardar', async () => {
    const { user, store } = await abrirHoja('transfer');

    await user.type(screen.getByPlaceholderText('0.00'), '500');
    // Con origen y destino distintos ya es válida...
    expect(screen.getByRole('button', { name: 'Agregar' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: /Marcar como gasto/ }));

    // ...pero al marcarla como gasto necesita categoría, y el borrador la trae vacía.
    expect(store.getState().form).toMatchObject({ taggedAsExpense: true, categoryId: '' });
    expect(screen.getByRole('button', { name: 'Agregar' })).toBeDisabled();
  });

  it('guardada sin marcar, no arrastra categoría ni tienda', async () => {
    const { user, store } = await abrirHoja('transfer');

    await user.type(screen.getByPlaceholderText('0.00'), '500');
    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    expect(store.getState().transactions[0]).toMatchObject({
      type: 'transfer', fromAccountId: 'acc_1', toAccountId: 'acc_2',
      taggedAsExpense: false, categoryId: null, store: null,
    });
  });
});

describe('borrado', () => {
  it('pide confirmación y deja lápida', async () => {
    const gasto = {
      id: 't1', type: 'expense', date: '2026-01-15', amount: 250, description: 'Súper',
      accountId: 'acc_1', categoryId: 'comida', createdAt: 1, updatedAt: 1,
    } as Transaction;
    const { user, store } = await renderFeature(<AddTransactionContainer />, {
      state: { ...state, transactions: [gasto] },
    });

    store.getState().openEditSheet(gasto);
    await screen.findByText('Editar gasto');
    await user.click(screen.getByRole('button', { name: 'Eliminar movimiento' }));
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(store.getState().transactions).toEqual([]);
    expect(store.getState().tombstones).toEqual([{ id: 't1', deletedAt: AHORA }]);
    expect(store.getState().sheetOpen).toBe(false);
  });
});

describe('desglose de ticket', () => {
  it('Starbucks: el total pagado manda; el descuento cuadra el consumo de lista', async () => {
    const { user, store } = await abrirHoja('expense');

    await user.type(screen.getByPlaceholderText('0.00'), '174');
    await user.click(screen.getByRole('button', { name: /Desglosar ticket/ }));

    await user.click(screen.getByRole('button', { name: /Agregar concepto/ }));
    await user.type(screen.getByLabelText('Total del concepto'), '200');

    // $200 de consumo no caben en $174 pagados: aviso y no deja guardar.
    expect(screen.getByRole('alert')).toHaveTextContent('más que el total');
    expect(screen.getByRole('button', { name: 'Agregar' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /Agregar descuento/ }));
    await user.type(screen.getByLabelText('Monto del descuento'), '26');

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    const [t] = store.getState().transactions;
    // Lo que se mueve entre cuentas es lo pagado; el desglose viaja adentro.
    expect(t).toMatchObject({
      amount: 174,
      breakdown: {
        items: [{ id: 'bitem_nuevo', amount: 200, categoryId: null }],
        discounts: [{ id: 'bdisc_nuevo', amount: 26, benefitProgramId: null }],
      },
    });
  });

  it('lo no desglosado aparece como "Sin especificar" y baja al agregar conceptos', async () => {
    const { user } = await abrirHoja('expense');

    await user.type(screen.getByPlaceholderText('0.00'), '5000');
    await user.click(screen.getByRole('button', { name: /Desglosar ticket/ }));
    await user.click(screen.getByRole('button', { name: /Agregar concepto/ }));
    await user.type(screen.getByLabelText('Total del concepto'), '1000');

    expect(screen.getByText(/Sin especificar/).parentElement).toHaveTextContent('4,000');
    expect(screen.getByRole('button', { name: 'Agregar' })).toBeEnabled();
  });

  it('abrir un movimiento desglosado muestra sus conceptos', async () => {
    const cena = {
      id: 't1', type: 'expense', date: '2026-01-15', amount: 5000, description: 'El Sato',
      accountId: 'acc_1', categoryId: 'comida', createdAt: 1, updatedAt: 1,
      breakdown: {
        items: [{ id: 'i1', description: 'Nigiris', amount: 1000, quantity: null, unitPrice: null, categoryId: null, size: null, brand: null }],
        discounts: [],
      },
    } as Transaction;
    const { store } = await renderFeature(<AddTransactionContainer />, { state: { ...state, transactions: [cena] } });

    store.getState().openEditSheet(cena);

    expect(await screen.findByText('Nigiris')).toBeInTheDocument();
    expect(screen.getByText(/Sin especificar/)).toBeInTheDocument();
    // El borrador lleva strings de input, no los números guardados.
    expect(store.getState().form?.breakdown?.items[0]).toMatchObject({ amount: '1000' });
  });

  it('apagar el desglose y guardar lo borra del movimiento', async () => {
    const cena = {
      id: 't1', type: 'expense', date: '2026-01-15', amount: 5000, description: 'El Sato',
      accountId: 'acc_1', categoryId: 'comida', createdAt: 1, updatedAt: 1,
      breakdown: { items: [], discounts: [] },
    } as Transaction;
    const { user, store } = await renderFeature(<AddTransactionContainer />, { state: { ...state, transactions: [cena] } });

    store.getState().openEditSheet(cena);
    await screen.findByText('Editar gasto');
    await user.click(screen.getByRole('button', { name: /Desglosar ticket/ }));
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    expect(store.getState().transactions[0]).toMatchObject({ id: 't1', breakdown: null });
  });
});

describe('pago dividido', () => {
  const vales: Account = {
    id: 'acc_3', name: 'Vales', type: 'otro', color: '#3F9C8B', initialBalance: 500, createdAt: 1, updatedAt: 1,
  };

  /** Con consecutivo: concepto, pago y movimientos necesitan ids distintos. */
  async function abrir() {
    let n = 0;
    const ctx = await renderFeature(<AddTransactionContainer />, {
      state: { ...state, accounts: [efectivo, nu, vales] },
      deps: { idGenerator: (prefix?: string) => `${prefix ?? 'id'}_${++n}` },
    });
    ctx.store.getState().openAddSheet('expense');
    await screen.findByText('Nuevo movimiento');
    return ctx;
  }

  async function agregarConcepto(user: Awaited<ReturnType<typeof abrir>>['user'], nombre: string, total: string) {
    await user.click(screen.getByRole('button', { name: /Agregar concepto/ }));
    await user.type(screen.getByPlaceholderText('Ej. Nigiris'), nombre);
    await user.type(screen.getByLabelText('Total del concepto'), total);
  }

  it('dividir, repartir productos y guardar crea las piernas; reabrir una reconstruye el ticket', async () => {
    const { user, store } = await abrir();

    await user.type(screen.getByPlaceholderText('0.00'), '100');
    await user.click(screen.getByRole('button', { name: /Desglosar ticket/ }));
    await agregarConcepto(user, 'Leche', '30');
    await agregarConcepto(user, 'Queso', '70');

    await user.click(screen.getByRole('button', { name: 'Dividir el pago' }));
    const tarjeta = screen.getByRole('group', { name: /^Pago:/ });
    // Sin monto ni pagador no se puede guardar.
    expect(screen.getByRole('button', { name: 'Agregar' })).toBeDisabled();

    await user.click(within(tarjeta).getByRole('button', { name: 'Vales' }));
    await user.type(within(tarjeta).getByLabelText('Monto del pago'), '50');
    expect(screen.getByTestId('main-payment-amount')).toHaveTextContent('$50.00');
    // El desglose cubre todo el total: hay que asignarle productos al pago.
    expect(screen.getByRole('alert')).toHaveTextContent('Faltan conceptos por asignar');

    await user.click(within(tarjeta).getByRole('button', { name: /Repartir productos/ }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(tarjeta).toHaveTextContent('Asignado $50.00 de $50.00');
    // La leche completa y $20 del queso.
    expect(screen.getByText('Vales $20.00 · Principal $50.00')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    expect(store.getState().transactions).toMatchObject([
      { amount: 50, accountId: 'acc_1', split: { role: 'main' }, breakdown: { items: [{ description: 'Queso', amount: 50 }] } },
      { amount: 50, accountId: 'acc_3', split: { role: 'extra' }, breakdown: { items: [{ description: 'Leche', amount: 30 }, { description: 'Queso', amount: 20 }] } },
    ]);
    const antes = store.getState().transactions;

    store.getState().openEditSheet(antes[1]!);

    expect(await screen.findByText('Editar gasto')).toBeInTheDocument();
    expect(screen.getAllByPlaceholderText('0.00')[0]).toHaveValue(100);
    expect(screen.getByTestId('main-payment-amount')).toHaveTextContent('$50.00');
    expect(screen.getByRole('button', { name: /Editar concepto Queso/ })).toHaveTextContent('$70.00');
    expect(store.getState().editingId).toBe(antes[0]!.id);

    // Guardar sin tocar nada deja las mismas piernas.
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(store.getState().transactions).toEqual(antes);
    expect(store.getState().tombstones).toEqual([]);
  });

  it('asignar a mano un concepto a otra persona', async () => {
    const { user, store } = await abrir();

    await user.type(screen.getByPlaceholderText('0.00'), '100');
    await user.click(screen.getByRole('button', { name: /Desglosar ticket/ }));
    await agregarConcepto(user, 'Vino', '40');

    await user.click(screen.getByRole('button', { name: 'Dividir el pago' }));
    const tarjeta = screen.getByRole('group', { name: /^Pago:/ });
    await user.click(within(tarjeta).getByRole('button', { name: 'Otra persona' }));
    await user.type(within(tarjeta).getByLabelText('Nombre de quien pagó'), 'Ana');
    await user.type(within(tarjeta).getByLabelText('Monto del pago'), '40');
    // El concepto sigue abierto: ahí se elige quién lo pagó.
    await user.click(screen.getByRole('button', { name: 'Ana' }));
    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    expect(store.getState().transactions).toMatchObject([
      { amount: 60, accountId: 'acc_1', breakdown: null },
      { amount: 40, accountId: '', paidBy: 'Ana', breakdown: { items: [{ description: 'Vino', amount: 40 }] } },
    ]);
  });

  it('borrar avisa de los pagos ligados y se lleva el ticket completo', async () => {
    const { user, store } = await abrir();

    await user.type(screen.getByPlaceholderText('0.00'), '100');
    await user.click(screen.getByRole('button', { name: 'Dividir el pago' }));
    const tarjeta = screen.getByRole('group', { name: /^Pago:/ });
    await user.click(within(tarjeta).getByRole('button', { name: 'Vales' }));
    await user.type(within(tarjeta).getByLabelText('Monto del pago'), '40');
    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    store.getState().openEditSheet(store.getState().transactions[1]!);
    await screen.findByText('Editar gasto');
    await user.click(screen.getByRole('button', { name: 'Eliminar movimiento' }));
    expect(screen.getByText('¿Eliminar este movimiento y su otro pago?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Eliminar' }));

    expect(store.getState().transactions).toEqual([]);
    expect(store.getState().tombstones).toHaveLength(2);
  });

  describe('aviso antes de borrar pagos extra al guardar', () => {
    /** Una transferencia marcada como gasto, dividida con $40 de vales. */
    async function transferenciaDividida() {
      const ctx = await abrir();
      const { user, store } = ctx;
      await user.click(screen.getByRole('button', { name: 'Transferencia' }));
      await user.type(screen.getByPlaceholderText('0.00'), '100');
      await user.click(screen.getByRole('button', { name: /Marcar como gasto/ }));
      await user.click(screen.getByRole('button', { name: 'Comida' }));
      await user.click(screen.getByRole('button', { name: 'Dividir el pago' }));
      const tarjeta = screen.getByRole('group', { name: /^Pago:/ });
      await user.click(within(tarjeta).getByRole('button', { name: 'Vales' }));
      await user.type(within(tarjeta).getByLabelText('Monto del pago'), '40');
      await user.click(screen.getByRole('button', { name: 'Agregar' }));
      store.getState().openEditSheet(store.getState().transactions[0]!);
      await screen.findByText('Editar transferencia');
      return ctx;
    }

    it('desmarcar como gasto no borra nada hasta confirmarlo', async () => {
      const { user, store } = await transferenciaDividida();
      const antes = store.getState().transactions;

      await user.click(screen.getByRole('button', { name: /Marcar como gasto/ }));
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      const aviso = screen.getByText('Al guardar se eliminará este pago:').parentElement!;
      expect(aviso).toHaveTextContent('Vales$40.00');
      expect(aviso).toHaveTextContent('El pago principal quedará por $100.00.');
      expect(store.getState().transactions).toBe(antes);
      expect(store.getState().sheetOpen).toBe(true);

      await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      expect(screen.queryByText('Al guardar se eliminará este pago:')).not.toBeInTheDocument();
      expect(store.getState().transactions).toBe(antes);

      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await user.click(screen.getByRole('button', { name: 'Guardar y eliminar' }));

      expect(store.getState().transactions).toMatchObject([{ amount: 100, taggedAsExpense: false, split: null }]);
      expect(store.getState().tombstones).toHaveLength(1);
    });

    it('también avisa al apagar la división', async () => {
      const { user, store } = await transferenciaDividida();

      await user.click(screen.getByRole('button', { name: 'Dividir el pago' }));
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      expect(screen.getByText('Al guardar se eliminará este pago:')).toBeInTheDocument();
      expect(store.getState().transactions).toHaveLength(2);
    });

    it('cambiar solo el monto guarda directo', async () => {
      const { user, store } = await transferenciaDividida();

      await user.clear(screen.getByLabelText('Monto del pago'));
      await user.type(screen.getByLabelText('Monto del pago'), '55');
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

      expect(store.getState().sheetOpen).toBe(false);
      expect(store.getState().transactions.map(t => t.amount)).toEqual([45, 55]);
      expect(store.getState().tombstones).toEqual([]);
    });
  });

  it('vincular a MSI suelta la división', async () => {
    const { user, store } = await abrir();

    await user.click(screen.getByRole('button', { name: 'Dividir el pago' }));
    await user.click(screen.getByRole('button', { name: /Vincular a un plan de MSI/ }));

    expect(store.getState().form?.payments).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dividir el pago' })).not.toBeInTheDocument();
  });
});

describe('transferencia que aún no se hace', () => {
  it('el interruptor la guarda como pendiente, y al reabrirla sigue encendido', async () => {
    const { user, store } = await abrirHoja('transfer');
    await user.type(screen.getByPlaceholderText('0.00'), '200');
    await user.click(screen.getByRole('switch', { name: 'Aún no la hago' }));
    await user.click(screen.getByRole('button', { name: 'Agregar' }));

    const [t] = store.getState().transactions;
    expect(t).toMatchObject({ type: 'transfer', amount: 200, pending: true });

    store.getState().openEditSheet(t!);
    const interruptor = await screen.findByRole('switch', { name: 'Aún no la hago' });
    expect(interruptor).toHaveAttribute('aria-checked', 'true');
    await user.click(interruptor);
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(store.getState().transactions[0]).toMatchObject({ pending: false });
  });

  it('un gasto no lo ofrece', async () => {
    await abrirHoja('expense');
    expect(screen.queryByRole('switch', { name: 'Aún no la hago' })).not.toBeInTheDocument();
  });
});

describe('cuentas predeterminadas', () => {
  const debito: Account = { ...efectivo, id: 'acc_3', name: 'Débito', defaultFor: ['expense', 'transferFrom'] };
  const accounts = [efectivo, { ...nu, defaultFor: ['transferTo' as const] }, debito];
  const chips = () => screen.getAllByRole('button', { name: /^(Efectivo|NU|Débito)$/ }).map(b => b.textContent);

  it('en un gasto sale elegida y al frente de la fila', async () => {
    const { store } = await abrirHoja('expense', { accounts });

    expect(store.getState().form!.accountId).toBe('acc_3');
    expect(chips()).toEqual(['Débito', 'Efectivo', 'NU']);
  });

  it('en una transferencia salen origen y destino, cada uno al frente de su fila', async () => {
    const { store } = await abrirHoja('transfer', { accounts });

    expect(store.getState().form).toMatchObject({ fromAccountId: 'acc_3', toAccountId: 'acc_2' });
    expect(chips()).toEqual(['Débito', 'Efectivo', 'NU', 'NU', 'Efectivo']);
  });

  it('cambiar de pestaña a transferencia también las usa', async () => {
    const { store, user } = await abrirHoja('income', { accounts });
    await user.click(screen.getByRole('button', { name: 'Transferencia' }));

    expect(store.getState().form).toMatchObject({ fromAccountId: 'acc_3', toAccountId: 'acc_2' });
  });

  it('editar respeta las cuentas del movimiento', async () => {
    const gasto = {
      id: 't1', type: 'expense', date: '2026-01-15', amount: 250, description: '',
      accountId: 'acc_1', categoryId: 'comida', createdAt: 1, updatedAt: 1,
    } as Transaction;
    const { store } = await renderFeature(<AddTransactionContainer />, {
      state: { ...state, accounts, transactions: [gasto] },
    });
    store.getState().openEditSheet(gasto);
    await screen.findByText('Editar gasto');

    expect(store.getState().form!.accountId).toBe('acc_1');
  });
});
