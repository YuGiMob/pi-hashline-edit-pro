import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSnapshot,
  getUndoEntry,
  loadHashStore,
  shutdownHashStore,
  upsertSnapshot,
  upsertUndo,
  type HashStore,
} from "../../src/hash-store";
import { contentChecksum } from "../../src/hashline/hasher";
import { pruneHashStoreOnStartup, STARTUP_MAINTENANCE_INTERVAL_MS } from "../../src/startup-maintenance";

let dir: string;
let store: HashStore;

beforeEach(async () => {
  const root = join(process.cwd(), ".tmp");
  await mkdir(root, { recursive: true });
  dir = await mkdtemp(join(root, "startup-maintenance-"));
  vi.stubEnv("PI_HASHLINE_DIR", dir);
  store = await loadHashStore();
});

afterEach(async () => {
  shutdownHashStore();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

function snapshot(path: string, target = store): void {
  upsertSnapshot(target, path, contentChecksum("old"), 1, ["atimx"]);
}

function undo(path: string): void {
  upsertUndo(store, path, { content: "old", bom: "", ending: "\n", hashes: ["atimx"], resultContent: "new" });
}

describe("startup maintenance", () => {
  it("shares one snapshot scan and undo query and returns missing paths to every concurrent caller", async () => {
    const path = join(dir, "gone.ts");
    snapshot(path);
    undo(path);
    const scans = vi.spyOn(store.stmts, "snapshotPaths");
    const undoQueries = vi.spyOn(store.stmts, "undoExpired");
    const results = await Promise.all(Array.from({ length: 20 }, () => pruneHashStoreOnStartup(store)));
    expect(scans).toHaveBeenCalledTimes(1);
    expect(undoQueries).toHaveBeenCalledTimes(1);
    expect(results).toEqual(Array.from({ length: 20 }, () => [path]));
    expect(getSnapshot(store, path, "old")).toBeUndefined();
    expect(getUndoEntry(store, path)?.content).toBe("old");
  });

  it("skips recent successful maintenance without replaying paths of files recreated meanwhile", async () => {
    const path = join(dir, "recreated.ts");
    snapshot(path);
    const scans = vi.spyOn(store.stmts, "snapshotPaths");
    const undoQueries = vi.spyOn(store.stmts, "undoExpired");
    expect(await pruneHashStoreOnStartup(store)).toEqual([path]);
    await writeFile(path, "old");
    snapshot(path);
    expect(await pruneHashStoreOnStartup(store)).toEqual([]);
    expect(scans).toHaveBeenCalledTimes(1);
    expect(undoQueries).toHaveBeenCalledTimes(1);
    expect(getSnapshot(store, path, "old")).toEqual(["atimx"]);
  });

  it("runs again on the first startup after the completion interval", async () => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const scans = vi.spyOn(store.stmts, "snapshotPaths");
    await pruneHashStoreOnStartup(store);
    const path = join(dir, "deleted-later.ts");
    snapshot(path);
    now += STARTUP_MAINTENANCE_INTERVAL_MS - 1;
    expect(await pruneHashStoreOnStartup(store)).toEqual([]);
    now += 1;
    expect(await pruneHashStoreOnStartup(store)).toEqual([path]);
    expect(scans).toHaveBeenCalledTimes(2);
  });

  it("does not suppress maintenance after the wall clock moves backwards", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    await pruneHashStoreOnStartup(store);
    const path = join(dir, "gone.ts");
    snapshot(path);
    clock.mockReturnValue(now - 1);
    expect(await pruneHashStoreOnStartup(store)).toEqual([path]);
  });

  it("shares a failed scan with waiting callers and permits an immediate retry", async () => {
    const failure = new Error("synthetic snapshot scan failure");
    const scans = vi.spyOn(store.stmts, "snapshotPaths").mockImplementationOnce(() => { throw failure; });
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => pruneHashStoreOnStartup(store)));
    expect(scans).toHaveBeenCalledTimes(1);
    expect(results).toEqual(Array.from({ length: 10 }, () => ({ status: "rejected", reason: failure })));
    expect(await pruneHashStoreOnStartup(store)).toEqual([]);
    expect(scans).toHaveBeenCalledTimes(2);
  });

  it("returns pruned paths even if undo cleanup fails and retries on the next startup", async () => {
    const path = join(dir, "gone.ts");
    snapshot(path);
    const failure = new Error("synthetic undo query failure");
    const undoQueries = vi.spyOn(store.stmts, "undoExpired").mockImplementationOnce(() => { throw failure; });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await pruneHashStoreOnStartup(store)).toEqual([path]);
    expect(errors).toHaveBeenCalledWith("Failed to prune expired undo records:", failure);
    expect(await pruneHashStoreOnStartup(store)).toEqual([]);
    expect(undoQueries).toHaveBeenCalledTimes(2);
  });

  it("continues to remove expired undo while keeping recent undo", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now - 31 * 24 * 60 * 60 * 1000);
    const expired = join(dir, "expired.ts");
    const recent = join(dir, "recent.ts");
    undo(expired);
    clock.mockReturnValue(now);
    undo(recent);
    await pruneHashStoreOnStartup(store);
    expect(getUndoEntry(store, expired)).toBeUndefined();
    expect(getUndoEntry(store, recent)?.content).toBe("old");
  });

  it("keeps maintenance independent for different database paths", async () => {
    await pruneHashStoreOnStartup(store);
    vi.stubEnv("PI_HASHLINE_DIR", join(dir, "other-store"));
    const other = await loadHashStore();
    const path = join(dir, "other-gone.ts");
    snapshot(path, other);
    expect(await pruneHashStoreOnStartup(other)).toEqual([path]);
  });

  it("shares successful maintenance across separately evaluated module instances", async () => {
    const scans = vi.spyOn(store.stmts, "snapshotPaths");
    await pruneHashStoreOnStartup(store);
    vi.resetModules();
    const reloaded = await import("../../src/startup-maintenance");
    expect(await reloaded.pruneHashStoreOnStartup(store)).toEqual([]);
    expect(scans).toHaveBeenCalledTimes(1);
  });
});
