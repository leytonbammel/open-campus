import { afterEach, describe, expect, test, vi } from 'vitest';
import { withStorageLock } from '../../../src/lib/storage/lock';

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
