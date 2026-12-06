import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the app shows with no signal is whatever this put on disk, so its rules are pinned here:
 * answers survive a restart, a removed one goes, an orphaned or other-version one is dropped, and
 * the cache an earlier version kept whole comes across. The file system is a map — expo's module
 * is native, and its source is Flow.
 */
const files = new Map<string, string>();
const store = new Map<string, string>();

/** A path, or everything under it when it names a folder. */
const under = (key: string, path: string) =>
  key === path || (path.endsWith('/') && key.startsWith(path));

vi.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  getInfoAsync: (path: string) =>
    Promise.resolve({ exists: [...files.keys()].some((key) => under(key, path)) }),
  makeDirectoryAsync: () => Promise.resolve(),
  readDirectoryAsync: (path: string) =>
    Promise.resolve(
      [...files.keys()].filter((key) => under(key, path)).map((key) => key.slice(path.length)),
    ),
  readAsStringAsync: (path: string) => Promise.resolve(files.get(path) ?? ''),
  writeAsStringAsync: (path: string, value: string) => {
    files.set(path, value);
    return Promise.resolve();
  },
  deleteAsync: (path: string) => {
    for (const key of [...files.keys()]) if (under(key, path)) files.delete(key);
    return Promise.resolve();
  },
  moveAsync: ({ from, to }: { from: string; to: string }) => {
    if (!files.has(from)) return Promise.reject(new Error(`No file at ${from}`));
    files.set(to, files.get(from)!);
    files.delete(from);
    return Promise.resolve();
  },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(store.get(key) ?? null),
    removeItem: (key: string) => {
      store.delete(key);
      return Promise.resolve();
    },
  },
}));

const { forgetAnswers, keepOnDisk, restore, saveNow } = await import('./query-store');

const BUSTER = '1.0.0+1';
const DAY = 24 * 60 * 60 * 1000;
const everything = () => true;

/** A client that keeps its answers, as the app's does once restored. */
async function launch() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  await restore(client, BUSTER);
  const stop = keepOnDisk(client, everything, BUSTER);
  return { client, stop };
}

beforeEach(async () => {
  files.clear();
  store.clear();
  await forgetAnswers();
});

describe('query store', () => {
  it('keeps an answer across a restart, as read when it was read', async () => {
    const first = await launch();
    first.client.setQueryData(['vehicles', 'v1'], { id: 'v1' }, { updatedAt: 1_000 });
    await saveNow();
    first.stop();

    const second = await launch();
    expect(second.client.getQueryData(['vehicles', 'v1'])).toEqual({ id: 'v1' });
    expect(second.client.getQueryState(['vehicles', 'v1'])?.dataUpdatedAt).toBe(1_000);
  });

  it('writes one file an answer, the last change to it winning', async () => {
    const { client, stop } = await launch();
    client.setQueryData(['a'], 1);
    client.setQueryData(['a'], 2);
    client.setQueryData(['b'], 3);
    await saveNow();
    stop();

    expect(files.size).toBe(2);
    expect(
      [...files.values()].map((value) => (JSON.parse(value) as { data: number }).data).sort(),
    ).toEqual([2, 3]);
  });

  it('deletes what leaves the cache, so signing out leaves nothing behind', async () => {
    const { client, stop } = await launch();
    client.setQueryData(['me'], { id: 'u1' });
    await saveNow();
    client.clear();
    await saveNow();
    stop();

    expect(files.size).toBe(0);
  });

  it('drops an answer a month older than the newest, and one another version wrote', async () => {
    const first = await launch();
    const now = 100 * DAY;
    first.client.setQueryData(['fresh'], 'fresh', { updatedAt: now });
    first.client.setQueryData(['orphan'], 'orphan', { updatedAt: now - 31 * DAY });
    await saveNow();
    first.stop();

    const other = new QueryClient();
    const stopOther = keepOnDisk(other, everything, 'another version');
    other.setQueryData(['old shape'], 'old');
    await saveNow();
    stopOther();

    const second = await launch();
    expect(second.client.getQueryData(['fresh'])).toBe('fresh');
    expect(second.client.getQueryData(['orphan'])).toBeUndefined();
    expect(second.client.getQueryData(['old shape'])).toBeUndefined();
    await saveNow();
    expect(files.size).toBe(1);
  });

  it('keeps everything, however old, when the phone has had no signal since', async () => {
    const first = await launch();
    first.client.setQueryData(['a'], 'a', { updatedAt: 1_000 });
    first.client.setQueryData(['b'], 'b', { updatedAt: 1_000 + 20 * DAY });
    await saveNow();
    first.stop();

    const second = await launch();
    expect(second.client.getQueryData(['a'])).toBe('a');
    expect(second.client.getQueryData(['b'])).toBe('b');
  });

  it('brings over the cache an earlier version kept whole, once', async () => {
    store.set(
      'vehicleos.query-cache',
      JSON.stringify({
        buster: BUSTER,
        timestamp: 5_000,
        clientState: {
          queries: [
            {
              queryKey: ['dashboard'],
              queryHash: '["dashboard"]',
              state: { data: { spent: 9 }, dataUpdatedAt: 5_000, status: 'success' },
            },
            {
              queryKey: ['broken'],
              queryHash: '["broken"]',
              state: { dataUpdatedAt: 0, status: 'error' },
            },
          ],
        },
      }),
    );

    const first = await launch();
    expect(first.client.getQueryData(['dashboard'])).toEqual({ spent: 9 });
    expect(first.client.getQueryData(['broken'])).toBeUndefined();
    expect(store.has('vehicleos.query-cache')).toBe(false);
    await saveNow();
    first.stop();

    // Now on disk in its own file: the next launch finds it there.
    const second = await launch();
    expect(second.client.getQueryData(['dashboard'])).toEqual({ spent: 9 });
  });

  it('reads a copy whose move into place was cut short', async () => {
    const first = await launch();
    first.client.setQueryData(['a'], 'a');
    await saveNow();
    first.stop();
    const [path] = [...files.keys()];
    files.set(`${path!}.tmp`, files.get(path!)!);
    files.delete(path!);

    const second = await launch();
    expect(second.client.getQueryData(['a'])).toBe('a');
  });
});
