/* Caso de uso: cargar lo persistido al arrancar.

   Es un `ReaderTask`, NO un `ReaderTaskEither`, y eso es deliberado: la
   hidratación **no puede fallar** desde el punto de vista del usuario. Si no se
   puede leer el estado, la app arranca con los datos de ejemplo y avisa.

   Cada lectura se recupera por separado, con su propio fallback, porque cada
   una significa algo distinto cuando falta:
     - estado        → `null`, y el store conserva la semilla de demo — pero
                       además sale `dataLoadFailed: true`, para que el store
                       NO guarde nada encima (ver `persistence.ts`): una
                       lectura fallida no es un perfil nuevo, y autoguardar la
                       demo pisaría los datos reales del usuario en Firestore
     - config OCR    → `null`, y queda la config vacía
     - modo privado  → `false`, los saldos se ven por defecto */

import { sequenceS } from 'fp-ts/Apply';
import type { Either } from 'fp-ts/Either';
import * as E from 'fp-ts/Either';
import * as RT from 'fp-ts/ReaderTask';
import * as T from 'fp-ts/Task';
import * as TE from 'fp-ts/TaskEither';
import { pipe } from 'fp-ts/function';
import type { HiloError } from '../../shared/domain/errors';
import type { CloudSnapshot } from '../../shared/domain/ports';
import type { DataState, OcrSettings } from '../../shared/domain/types';
import type { Deps } from '../dependencies';

/** Lo leído: el estado y, si vino de la nube, qué tan completo está. */
export type StoredState = {
  readonly data: DataState;
  readonly cloud: CloudSnapshot | null;
};

export type HydratedState = {
  /** `null` = perfil nuevo (o lectura fallida): el store se queda con los
   *  datos de ejemplo. */
  data: DataState | null;
  /** Solo con sesión: si falta historial y qué quedó pendiente de enviar. */
  cloud: CloudSnapshot | null;
  /** `true` si leer el estado FALLÓ (no es lo mismo que "no había nada"). */
  dataLoadFailed: boolean;
  ocrSettings: OcrSettings | null;
  /** Siempre presente: si no había, se asume `false` (saldos visibles). */
  hideBalances: boolean;
};

/** Lee el estado de donde viva. Con Firestore, solo lo necesario para arrancar:
 *  el resto del historial llega después (ver `cloud-sync.ts`). */
export const readStoredState: RT.ReaderTask<Deps, Either<HiloError, StoredState | null>> = ({ stateRepository }) =>
  stateRepository.cloud
    ? pipe(stateRepository.cloud.loadRecent, TE.map((cloud) => cloud && { data: cloud.data, cloud }))
    : pipe(stateRepository.load, TE.map((data) => data && { data, cloud: null }));

/** Lee un puerto y absorbe su error con un valor por defecto. */
const readOr =
  <A>(select: (deps: Deps) => TE.TaskEither<HiloError, A>, fallback: A): RT.ReaderTask<Deps, A> =>
  (deps) =>
    pipe(
      select(deps),
      TE.getOrElse(() => T.of(fallback)),
    );

/** `stored` es de dónde sale el estado: normalmente, lo que ya leyó
 *  `migrateToFirestore`, para no leerlo dos veces en cada arranque. */
export const hydrateFrom = (
  stored: RT.ReaderTask<Deps, Either<HiloError, StoredState | null>>,
): RT.ReaderTask<Deps, HydratedState> =>
  pipe(
    // ApplyPar: las lecturas van en paralelo, como los `.then` sueltos del
    // efecto original.
    sequenceS(RT.ApplyPar)({
      stored,
      ocrSettings: readOr<OcrSettings | null>((d) => d.ocrSettingsRepository.load, null),
      hideBalances: readOr<boolean | null>((d) => d.hideBalancesRepository.load, null),
    }),
    RT.map(({ stored: result, ocrSettings, hideBalances }) => {
      const found = E.isRight(result) ? result.right : null;
      return {
        data: found?.data ?? null,
        cloud: found?.cloud ?? null,
        dataLoadFailed: E.isLeft(result),
        ocrSettings,
        hideBalances: hideBalances ?? false,
      };
    }),
  );

export const hydrate: RT.ReaderTask<Deps, HydratedState> = hydrateFrom(readStoredState);
