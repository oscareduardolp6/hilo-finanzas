/* Firestore por REST, con la sesión del usuario: se aplican las reglas.

   El SDK de Firebase no sirve aquí (abre conexiones permanentes) y pesa de más.
   Regla que no se negocia: **una lectura fallida nunca es "vacío"**. Un documento
   ausente es `null`; cualquier otra cosa lanza. */

import { encode, encodeFields, fieldPath } from './values';
import type { RestFields } from './values';

export type FirestoreConfig = {
  readonly baseUrl: string;
  readonly projectId: string;
  readonly idToken: string;
  readonly timeoutMs?: number;
};

/** Los campos van como llegan, sin convertir (ver `values.ts`): un mes tiene
 *  cientos de movimientos y casi siempre basta con mirar unos cuantos. */
export type Docs = ReadonlyMap<string, RestFields | null>;

/** Una escritura parcial: solo toca lo que nombra. No hay forma de borrar ni de
 *  reemplazar un documento completo. */
export type Write = {
  readonly path: string;
  /** Campos que se ponen, por su ruta. */
  readonly set?: readonly (readonly [path: readonly string[], value: unknown])[];
  /** Se agrega al final de la lista, si no estaba. */
  readonly append?: readonly (readonly [path: readonly string[], value: unknown])[];
  readonly increment?: readonly (readonly [path: readonly string[], by: number])[];
  /** Campos que llevan la hora del servidor. */
  readonly serverTime?: readonly string[];
};

export class FirestoreError extends Error {
  constructor(readonly status: string) {
    super(`Firestore respondió ${status}.`);
  }
}

/** Pasajeros: otro guardado se cruzó, o falló el transporte. */
const RETRYABLE = new Set([
  'ABORTED', 'FAILED_PRECONDITION', 'ALREADY_EXISTS', 'NOT_FOUND',
  'UNAVAILABLE', 'DEADLINE_EXCEEDED', 'INTERNAL', 'NETWORK',
]);
const ATTEMPTS = 5;

type BatchItem = {
  found?: { name: string; fields?: RestFields; updateTime: string };
  missing?: string;
};

/** La versión de un documento al leerlo: lo que debe seguir siendo cierto al guardar. */
type Version = { readonly updateTime: string } | { readonly exists: false };

export type Transaction = {
  get(paths: readonly string[]): Promise<Docs>;
};

export type Firestore = {
  get(paths: readonly string[]): Promise<Docs>;
  /** Lee, decide y escribe todo junto o nada. Si algo de lo leído cambió entre
   *  tanto, vuelve a empezar. `work` puede correr varias veces, y también después
   *  de un guardado cuya respuesta se perdió: debe reconocer lo que ya hizo.
   *
   *  No usa `beginTransaction`: Firestore se lo niega a una sesión de usuario
   *  (el emulador no). Es el mismo mecanismo del SDK web: cada documento leído
   *  se guarda, o se verifica, con la condición de que siga en su versión. */
  runTransaction<A>(work: (tx: Transaction) => Promise<{ writes: readonly Write[]; result: A }>): Promise<A>;
};

export function createFirestore(config: FirestoreConfig): Firestore {
  const root = `projects/${config.projectId}/databases/(default)/documents`;

  const call = async (method: string, body: unknown): Promise<unknown> => {
    let response: Response;
    let data: unknown;
    try {
      response = await fetch(`${config.baseUrl}/v1/${root}:${method}?prettyPrint=false`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.idToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.timeoutMs ?? 10_000),
      });
      data = await response.json();
    } catch {
      throw new FirestoreError('NETWORK');
    }
    if (!response.ok) {
      const { error } = ((Array.isArray(data) ? data[0] : data) ?? {}) as { error?: { status?: string } };
      throw new FirestoreError(error?.status ?? String(response.status));
    }
    return data;
  };

  const read = async (paths: readonly string[]): Promise<{ docs: Docs; versions: Map<string, Version> }> => {
    const items = (await call('batchGet', { documents: paths.map((p) => `${root}/${p}`) })) as BatchItem[];
    const docs = new Map<string, RestFields | null>();
    const versions = new Map<string, Version>();
    for (const { found, missing } of items) {
      const path = (found?.name ?? missing)?.slice(root.length + 1);
      if (path === undefined) continue;
      docs.set(path, found ? found.fields ?? {} : null);
      versions.set(path, found ? { updateTime: found.updateTime } : { exists: false });
    }
    // Una respuesta cortada no puede pasar por "no existe".
    if (paths.some((p) => !docs.has(p))) throw new FirestoreError('INTERNAL');
    return { docs, versions };
  };

  const toRest = (w: Write) => {
    const fields: Record<string, unknown> = {};
    for (const [path, value] of w.set ?? []) {
      let target = fields;
      for (const segment of path.slice(0, -1)) target = (target[segment] ??= {}) as Record<string, unknown>;
      target[path[path.length - 1]!] = value;
    }
    return {
      update: { name: `${root}/${w.path}`, fields: encodeFields(fields) },
      // Siempre presente: sin máscara, Firestore reemplazaría el documento.
      updateMask: { fieldPaths: (w.set ?? []).map(([path]) => fieldPath(path)) },
      updateTransforms: [
        ...(w.append ?? []).map(([path, value]) => ({ fieldPath: fieldPath(path), appendMissingElements: { values: [encode(value)] } })),
        ...(w.increment ?? []).map(([path, by]) => ({ fieldPath: fieldPath(path), increment: encode(by) })),
        ...(w.serverTime ?? []).map((field) => ({ fieldPath: fieldPath([field]), setToServerValue: 'REQUEST_TIME' })),
      ],
    };
  };

  const attempt = async <A>(work: (tx: Transaction) => Promise<{ writes: readonly Write[]; result: A }>): Promise<A> => {
    const seen = new Map<string, Version>();
    const { writes, result } = await work({
      get: async (paths) => {
        const { docs, versions } = await read(paths);
        for (const [path, version] of versions) seen.set(path, version);
        return docs;
      },
    });
    if (writes.length === 0) return result;
    const written = new Set(writes.map((w) => w.path));
    // Escribir sin haber leído sería escribir a ciegas.
    if (writes.some((w) => !seen.has(w.path))) throw new Error('Se intentó guardar un documento sin leerlo antes.');
    await call('commit', {
      writes: [
        ...writes.map((w) => ({ ...toRest(w), currentDocument: seen.get(w.path) })),
        ...[...seen].filter(([path]) => !written.has(path)).map(([path, version]) => ({ verify: `${root}/${path}`, currentDocument: version })),
      ],
    });
    return result;
  };

  return {
    get: async (paths) => (await read(paths)).docs,

    async runTransaction(work) {
      for (let n = 1; ; n += 1) {
        try {
          return await attempt(work);
        } catch (e) {
          if (!(e instanceof FirestoreError) || !RETRYABLE.has(e.status) || n >= ATTEMPTS) throw e;
          await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** n * (0.5 + Math.random() / 2)));
        }
      }
    },
  };
}
