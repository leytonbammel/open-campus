import { afterEach, describe, expect, test, vi } from 'vitest';
import { withNamedLock, withStorageLock } from '../../../src/lib/storage/lock';

afterEach(() => {
  delete (navigator as { locks?: unknown }).locks;
});

describe('withStorageLock', () => {
  test('without navigator.locks, runs callers one at a time in call order', async () => {
    const events: string[] = [];
    const task = (name: string, ms: number) =>
      withStorageLock(async () => {
        events.push(`${name}:start`);
        await new Promise((r) => setTimeout(r, ms));
        events.push(`${name}:end`);
        return name;
      });
    expect(await Promise.all([task('a', 15), task('b', 0), task('c', 5)])).toEqual(['a', 'b', 'c']);
    expect(events).toEqual(['a:start', 'a:end', 'b:start', 'b:end', 'c:start', 'c:end']);
  });

  test('a rejected caller does not block later callers', async () => {
    const failed = withStorageLock(async () => {
      throw new Error('boom');
    });
    const next = withStorageLock(async () => 'ok');
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });

  test('uses navigator.locks with the oc-storage lock when available', async () => {
    const request = vi.fn((_name: string, fn: () => Promise<unknown>) => fn());
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
    await expect(withStorageLock(async () => 42)).resolves.toBe(42);
    expect(request).toHaveBeenCalledWith('oc-storage', expect.any(Function));
  });
});

describe('withNamedLock', () => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  test('withNamedLock serializes same-name callers without blocking distinct lock names', async () => {
    const events: string[] = [];
    const gate = deferred();
    const first = withNamedLock('oc-calendar-sync', async () => {
      events.push('sync-1:start');
      await gate.promise;
      events.push('sync-1:end');
    });
    const second = withNamedLock('oc-calendar-sync', async () => {
      events.push('sync-2:start');
    });
    // A distinct lock name completes while 'oc-calendar-sync' is still held.
    await expect(withNamedLock('other', async () => 'free')).resolves.toBe('free');
    // Holding 'oc-calendar-sync' allows inner withStorageLock('oc-storage') to complete without deadlocking.
    await expect(withStorageLock(async () => 'storage')).resolves.toBe('storage');
    expect(events).toEqual(['sync-1:start']);

    gate.resolve();
    await Promise.all([first, second]);
    expect(events).toEqual(['sync-1:start', 'sync-1:end', 'sync-2:start']);
  });

  test('withStorageLock nested inside withNamedLock completes (lock ordering: named lock outer, storage inner)', async () => {
    const result = await withNamedLock('oc-calendar-sync', () =>
      withStorageLock(async () => 'inner'),
    );
    expect(result).toBe('inner');
  });

  test('a rejected named-lock caller does not block later callers of the same name', async () => {
    const failed = withNamedLock('oc-calendar-sync', async () => {
      throw new Error('boom');
    });
    const next = withNamedLock('oc-calendar-sync', async () => 'ok');
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });

  test('uses navigator.locks with the given name when available', async () => {
    const request = vi.fn((_name: string, fn: () => Promise<unknown>) => fn());
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
    await expect(withNamedLock('oc-calendar-sync', async () => 7)).resolves.toBe(7);
    expect(request).toHaveBeenCalledWith('oc-calendar-sync', expect.any(Function));
  });
});
