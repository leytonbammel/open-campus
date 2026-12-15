import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import AiAccessSection from '../../../src/entrypoints/sidepanel/sections/AiAccess';
import type { McpStatusReply, OcMessage } from '../../../src/lib/messages';
import {
  DEFAULT_MCP_SETTINGS,
  DEFAULT_MCP_STATE,
  mcpCourseKey,
} from '../../../src/lib/storage/mcp-store';
import { t } from '../../../src/lib/strings';

const CANVAS = 'https://school.instructure.com';

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AiAccessSection', () => {
  test('renders disabled state, toggles enabled, shows connector URL, handles pending approval, allowlist, and revoke all', async () => {
    let statusReply: McpStatusReply = {
      settings: {
        ...DEFAULT_MCP_SETTINGS,
        enabled: false,
        knownOrigins: [{ origin: CANVAS, lastSeenAt: 1000 }],
      },
      state: {
        ...DEFAULT_MCP_STATE,
        coursesByOrigin: {
          [CANVAS]: [
            { courseId: '101', name: 'Algorithms', courseCode: 'CS 301' },
            { courseId: '102', name: 'Operating Systems', courseCode: 'CS 401' },
          ],
        },
      },
      connectorUrl: null,
      configured: true,
    };

    const sendMessage = vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(async (raw: unknown) => {
      const msg = raw as OcMessage;
      if (msg.type === 'oc/mcp-status') return statusReply;
      if (msg.type === 'oc/mcp-set-enabled') {
        statusReply = {
          ...statusReply,
          settings: {
            ...statusReply.settings,
            enabled: msg.enabled,
            allowlistInitialized: true,
            allowedCourses: { [mcpCourseKey(CANVAS, '101')]: true },
          },
          state: {
            ...statusReply.state,
            status: msg.enabled ? 'connected' : 'disabled',
            activeSessionCount: msg.enabled ? 1 : 0,
            hasActiveSessions: msg.enabled,
            pendingApproval: msg.enabled
              ? {
                  requestId: 'req-1',
                  code: 'K7M-4NP',
                  clientName: 'Claude',
                  requestedAt: Date.now(),
                  expiresAt: Date.now() + 300_000,
                }
              : null,
          },
          connectorUrl: msg.enabled ? 'https://relay.opencampus.dev/u/usr_1/mcp' : null,
        };
        return { ok: true };
      }
      if (msg.type === 'oc/mcp-approve') {
        statusReply = {
          ...statusReply,
          state: { ...statusReply.state, pendingApproval: null },
        };
        return { ok: true };
      }
      if (msg.type === 'oc/mcp-set-allowlist') {
        statusReply = {
          ...statusReply,
          settings: { ...statusReply.settings, allowedCourses: msg.allowedCourses },
        };
        return { ok: true };
      }
      if (msg.type === 'oc/mcp-revoke-all') {
        statusReply = {
          ...statusReply,
          state: { ...statusReply.state, activeSessionCount: 0, hasActiveSessions: false },
        };
        return { ok: true };
      }
      return { ok: true };
    });

    render(<AiAccessSection />);

    const toggle = await screen.findByRole('switch', { name: t.aiAccess.enableLabel });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('school.instructure.com')).toBeTruthy();

    // Enable AI access
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));

    // Connector URL & pending pairing code appear
    expect(screen.getByDisplayValue('https://relay.opencampus.dev/u/usr_1/mcp')).toBeTruthy();
    expect(screen.getByText('K7M-4NP')).toBeTruthy();

    // Approve pending pairing code
    fireEvent.click(screen.getByRole('button', { name: t.aiAccess.approveButton }));
    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith({
        type: 'oc/mcp-approve',
        requestId: 'req-1',
        approve: true,
      }),
    );
    await waitFor(() => expect(screen.queryByText('K7M-4NP')).toBeNull());

    // Toggle course allowlist checkbox
    const osCheckbox = screen.getByLabelText('CS 401 — Operating Systems') as HTMLInputElement;
    expect(osCheckbox.checked).toBe(false);
    fireEvent.click(osCheckbox);
    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith({
        type: 'oc/mcp-set-allowlist',
        allowedCourses: {
          [mcpCourseKey(CANVAS, '101')]: true,
          [mcpCourseKey(CANVAS, '102')]: true,
        },
      }),
    );

    // Disconnect all sessions
    fireEvent.click(screen.getByRole('button', { name: t.aiAccess.disconnectAll }));
    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/mcp-revoke-all' }),
    );
    expect(await screen.findByText(t.aiAccess.disconnectedAllNotice)).toBeTruthy();
  });
});
