import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  clearMcpCredentials,
  DEFAULT_MCP_SETTINGS,
  DEFAULT_MCP_STATE,
  getMcpCredentials,
  getMcpSettings,
  getMcpState,
  mcpCourseKey,
  recordKnownOrigin,
  setMcpCredentials,
  updateMcpSettings,
  updateMcpState,
  watchMcp,
} from '../../../src/lib/storage/mcp-store';

beforeEach(() => {
  fakeBrowser.reset();
});

describe('mcp-store', () => {
  test('returns safe defaults when storage is empty', async () => {
    expect(await getMcpCredentials()).toBeNull();
    expect(await getMcpSettings()).toEqual(DEFAULT_MCP_SETTINGS);
    expect(await getMcpState()).toEqual(DEFAULT_MCP_STATE);
  });

  test('stores credentials strictly in storage.local (never sync)', async () => {
    await setMcpCredentials({
      userId: 'user-abc',
      secret: 'super-secret-value',
      relayUrl: 'https://relay.opencampus.dev',
    });

    expect(await getMcpCredentials()).toEqual({
      userId: 'user-abc',
      secret: 'super-secret-value',
      relayUrl: 'https://relay.opencampus.dev',
    });
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({});

    await clearMcpCredentials();
    expect(await getMcpCredentials()).toBeNull();
  });

  test('sanitizes allowedCourses keys and knownOrigins order', async () => {
    await updateMcpSettings({
      enabled: true,
      allowlistInitialized: true,
      allowedCourses: {
        [mcpCourseKey('https://school.instructure.com', '101')]: true,
        'http://insecure.example|102': true,
        'https://school.instructure.com|../evil': true,
        'bad-key': true,
      },
    });

    await recordKnownOrigin('https://first.instructure.com', 100);
    await recordKnownOrigin('https://second.instructure.com', 200);
    await recordKnownOrigin('http://not-https.example', 300);

    const settings = await getMcpSettings();
    expect(settings.enabled).toBe(true);
    expect(settings.allowedCourses).toEqual({
      'https://school.instructure.com|101': true,
    });
    expect(settings.knownOrigins).toEqual([
      { origin: 'https://second.instructure.com', lastSeenAt: 200 },
      { origin: 'https://first.instructure.com', lastSeenAt: 100 },
    ]);
  });

  test('watchMcp fires on settings and state changes in local storage', async () => {
    const spy = vi.fn();
    const unsub = watchMcp(spy);
    await updateMcpState({ status: 'connected', hasActiveSessions: true, activeSessionCount: 2 });
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]![1]).toMatchObject({
      status: 'connected',
      hasActiveSessions: true,
      activeSessionCount: 2,
    });
    unsub();
  });
});
