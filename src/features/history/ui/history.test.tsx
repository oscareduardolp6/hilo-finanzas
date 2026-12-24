/* El historial por su container, sin montar `<App/>`.

   El cursor de mes arranca en el mes real en curso, así que las fechas se
   construyen sobre él — igual que en el test de Inicio. */

import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import type { Account, Category, InstallmentPlan, Transaction } from '../../../shared/domain/types';
import { renderFeature } from '../../../test/render-feature';
import { HistoryContainer } from './containers/HistoryContainer';

const ahora = new Date();
const mes = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;

const efectivo: Account = { id: 'a1', name: 'Efectivo', type: 'efectivo', color: '#3F9C8B', initialBalance: 0 };
const banco: Account = { id: 'a2', name: 'Banco', type: 'debito', color: '#7B9CC7', initialBalance: 0 };

const comida: Category = { id: 'comida', name: 'Comida', icon: 'UtensilsCrossed', color: '#3F9C8B', type: 'expense' };
const ropa: Category = { id: 'ropa', name: 'Ropa', icon: 'Shirt', color: '#C77B7B', type: 'expense' };
const sueldo: Category = { id: 'sueldo', name: 'Sueldo', icon: 'Briefcase', color: '#6FA8A0', type: 'income' };

const audifonos: InstallmentPlan = {
  id: 'msi_1', description: 'Audífonos', store: 'Walmart', totalAmount: 900,
  installmentsCount: 6, categoryId: 'ropa', startDate: '2026-01-01', createdAt: 1,
};

const tacos: Transaction = {
  id: 'g1', type: 'expense', date: `${mes}-05`, amount: 180, description: 'Tacos',
  accountId: 'a1', categoryId: 'comida', store: 'Oxxo', createdAt: 1,
};
const tenis: Transaction = {
  id: 'g2', type: 'expense', date: `${mes}-06`, amount: 300, description: 'Tenis',
  accountId: 'a1', categoryId: 'ropa', store: 'Walmart', createdAt: 2,
};
const quincena: Transaction = {
  id: 'i1', type: 'income', date: `${mes}-01`, amount: 500, description: 'Quincena',
  accountId: 'a1', categoryId: 'sueldo', createdAt: 3,
};
const abono: Transaction = {
  id: 'p1', type: 'transfer', date: `${mes}-07`, amount: 150, description: 'Pago',
  fromAccountId: 'a1', toAccountId: 'a2', taggedAsExpense: true,
  categoryId: 'ropa', installmentPlanId: 'msi_1', createdAt: 4,
};
/* De hace años: solo aparece con "todo el tiempo" o buscando. */
const antiguo: Transaction = {
  id: 'g0', type: 'expense', date: '2020-05-01', amount: 50, description: 'Café antiguo',
  accountId: 'a1', categoryId: 'comida', store: 'Oxxo', createdAt: 0,
};

const base = {
  accounts: [efectivo, banco],
  categories: [comida, ropa, sueldo],
  installmentPlans: [audifonos],
  transactions: [tacos, tenis, quincena, abono, antiguo],
};

/** Las filas de movimiento: son los únicos botones con importe. */
const filas = (container: HTMLElement) =>
  [...container.querySelectorAll('button')]
    .map(b => b.textContent || '')
    .filter(t => t.includes('$'));

const contiene = (container: HTMLElement, texto: string) =>
  filas(container).some(f => f.includes(texto));

describe('alcance temporal', () => {
  it('por defecto solo el mes en curso', async () => {
    const { container } = await renderFeature(<HistoryContainer />, { state: base });

    expect(contiene(container, 'Tacos')).toBe(true);
    expect(contiene(container, 'Café antiguo')).toBe(false);
  });

  it('"Ver todo el tiempo" trae los de otros meses y desactiva el pager', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.click(screen.getByRole('button', { name: 'Ver todo el tiempo' }));

    expect(contiene(container, 'Café antiguo')).toBe(true);
    expect(screen.getByRole('button', { name: 'Mes anterior' })).toBeDisabled();
    expect(screen.getByText('Todo el tiempo')).toBeInTheDocument();
  });
});

describe('filtros', () => {
  it('por tipo: "Ingresos" deja solo el ingreso', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.click(screen.getByRole('button', { name: 'Ingresos' }));

    expect(filas(container)).toHaveLength(1);
    expect(contiene(container, 'Quincena')).toBe(true);
  });

  it('"MSI" no filtra por tipo de movimiento, sino por tener plan vinculado', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.click(screen.getByRole('button', { name: 'MSI' }));

    expect(filas(container)).toHaveLength(1);
    expect(contiene(container, 'Pago')).toBe(true);
  });

  it('el desplegable de categoría solo ofrece las de gasto', async () => {
    await renderFeature(<HistoryContainer />, { state: base });

    const select = screen.getByDisplayValue('Todas las categorías');
    const opciones = [...select.querySelectorAll('option')].map(o => o.textContent);
    expect(opciones).toEqual(['Todas las categorías', 'Comida', 'Ropa']);
  });

  it('por cuenta: la transferencia aparece en origen y destino', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.selectOptions(screen.getByLabelText('Cuenta'), 'a2');

    expect(filas(container)).toHaveLength(1);
    expect(contiene(container, 'Pago')).toBe(true);

    await user.selectOptions(screen.getByLabelText('Cuenta'), 'a1');

    expect(filas(container)).toHaveLength(4);
    expect(contiene(container, 'Pago')).toBe(true);
  });

  it('categoría y tienda se componen', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.selectOptions(screen.getByDisplayValue('Todas las categorías'), 'ropa');
    await user.selectOptions(screen.getByDisplayValue('Todas las tiendas'), 'Walmart');

    // El abono también es de "ropa", pero su tienda es null: lo descarta el
    // segundo filtro.
    expect(filas(container)).toHaveLength(1);
    expect(contiene(container, 'Tenis')).toBe(true);
  });

  it('sin resultados lo dice, y distingue filtros de búsqueda', async () => {
    const { user } = await renderFeature(<HistoryContainer />, { state: base });

    await user.selectOptions(screen.getByDisplayValue('Todas las tiendas'), 'Oxxo');
    await user.click(screen.getByRole('button', { name: 'Ingresos' }));

    expect(screen.getByText('No hay movimientos con estos filtros.')).toBeInTheDocument();
  });
});

describe('buscador', () => {
  it('busca en todo el tiempo aunque el cursor esté en el mes actual', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.type(screen.getByPlaceholderText('Buscar en el historial…'), 'cafe');

    // Sin acentos y en minúsculas encuentra "Café antiguo", de 2020.
    expect(contiene(container, 'Café antiguo')).toBe(true);
    expect(screen.getByText('Buscando en todo el tiempo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mes anterior' })).toBeDisabled();
  });

  it('encuentra un abono por el nombre de su plan MSI', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.type(screen.getByPlaceholderText('Buscar en el historial…'), 'audifonos');

    expect(filas(container)).toHaveLength(1);
    expect(contiene(container, 'Pago')).toBe(true);
  });

  it('resalta lo que coincide', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.type(screen.getByPlaceholderText('Buscar en el historial…'), 'Tacos');

    expect(container.querySelector('mark')).not.toBeNull();
  });

  it('la X limpia la búsqueda y devuelve el pager', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.type(screen.getByPlaceholderText('Buscar en el historial…'), 'cafe');
    await user.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }));

    expect(contiene(container, 'Café antiguo')).toBe(false);
    expect(screen.getByRole('button', { name: 'Mes anterior' })).toBeEnabled();
  });

  it('sin coincidencias lo dice con su propio texto', async () => {
    const { user } = await renderFeature(<HistoryContainer />, { state: base });

    await user.type(screen.getByPlaceholderText('Buscar en el historial…'), 'zzzz');

    expect(screen.getByText('No hay movimientos que coincidan.')).toBeInTheDocument();
  });
});

describe('autocompletado', () => {
  const buscador = () => screen.getByPlaceholderText('Buscar en el historial…');
  const opciones = () => screen.queryAllByRole('option').filter(o => o.tagName === 'LI').map(o => o.textContent);

  it('solo aparece al escribir, sin importar acentos, planes incluidos', async () => {
    const { user } = await renderFeature(<HistoryContainer />, { state: base });

    await user.click(buscador());
    expect(opciones()).toEqual([]);

    await user.type(buscador(), 'audi');
    expect(opciones()).toEqual(['Audífonos']);
  });

  it('elegir una la busca y cierra la lista', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: base });

    await user.type(buscador(), 'caf');
    await user.click(screen.getByRole('option', { name: 'Café antiguo' }));

    expect(buscador()).toHaveValue('Café antiguo');
    expect(opciones()).toEqual([]);
    expect(filas(container)).toHaveLength(1);
  });

  it('se maneja con el teclado: flechas, Enter y Escape', async () => {
    const { user } = await renderFeature(<HistoryContainer />, { state: base });

    await user.type(buscador(), 't');
    expect(opciones()).toEqual(['Tenis', 'Tacos', 'Walmart', 'Café antiguo']);

    // Arriba desde lo escrito da la vuelta a la última; abajo regresa.
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('option', { name: 'Café antiguo' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    const tacosOpcion = screen.getByRole('option', { name: 'Tacos' });
    expect(tacosOpcion).toHaveAttribute('aria-selected', 'true');
    expect(buscador()).toHaveAttribute('aria-activedescendant', tacosOpcion.id);

    await user.keyboard('{Enter}');
    expect(buscador()).toHaveValue('Tacos');

    await user.type(buscador(), '{Backspace}');
    expect(opciones()).toEqual(['Tacos']);
    await user.keyboard('{Escape}');
    expect(opciones()).toEqual([]);
    expect(buscador()).toHaveValue('Taco');
  });

  it('se cierra al salir del campo', async () => {
    const { user } = await renderFeature(<HistoryContainer />, { state: base });

    await user.type(buscador(), 'wal');
    expect(opciones()).toEqual(['Walmart']);
    await user.tab();
    expect(opciones()).toEqual([]);
  });
});

describe('listas largas', () => {
  const muchos: Transaction[] = Array.from({ length: 120 }, (_, i) => ({
    ...tacos, id: `n${i}`, description: `Compra ${i}`, date: '2020-01-01', createdAt: i,
  }));

  it('pinta por partes, y cambiar la búsqueda vuelve al principio', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: { ...base, transactions: muchos } });
    const buscador = screen.getByPlaceholderText('Buscar en el historial…');

    await user.type(buscador, 'compr');
    expect(filas(container)).toHaveLength(50);
    expect(contiene(container, 'Compra 119')).toBe(true);

    await user.click(screen.getByText('Mostrar más (70)'));
    expect(filas(container)).toHaveLength(100);
    await user.click(screen.getByText('Mostrar más (20)'));
    expect(filas(container)).toHaveLength(120);
    expect(screen.queryByText(/^Mostrar más/)).toBeNull();

    await user.type(buscador, 'a');
    expect(filas(container)).toHaveLength(50);
  });

  it('encuentra algo aunque quede más allá de la primera parte', async () => {
    const { user, container } = await renderFeature(<HistoryContainer />, { state: { ...base, transactions: muchos } });

    await user.type(screen.getByPlaceholderText('Buscar en el historial…'), 'compra 0');

    expect(filas(container)).toHaveLength(1);
  });
});

describe('registrados por Claude', () => {
  const cafe: Transaction = { ...tacos, id: 'c1', description: 'Café de Claude', source: { via: 'claude', key: 'k' } };

  it.each([false, true])('llevan una marca y se pueden filtrar (escritorio: %s)', async (desktop) => {
    const { container, user } = await renderFeature(<HistoryContainer desktop={desktop} />, { state: { ...base, transactions: [...base.transactions, cafe] } });

    const marca = screen.getByRole('img', { name: 'Registrado por Claude' });
    expect(marca.closest('button')).toHaveTextContent('Café de Claude');

    await user.click(screen.getByRole('button', { name: 'De Claude' }));
    expect(contiene(container, 'Café de Claude')).toBe(true);
    expect(contiene(container, 'Tacos')).toBe(false);
  });

  it('sin ninguno, no hay marca ni botón', async () => {
    await renderFeature(<HistoryContainer />, { state: base });

    expect(screen.queryByRole('img', { name: 'Registrado por Claude' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'De Claude' })).toBeNull();
  });
});

describe('abrir un movimiento', () => {
  it('lo lleva a la hoja de edición', async () => {
    const { user, store } = await renderFeature(<HistoryContainer />, { state: base });

    await user.click(screen.getByRole('button', { name: /^Tenis/ }));

    expect(store.getState().sheetOpen).toBe(true);
    expect(store.getState().editingId).toBe('g2');
  });
});

describe('escritorio', () => {
  it('monta la variante ancha con los mismos datos', async () => {
    const { container } = await renderFeature(<HistoryContainer desktop />, { state: base });

    expect(container.querySelector('.rounded-2xl.p-6')).not.toBeNull();
    expect(contiene(container, 'Tacos')).toBe(true);
  });
});
