import { resolve } from "node:path";
import { getUndoRetentionDays } from "./config.ts";
import { pruneExpiredUndo, pruneMissing, type HashStore } from "./hash-store.ts";
import { hashStorePath } from "./paths.ts";

export const STARTUP_MAINTENANCE_INTERVAL_MS = 60_000;

interface MaintenanceState {
  pending?: Promise<string[]>;
  completedAt?: number;
}

const stateKey = Symbol.for("pi-hashline-edit-pro/startup-maintenance/v1");
const shared = globalThis as typeof globalThis & {
  [stateKey]?: Map<string, MaintenanceState>;
};
const states = shared[stateKey] ??= new Map<string, MaintenanceState>();

export function pruneHashStoreOnStartup(store: HashStore): Promise<string[]> {
  const path = resolve(hashStorePath());
  let state = states.get(path);
  if (!state) {
    state = {};
    states.set(path, state);
  }
  if (state.pending) return state.pending;
  const elapsed = state.completedAt === undefined ? undefined : Date.now() - state.completedAt;
  if (elapsed !== undefined && elapsed >= 0 && elapsed < STARTUP_MAINTENANCE_INTERVAL_MS) {
    return Promise.resolve([]);
  }
  const current = state;
  const pending = Promise.resolve().then(async () => {
    const missing = await pruneMissing(store);
    try {
      pruneExpiredUndo(store, await getUndoRetentionDays());
    } catch (error) {
      console.error("Failed to prune expired undo records:", error);
      return missing;
    }
    current.completedAt = Date.now();
    return missing;
  }).finally(() => {
    if (current.pending === pending) current.pending = undefined;
  });
  current.pending = pending;
  return pending;
}
