/* Casos de uso de guardado: el estado completo (modo local, o restaurar un
   respaldo) y solo lo que cambió (Firestore).

   Este SÍ es un `ReaderTaskEither`: cuando falla, el usuario tiene que
   enterarse. El slice hace el `match` y convierte el `Left` en el toast
   'No se pudo guardar el cambio localmente'. */

import * as RTE from 'fp-ts/ReaderTaskEither';
import { pipe } from 'fp-ts/function';
import * as TE from 'fp-ts/TaskEither';
import { persistenceError } from '../../shared/domain/errors';
import type { HiloError } from '../../shared/domain/errors';
import type { SaveOutcome } from '../../shared/domain/ports';
import type { RecordChange } from '../../shared/domain/state-diff';
import type { DataState } from '../../shared/domain/types';
import type { Deps } from '../dependencies';

export const persist = (state: DataState): RTE.ReaderTaskEither<Deps, HiloError, void> =>
  pipe(
    RTE.ask<Deps, HiloError>(),
    RTE.chainTaskEitherK((deps) => deps.stateRepository.save(state)),
  );

/** Guarda SOLO los registros que cambiaron (con sesión de Google). */
export const persistChanges =
  (changes: readonly RecordChange[]): RTE.ReaderTaskEither<Deps, HiloError, SaveOutcome> =>
  ({ stateRepository }) =>
    stateRepository.cloud
      ? stateRepository.cloud.saveChanges(changes)
      : TE.left(persistenceError(new Error('Este repositorio no guarda por registro.')));

/** El modo privado es local del dispositivo: su
 *  fallo se ignora, no hay nada útil que decirle al usuario. */
export const persistHideBalances = (
  hideBalances: boolean,
): RTE.ReaderTaskEither<Deps, HiloError, void> =>
  pipe(
    RTE.ask<Deps, HiloError>(),
    RTE.chainTaskEitherK((deps) => deps.hideBalancesRepository.save(hideBalances)),
  );
