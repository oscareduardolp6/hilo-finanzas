/* Una nube de mentira para probar el store sin Firestore: guarda los mismos
   documentos y usa la misma lógica pura (`planCommit`), así que lo único fingido
   es la red. El SDK de verdad y las reglas se prueban en `test/emulator/`. */

import * as TE from 'fp-ts/TaskEither';
import { addEffects, subtractEffects, sumEffects } from '../shared/domain/effect';
import { offlineError } from '../shared/domain/errors';
import type { CloudSync, StateRepository } from '../shared/domain/ports';
import type { RecordChange } from '../shared/domain/state-diff';
import type { DataState } from '../shared/domain/types';
import { assembleState, buildDocs, normalizeForCloud, planCommit } from '../shared/infrastructure/cloud/layout';
import type { CloudDoc } from '../shared/infrastructure/cloud/layout';

export type FakeServer = {
  docs: Map<string, CloudDoc> | null;
  balances: ReturnType<typeof sumEffects>;
  /** Cuántos guardados por registro han entrado. */
  commits: RecordChange[][];
  state: () => DataState;
};

export function fakeServer(initial: DataState | null): FakeServer {
  const server: FakeServer = {
    docs: initial && buildDocs(normalizeForCloud(initial)),
    balances: sumEffects(initial?.transactions ?? []),
    commits: [],
    state: () => assembleState(server.docs ?? new Map()),
  };
  return server;
}

export type FakeCloud = StateRepository & {
  cloud: CloudSync;
  online: boolean;
  /** Mientras sea una promesa, `pull` la espera: simula un historial lento. */
  gate: Promise<void> | null;
  pending: readonly RecordChange[];
};

export function fakeCloud(server: FakeServer, options: { recentFrom?: string; pending?: readonly RecordChange[] } = {}): FakeCloud {
  const from = options.recentFrom ?? '2026-11';
  const online = <A>(run: () => A | Promise<A>) =>
    TE.tryCatch(async () => {
      if (!repo.online) throw new Error('sin red');
      return run();
    }, offlineError);

  const repo: FakeCloud = {
    online: true,
    gate: null,
    pending: options.pending ?? [],
    load: online(() => (server.docs ? server.state() : null)),
    save: (state) => online(() => {
      server.docs = buildDocs(normalizeForCloud(state));
      server.balances = sumEffects(state.transactions);
    }),
    cloud: {
      loadRecent: online(() => {
        if (!server.docs) return null;
        const recent = new Map([...server.docs].filter(([path]) => !path.startsWith('months/') || path >= `months/${from}`));
        const data = assembleState(recent);
        const complete = recent.size === server.docs.size;
        return {
          data,
          missing: complete ? null : subtractEffects(server.balances, sumEffects(data.transactions)),
          loadedFrom: complete ? null : from,
          pending: repo.pending,
          source: 'server' as const,
        };
      }),
      pull: online(async () => {
        if (repo.gate) await repo.gate;
        return server.docs && server.state();
      }),
      saveChanges: (changes) => online(() => {
        const commit = planCommit(server.docs!, changes);
        for (const doc of commit.docs) server.docs!.set(doc.path, doc);
        server.balances = addEffects(server.balances, commit.effect);
        server.commits.push([...changes]);
        return commit.conflicts.length > 0 ? ('stale' as const) : ('saved' as const);
      }),
      stash: (changes) => async () => { repo.pending = [...changes]; return true; },
    },
  };
  return repo;
}
