/* Dispositivos de mentira contra el emulador de Firestore: cada uno con su propia
   app de Firebase, su sesión y su copia local, como el celular y la PC. */

import net from 'node:net';
import { deleteApp, initializeApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { Bytes, collection, connectFirestoreEmulator, doc, getDocFromServer, getDocsFromServer, getFirestore, setDoc } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import * as E from 'fp-ts/Either';
import type { CloudSnapshot, CloudSync, StateRepository } from '../../src/shared/domain/ports';
import type { DataState, Transaction } from '../../src/shared/domain/types';
import { gzipString } from '../../src/shared/infrastructure/compression';
import { createCloudStateRepository } from '../../src/shared/infrastructure/cloud/cloud-state-repository';
import { inMemoryLocalCopy } from '../../src/shared/infrastructure/cloud/local-copy';
import type { Effect } from '../../src/shared/domain/effect';

export const HOST = '127.0.0.1';
export const PORT = Number(process.env['FIRESTORE_EMULATOR_PORT'] ?? 8080);
const PROJECT = 'demo-hilo';

let n = 0;
const apps: FirebaseApp[] = [];

export const newUid = () => `user_${Date.now().toString(36)}_${(n += 1)}`;

export function firestoreFor(uid: string, port = PORT): Firestore {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'demo' }, `app_${(n += 1)}`);
  apps.push(app);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, HOST, port, { mockUserToken: { sub: uid } });
  return db;
}

export const closeAll = () => Promise.all(apps.splice(0).map((a) => deleteApp(a)));

/** Hoy fijo: los "recientes" son 2026-11 en adelante. */
export const NOW = new Date(2026, 11, 23, 12).getTime();

export type Device = {
  db: Firestore;
  repo: StateRepository;
  cloud: CloudSync;
  copy: ReturnType<typeof inMemoryLocalCopy>;
};

export function device(uid: string, options: { port?: number; copy?: Device['copy']; openTimeoutMs?: number; saveTimeoutMs?: number; writeTimeoutMs?: number } = {}): Device {
  const db = firestoreFor(uid, options.port);
  const copy = options.copy ?? inMemoryLocalCopy();
  const repo = createCloudStateRepository({
    db: () => db, uid: () => uid, copy, now: () => NOW,
    openTimeoutMs: options.openTimeoutMs ?? 8000,
    saveTimeoutMs: options.saveTimeoutMs ?? 20000,
    writeTimeoutMs: options.writeTimeoutMs ?? 5000,
  });
  return { db, repo, cloud: repo.cloud!, copy };
}

export async function ok<A>(task: () => Promise<E.Either<unknown, A>>): Promise<A> {
  const result = await task();
  if (E.isLeft(result)) throw (result.left as { cause?: unknown }).cause ?? result.left;
  return result.right;
}

export const open = async (d: Device): Promise<CloudSnapshot> => {
  const snapshot = await ok(d.cloud.loadRecent);
  if (!snapshot) throw new Error('perfil vacío');
  return snapshot;
};

export const pull = async (d: Device): Promise<DataState> => {
  const state = await ok(d.cloud.pull);
  if (!state) throw new Error('perfil vacío');
  return state;
};

export const writeBlob = async (db: Firestore, uid: string, state: DataState) =>
  setDoc(doc(db, 'users', uid), { blob: Bytes.fromUint8Array(await gzipString(JSON.stringify(state))) });

export const pointerOf = async (db: Firestore, uid: string): Promise<string | null> =>
  (await getDocFromServer(doc(db, `users/${uid}/meta/current`))).data()?.['dataset'] ?? null;

export async function balancesOf(db: Firestore, uid: string): Promise<Effect> {
  const dataset = await pointerOf(db, uid);
  const data = (await getDocFromServer(doc(db, `users/${uid}/datasets/${dataset}/readModels/balances`))).data();
  return { accounts: data?.['accounts'], plans: data?.['plans'] };
}

export async function monthsOf(db: Firestore, uid: string) {
  const dataset = await pointerOf(db, uid);
  const snap = await getDocsFromServer(collection(db, `users/${uid}/datasets/${dataset}/months`));
  return Object.fromEntries(snap.docs.map((d) => [d.id, d.data()['transactions'] as Record<string, Transaction>]));
}

/** Un cable de red entre el SDK y el emulador que se puede cortar. */
export async function cable() {
  let mode: 'on' | 'cut' | 'silent' | 'lose-replies' = 'on';
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    if (mode === 'cut') { client.destroy(); return; }
    sockets.add(client);
    client.on('error', () => {});
    if (mode === 'silent') return; // acepta y nunca contesta
    const upstream = net.connect(PORT, HOST);
    sockets.add(upstream);
    upstream.on('error', () => client.destroy());
    client.on('data', (chunk) => { if (mode !== 'silent') upstream.write(chunk); });
    upstream.on('data', (chunk) => { if (mode === 'on') client.write(chunk); });
    client.on('close', () => upstream.destroy());
    upstream.on('close', () => client.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    /** `lose-replies`: lo que se manda llega, pero la respuesta nunca vuelve. */
    set: (next: typeof mode) => {
      mode = next;
      if (next === 'cut') for (const s of sockets) s.destroy();
      if (next === 'on') for (const s of sockets) s.destroy();
    },
    close: () => { for (const s of sockets) s.destroy(); server.close(); },
  };
}
