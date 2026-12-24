/* Leer los datos del usuario en Firestore: los documentos por mes si ya migró, o
   el blob de antes si no. Aparte de `index.mjs` para poder correrlo contra el
   emulador sin mandar correos. */

import { assembleDataset, decodeStateDocument } from './lib.mjs';

/** El estado vigente. En una sola transacción de lectura: todos los documentos
 *  son del mismo instante, aunque la app guarde algo mientras tanto. */
export function readState(db, uid) {
  const user = db.collection('users').doc(uid);
  return db.runTransaction(async (tx) => {
    const pointer = await tx.get(user.collection('meta').doc('current'));
    if (!pointer.exists) {
      const snap = await tx.get(user);
      return decodeStateDocument(snap.exists ? snap.data() : null);
    }
    const dataset = user.collection('datasets').doc(pointer.get('dataset'));
    const docs = [];
    for (const kind of ['months', 'catalog']) {
      const snap = await tx.get(dataset.collection(kind));
      for (const d of snap.docs) docs.push({ path: `${kind}/${d.id}`, data: d.data() });
    }
    return assembleDataset(docs);
  }, { readOnly: true });
}
