# Plan: cuentas predeterminadas para gastos y transferencias

Implementa [tasks/cuentas-predeterminadas.md](../../tasks/cuentas-predeterminadas.md). **Estado: implementada.**

> Este plan es una foto del enfoque al momento de escribirlo. Si la implementación se desvía, o un cambio posterior toca el código que describe, **actualiza este archivo en el mismo cambio** (ver "Keeping specs and plans in sync with the code" en CLAUDE.md).

## Diseño

### Dato

`Account` gana un campo opcional en [types.ts](../../src/shared/domain/types.ts): `defaultFor?: AccountDefaultRole[]`, con `'expense' | 'transferFrom' | 'transferTo'`. Ausente = para nada.

Va en la cuenta y no en una colección de preferencias por lo mismo que `excludeFromTotals` va en la categoría: Firestore, el modo local, el respaldo `.json` y el respaldo por correo ya guardan el registro completo, así que no hay colección nueva, migración ni reglas que tocar. Además, al borrar la cuenta la preferencia se va sola y no queda un id colgado.

El costo es que "una por uso" no lo garantiza la forma del dato: dos dispositivos sin señal pueden dejar dos marcadas. Al leer gana la primera de la lista, y volver a elegir limpia las demás.

### Dominio y caso de uso (feature `accounts`)

- [default-accounts.ts](../../src/features/accounts/domain/default-accounts.ts): `findDefaultAccount` y `withDefaultFirst` (la misma lista con la predeterminada al frente).
- [set-default-account.ts](../../src/features/accounts/application/set-default-account.ts): `ReaderIO`. Desmarca a la anterior y, entre origen y destino, quita la cuenta del lado contrario. Las cuentas que no cambian conservan su referencia y su `updatedAt`: solo se guarda lo que cambió.

### Formulario (feature `transactions`)

- `initialFormState` ([form.ts](../../src/features/transactions/domain/form.ts)) toma las predeterminadas. **Conserva su firma**, así que abrir la hoja, cambiar de pestaña y escanear un ticket las usan sin cambios. En una transferencia, el lado sin preferencia toma la primera cuenta que no sea la del otro.
- `AddTransactionSheet` ordena sus filas con `withDefaultFirst`. Elegir como origen la cuenta que estaba de destino empuja el destino a la predeterminada, si está libre.

### UI

`DefaultAccountsContainer` / `DefaultAccountsModal` (feature `accounts`), abierta desde Ajustes con `openFromSettings('defaultAccounts')` y montada en `<Sheets/>`. Reutiliza `AccountChips`, que trae buscador y gana `aria-pressed`.

## Archivos tocados

- `src/shared/domain/types.ts`, `src/shared/ui/account-chips.tsx`
- `src/features/accounts/`: `domain/default-accounts.ts`, `application/set-default-account.ts`, `store/accounts-slice.ts`, `ui/{components/DefaultAccountsModal,containers/DefaultAccountsContainer}.tsx`
- `src/features/transactions/`: `domain/form.ts`, `ui/components/AddTransactionSheet.tsx`
- `src/features/settings/`: slice, modal y container
- `src/app/store/ui-slice.ts`, `src/app/ui/Shells.tsx`
- `CLAUDE.md`, `tasks/cuentas-predeterminadas.md`, `tasks/README.md`

## Verificación

- `npm test` y `npm run typecheck`.
- En el navegador, en modo local: elegir las tres, abrir un gasto y una transferencia, recargar y comprobar que siguen; repetir a ≥ 1024px.
