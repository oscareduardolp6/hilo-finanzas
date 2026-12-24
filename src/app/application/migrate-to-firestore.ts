/* Caso de uso: sembrar Firestore con el snapshot local, una vez por
   dispositivo al iniciar sesión.

   El usuario confirmó que su teléfono es la fuente de la verdad y que no le
   importa perder lo que solo exista en otro dispositivo — así que la regla es
   deliberadamente simple: si Firestore YA tiene datos (de este dispositivo o
   de cualquier otro que haya iniciado sesión antes), no se toca; si está
   vacío y este dispositivo tiene un snapshot local, se sube. Sin merge. Ver
   "Migración de datos existentes" en agents/plans/backend-sync.md.

   **"Vacío" significa que la lectura funcionó y no había documento** — no
   que la lectura falló. Antes las dos cosas se confundían (`getOrElse(null)`)
   y eso borró datos reales en producción (noviembre de 2026): un arranque con
   mala señal no pudo leer Firestore, lo tomó por vacío y subió encima el
   snapshot local de este dispositivo, congelado desde el día de la migración
   (septiembre). Si no se puede leer el remoto, no se sabe nada de él, y lo
   único seguro es no escribir.

   Es un `ReaderTask`, no un `ReaderTaskEither`, por la misma razón que
   `hydrate`: un fallo aquí no debe impedir que la app arranque. Se llama
   desde `hydrateFromRepositories` (data-slice.ts), justo antes de `hydrate`
   — es la otra excepción documentada a "solo un slice llama runR*", por la
   misma razón que ya aplica a la hidratación: corre antes de que el store
   termine de armarse. */

import type { Either } from 'fp-ts/Either';
import * as E from 'fp-ts/Either';
import type * as RT from 'fp-ts/ReaderTask';
import type { HiloError } from '../../shared/domain/errors';
import type { Deps } from '../dependencies';
import { readStoredState } from './hydrate';
import type { StoredState } from './hydrate';

export type MigrationResult = {
  /** Lo que se leyó, para que la hidratación no lo vuelva a pedir. */
  readonly remote: Either<HiloError, StoredState | null>;
  /** `true` si se subió el snapshot local: lo leído ya no vale, hay que releer. */
  readonly seeded: boolean;
};

export const migrateToFirestore: RT.ReaderTask<Deps, MigrationResult> = (deps) => async () => {
  const remote = await readStoredState(deps)();
  // Lectura fallida: no sabemos si Firestore tiene datos, así que no se toca.
  if (E.isLeft(remote)) return { remote, seeded: false };
  // Firestore ya tiene datos: gana la nube, no se toca.
  if (remote.right !== null) return { remote, seeded: false };

  const local = await deps.legacyLocalStateRepository.load();
  if (E.isLeft(local) || local.right === null) return { remote, seeded: false }; // nada local que subir.

  await deps.stateRepository.save(local.right)();
  return { remote, seeded: true };
};
