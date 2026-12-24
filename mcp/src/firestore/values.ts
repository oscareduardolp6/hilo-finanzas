/* JSON de JavaScript ↔ el formato con tipos de la API REST de Firestore. */

export type RestValue = { readonly [type: string]: unknown };
export type RestFields = { [field: string]: RestValue };

export function encode(value: unknown): RestValue {
  if (value === null) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Igual que el SDK web: entero si lo es, para que un mismo monto quede idéntico.
    return Number.isSafeInteger(value) && !Object.is(value, -0) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (typeof value === 'object') return { mapValue: { fields: encodeFields(value as Record<string, unknown>) } };
  throw new Error(`Firestore no guarda valores de tipo ${typeof value}.`);
}

/** Un campo `undefined` es un campo ausente. */
export const encodeFields = (record: Readonly<Record<string, unknown>>): RestFields =>
  Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined).map(([k, v]) => [k, encode(v)]));

export function decode(value: RestValue): unknown {
  if ('stringValue' in value) return value['stringValue'];
  if ('integerValue' in value || 'doubleValue' in value) return Number(value['integerValue'] ?? value['doubleValue']);
  if ('booleanValue' in value) return value['booleanValue'];
  if ('nullValue' in value) return null;
  if ('mapValue' in value) return decodeFields((value['mapValue'] as { fields?: RestFields }).fields);
  if ('arrayValue' in value) return ((value['arrayValue'] as { values?: RestValue[] }).values ?? []).map(decode);
  if ('timestampValue' in value) return value['timestampValue'];
  throw new Error('Firestore devolvió un tipo de dato que no se esperaba.');
}

export function decodeFields(fields: RestFields | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key in fields) out[key] = decode(fields[key]!);
  return out;
}

/** Los campos de un mapa, sin convertirlos. */
export const mapFields = (value: RestValue | undefined): RestFields =>
  (value?.['mapValue'] as { fields?: RestFields } | undefined)?.fields ?? {};

/** `['transactions', 'txn-1']` → "transactions.`txn-1`". */
export const fieldPath = (segments: readonly string[]): string =>
  segments
    .map((s) => (/^[A-Za-z_][A-Za-z_0-9]*$/.test(s) ? s : `\`${s.replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``))
    .join('.');
