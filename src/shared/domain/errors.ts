/* Canal de error de los casos de uso. Los que tocan IO devuelven
   `Either<HiloError, A>` en vez de lanzar, así el tipo dice qué puede fallar.
   El `match` ocurre en el slice de zustand — el único punto de run.

   IMPORTANTE: los textos que devuelve `messageFor` son contrato de test. Los
   assertions de `test/integration/` y `test/unit/receipt.test.js` los comparan
   literalmente; cambiarlos rompe la suite (y, antes que eso, la UI en español). */

export type HiloError =
  | { readonly _tag: 'PersistenceError'; readonly cause: unknown }
  /** Sin conexión, o el servidor no respondió a tiempo. */
  | { readonly _tag: 'Offline'; readonly cause: unknown }
  | { readonly _tag: 'InvalidPayload'; readonly message: string }
  | { readonly _tag: 'ReceiptApiError'; readonly status: number; readonly message: string }
  | { readonly _tag: 'CsvParseError'; readonly message: string }
  | { readonly _tag: 'CameraUnavailable'; readonly message: string; readonly cause: unknown };

export const persistenceError = (cause: unknown): HiloError => ({ _tag: 'PersistenceError', cause });

export const offlineError = (cause: unknown): HiloError => ({ _tag: 'Offline', cause });

export const invalidPayload = (message: string): HiloError => ({ _tag: 'InvalidPayload', message });

export const receiptApiError = (status: number, message: string): HiloError => ({
  _tag: 'ReceiptApiError',
  status,
  message,
});

export const csvParseError = (message: string): HiloError => ({ _tag: 'CsvParseError', message });

export const cameraUnavailable = (message: string, cause: unknown): HiloError => ({
  _tag: 'CameraUnavailable',
  message,
  cause,
});

/** Toast cuando NO se pudo leer el estado guardado al arrancar (p. ej. sin
 *  señal). La app muestra la demo pero bloquea todo guardado hasta recargar:
 *  guardar ahí pisaría los datos reales del usuario con la demo. Contrato de
 *  test, como los de `messageFor`. */
export const LOAD_FAILED_MESSAGE = 'No se pudieron cargar tus datos. Recarga la app: lo que cambies ahora no se guardará';

/** Toast al registrar sin conexión: el cambio quedó en la cola del dispositivo. */
export const SAVED_ON_DEVICE_MESSAGE = 'Sin conexión: quedó guardado aquí y se enviará al reconectar';

/** Toast al abrir sin conexión con la copia local. */
export const OFFLINE_COPY_MESSAGE = 'Sin conexión: ves los últimos datos guardados en este dispositivo';

/** Toast cuando otro dispositivo cambió o borró el mismo registro. */
export const CHANGED_ELSEWHERE_MESSAGE = 'Ese registro cambió en otro dispositivo. Se cargó la versión más reciente';

/** Toast al pedir algo que necesita todo el historial antes de tenerlo. */
export const HISTORY_LOADING_MESSAGE = 'Terminando de cargar tu historial…';
export const HISTORY_FAILED_MESSAGE = 'No se pudo cargar tu historial. Revisa tu conexión';

/** Texto que ve el usuario en el toast. */
export const messageFor = (error: HiloError): string => {
  switch (error._tag) {
    // El fallo de guardado. La hidratación fallida no pasa por aquí: deja los
    // datos de ejemplo y su propio toast, `LOAD_FAILED_MESSAGE`.
    case 'PersistenceError':
    case 'Offline':
      return 'No se pudo guardar el cambio localmente';
    // Los demás ya traen su mensaje en español desde donde se construyeron:
    // `scanReceipt` mapea 401/429 a su texto, y el gateway de cámara distingue
    // permiso denegado de cámara ausente, que es lo que el usuario necesita
    // saber para arreglarlo.
    case 'CameraUnavailable':
    case 'InvalidPayload':
    case 'ReceiptApiError':
    case 'CsvParseError':
      return error.message;
  }
};
