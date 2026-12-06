/**
 * The garage as last read from the server, on disk: what the app shows with no signal.
 *
 * One file per answer, in the app's documents folder (not AsyncStorage, which caps out around
 * 6 MB on Android and holds the offline queue; not the cache folder, which the system empties when
 * space runs low). An answer that lands writes its own few kilobytes — not the whole garage again,
 * as one file for everything did on every read.
 *
 * Kept by listening to the query cache: whatever succeeds (a fetch, or a figure set by hand) is
 * written, whatever is removed (signing out, another account) is deleted. Writes are gathered for
 * half a second, so the screens read ahead in a burst become one pass, and flushed at once when
 * the app goes to the background, where it may be killed. Each is written beside its file and then
 * moved into place: one cut short leaves the last good copy.
 *
 * Nothing expires with time — a phone a month in a valley still opens on its garage. What goes is
 * what no screen asks for any more: an answer the phone has not refreshed in the 30 days before
 * its newest one (an old Stats window, an entry since deleted), and anything another version of
 * the app wrote.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';
// The path-and-string API; SDK 54 moved it under `legacy` when it made the File/Directory one default.
import * as FileSystem from 'expo-file-system/legacy';

const DIRECTORY = `${FileSystem.documentDirectory}answers/`;
/** Where versions before this one kept the whole cache, as one AsyncStorage value. */
const LEGACY_KEY = 'vehicleos.query-cache';
/** Older than the newest answer by this much: a key no screen asks for any more. */
const ORPHAN_MS = 30 * 24 * 60 * 60 * 1000;
const GATHER_MS = 500;

interface Kept {
  readonly buster: string;
  readonly queryHash: string;
  readonly queryKey: QueryKey;
  readonly data: unknown;
  readonly dataUpdatedAt: number;
}

/**
 * A short, file-safe name for a query: cyrb53, a 53-bit hash. Keys hold uuids, ISO dates and
 * filters, which would make names past a file system's 255 bytes; the query's own hash is kept
 * inside the file, so a collision is read as a miss, never as another answer.
 */
function fileOf(queryHash: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < queryHash.length; i += 1) {
    const code = queryHash.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}.json`;
}

async function ensureDirectory(): Promise<void> {
  if (!(await FileSystem.getInfoAsync(DIRECTORY)).exists) {
    await FileSystem.makeDirectoryAsync(DIRECTORY, { intermediates: true });
  }
}

/* ——— Writing ——— */

/** File → what to write there, or null to delete it. The latest change to a file wins. */
const dirty = new Map<string, Kept | null>();
let timer: ReturnType<typeof setTimeout> | null = null;
let writing: Promise<void> = Promise.resolve();

async function writeDirty(): Promise<void> {
  const batch = [...dirty];
  dirty.clear();
  if (batch.length === 0) return;
  await ensureDirectory();
  for (const [file, kept] of batch) {
    const path = DIRECTORY + file;
    try {
      if (kept === null) {
        await FileSystem.deleteAsync(path, { idempotent: true });
        continue;
      }
      await FileSystem.writeAsStringAsync(`${path}.tmp`, JSON.stringify(kept));
      // iOS will not move onto an existing file, so the old copy goes first.
      await FileSystem.deleteAsync(path, { idempotent: true });
      await FileSystem.moveAsync({ from: `${path}.tmp`, to: path });
    } catch {
      // One answer not kept is one answer read again; the others still go.
    }
  }
}

/** Writes everything waiting, now: the app is going to the background, where it may be killed. */
export function saveNow(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  writing = writing.then(writeDirty).catch(() => undefined);
  return writing;
}

function later(): void {
  timer ??= setTimeout(() => void saveNow(), GATHER_MS);
}

function keep(query: Query, buster: string): void {
  dirty.set(fileOf(query.queryHash), {
    buster,
    queryHash: query.queryHash,
    queryKey: query.queryKey,
    data: query.state.data,
    dataUpdatedAt: query.state.dataUpdatedAt,
  });
}

/**
 * Keeps every answer `keeps` accepts on disk from now on. Call after `restore`, so the answers it
 * puts back are not written straight out again. Returns the way to stop.
 */
export function keepOnDisk(
  queryClient: QueryClient,
  keeps: (query: Query) => boolean,
  buster: string,
): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'removed') {
      dirty.set(fileOf(event.query.queryHash), null);
      later();
      return;
    }
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (event.query.state.data === undefined || !keeps(event.query)) return;
    keep(event.query, buster);
    later();
  });
}

/* ——— Reading ——— */

async function readKept(): Promise<{ file: string; kept: Kept | null }[]> {
  if (!(await FileSystem.getInfoAsync(DIRECTORY)).exists) return [];
  const names = await FileSystem.readDirectoryAsync(DIRECTORY);
  const present = new Set(names);
  // A move cut short leaves the new copy under its temporary name, and no file of its own.
  const chosen = names.filter(
    (name) =>
      name.endsWith('.json') || (name.endsWith('.json.tmp') && !present.has(name.slice(0, -4))),
  );
  return Promise.all(
    chosen.map(async (name) => {
      const file = name.replace(/\.tmp$/, '');
      try {
        return {
          file,
          kept: JSON.parse(await FileSystem.readAsStringAsync(DIRECTORY + name)) as Kept,
        };
      } catch {
        return { file, kept: null };
      }
    }),
  );
}

/**
 * The cache an earlier version kept whole in AsyncStorage (TanStack's persisted client), as
 * answers — so an update that applies on a launch with no signal still opens on the garage.
 */
async function readLegacy(buster: string): Promise<Kept[]> {
  const raw = await AsyncStorage.getItem(LEGACY_KEY).catch(() => null);
  if (!raw) return [];
  try {
    const client = JSON.parse(raw) as {
      buster?: string;
      clientState?: {
        queries?: {
          queryKey: QueryKey;
          queryHash: string;
          state: { data?: unknown; dataUpdatedAt: number; status: string };
        }[];
      };
    };
    if (client.buster !== buster) return [];
    return (client.clientState?.queries ?? []).flatMap((query) =>
      query.state.status === 'success' && query.state.data !== undefined
        ? [
            {
              buster,
              queryHash: query.queryHash,
              queryKey: query.queryKey,
              data: query.state.data,
              dataUpdatedAt: query.state.dataUpdatedAt,
            },
          ]
        : [],
    );
  } catch {
    return [];
  }
}

/**
 * Puts the kept answers back into the cache, as read when they were read — stale, so every screen
 * still asks the server again when it can. Drops what another version wrote and what no screen
 * asks for any more, and brings an earlier version's single cache over once.
 */
export async function restore(queryClient: QueryClient, buster: string): Promise<void> {
  const [files, legacy] = await Promise.all([readKept(), readLegacy(buster)]);
  const usable = files.flatMap(({ file, kept }) => {
    if (kept && kept.buster === buster && Array.isArray(kept.queryKey)) return [{ file, kept }];
    dirty.set(file, null);
    return [];
  });
  const newest = Math.max(
    0,
    ...usable.map(({ kept }) => kept.dataUpdatedAt),
    ...legacy.map((kept) => kept.dataUpdatedAt),
  );
  const fresh = (kept: Kept) => newest - kept.dataUpdatedAt <= ORPHAN_MS;

  // The earlier version's first, so this version's own copy of the same answer wins.
  for (const kept of legacy) {
    if (!fresh(kept)) continue;
    queryClient.setQueryData(kept.queryKey, kept.data, { updatedAt: kept.dataUpdatedAt });
    dirty.set(fileOf(kept.queryHash), kept);
  }
  for (const { file, kept } of usable) {
    if (!fresh(kept)) {
      dirty.set(file, null);
      continue;
    }
    queryClient.setQueryData(kept.queryKey, kept.data, { updatedAt: kept.dataUpdatedAt });
    dirty.delete(file);
  }
  if (legacy.length > 0) await AsyncStorage.removeItem(LEGACY_KEY).catch(() => undefined);
  if (dirty.size > 0) later();
}

/** Every kept answer, gone: the account they belong to has left this phone. */
export async function forgetAnswers(): Promise<void> {
  dirty.clear();
  if (timer) clearTimeout(timer);
  timer = null;
  writing = writing
    .then(() => FileSystem.deleteAsync(DIRECTORY, { idempotent: true }))
    .catch(() => undefined);
  await writing;
}
