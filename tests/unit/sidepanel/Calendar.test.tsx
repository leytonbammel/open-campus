import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import CalendarSection from '../../../src/entrypoints/sidepanel/sections/Calendar';
import type { OcMessage } from '../../../src/lib/messages';
import {
  courseKey,
  getCalendarSettings,
  updateCalendarSettings,
  updateCalendarState,
} from '../../../src/lib/storage/calendar-store';
import { t } from '../../../src/lib/strings';

function mockSendMessage(
  handler: (msg: OcMessage) => unknown | Promise<unknown> = (msg) => {
    if (msg.type === 'oc/calendar-has-canvas-tab') return { hasCanvasTab: true };
    return { ok: true };
  },
) {
  return vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(async (msg: unknown) => {
    return handler(msg as OcMessage);
  });
}

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Side panel Calendar section', () => {
  test('renders disconnected explanation (mentions Canvas calendar only) and "Connect Google Calendar" button sending oc/calendar-connect', async () => {
    const sendMessage = mockSendMessage();

    render(<CalendarSection />);

    expect(await screen.findByRole('heading', { name: 'Google Calendar' })).toBeTruthy();
    const explanation = screen.getByText(/Canvas/i, { selector: 'p' });
    expect(explanation.textContent).toMatch(/Canvas/i);
    expect(explanation.textContent).toMatch(/only/i);

    // Must never start interactive sign-in on mount.
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'oc/calendar-connect' });

    const connectBtn = screen.getByRole('button', { name: 'Connect Google Calendar' });
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-connect' });
    });
  });

  test('renders connected email, last synced time + event count, default reminder chips (1 week, 24 hours, 6 hours, 1 hour), 4 weeks window, and active course checkboxes from state.coursesByOrigin (showing courseCode falling back to name)', async () => {
    const syncTime = new Date(2026, 11, 5, 10, 42, 0).getTime();
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'idle',
      lastSyncAt: syncTime,
      lastEventCount: 23,
      coursesByOrigin: {
        'https://canvas.school.edu': [
          { courseId: '101', name: 'Introduction to Biology', courseCode: 'BIO 101' },
          { courseId: '202', name: 'Academic Advising', courseCode: '' },
        ],
      },
    });
    mockSendMessage();

    render(<CalendarSection />);

    expect(await screen.findByText(/Connected as/)).toBeTruthy();
    expect(screen.getByText('student@gmail.com')).toBeTruthy();
    expect(screen.getByText('Last synced 10:42 · 23 events')).toBeTruthy();

    expect(screen.getByText('1 week', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('24 hours', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('6 hours', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('1 hour', { selector: 'span' })).toBeTruthy();

    const windowSelect = screen.getByLabelText('Sync ahead') as HTMLSelectElement;
    expect(windowSelect.value).toBe('4');

    const bioCheckbox = screen.getByRole('checkbox', { name: 'BIO 101' }) as HTMLInputElement;
    const advisingCheckbox = screen.getByRole('checkbox', { name: 'Academic Advising' }) as HTMLInputElement;
    expect(bioCheckbox.checked).toBe(true);
    expect(advisingCheckbox.checked).toBe(true);
  });

  test('Disconnect opens inline keep-vs-delete choice and sends deleteCalendar: false or true only on explicit choice', async () => {
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'idle',
    });
    const sendMessage = mockSendMessage();

    render(<CalendarSection />);

    const disconnectBtn = await screen.findByRole('button', { name: 'Disconnect' });
    fireEvent.click(disconnectBtn);

    // No disconnect message sent until the user explicitly confirms.
    expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'oc/calendar-disconnect' }));

    const keepRadio = screen.getByRole('radio', { name: /keep/i }) as HTMLInputElement;
    const deleteRadio = screen.getByRole('radio', { name: /delete/i }) as HTMLInputElement;
    expect(keepRadio.checked).toBe(true);
    expect(deleteRadio.checked).toBe(false);

    // Cancel closes without sending.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('radio', { name: /keep/i })).toBeNull();
    expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'oc/calendar-disconnect' }));

    // Re-open and confirm default (keep -> deleteCalendar: false).
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(screen.getByRole('button', { name: /confirm disconnect/i }));
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-disconnect', deleteCalendar: false });
    });

    // Re-open, explicitly pick delete, and confirm (deleteCalendar: true).
    sendMessage.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    fireEvent.click(screen.getByRole('radio', { name: /delete/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm disconnect/i }));
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-disconnect', deleteCalendar: true });
    });
  });

  test('enforces Google reminder limits (max 5, max 4 weeks / 40320 min, no duplicates) and triggers oc/calendar-settings-changed', async () => {
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'idle',
    });
    const sendMessage = mockSendMessage();

    render(<CalendarSection />);
    await screen.findByText('student@gmail.com');

    // Open add reminder form
    fireEvent.click(screen.getByRole('button', { name: /\+ add/i }));
    const amountInput = screen.getByLabelText(/amount/i) as HTMLInputElement;
    const unitSelect = screen.getByLabelText(/unit/i) as HTMLSelectElement;

    // Duplicate: 60 minutes (already have 1 hour)
    fireEvent.change(amountInput, { target: { value: '60' } });
    fireEvent.change(unitSelect, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'oc/calendar-settings-changed' });
    expect((await getCalendarSettings()).remindersMinutes).toEqual([10080, 1440, 360, 60]);

    // Over 4 weeks (40320 min): 5 weeks
    fireEvent.change(amountInput, { target: { value: '5' } });
    fireEvent.change(unitSelect, { target: { value: '10080' } });
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(sendMessage).not.toHaveBeenCalledWith({ type: 'oc/calendar-settings-changed' });
    expect((await getCalendarSettings()).remindersMinutes).toEqual([10080, 1440, 360, 60]);

    // Valid 5th reminder: 30 minutes
    fireEvent.change(amountInput, { target: { value: '30' } });
    fireEvent.change(unitSelect, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));

    await waitFor(async () => {
      expect((await getCalendarSettings()).remindersMinutes).toEqual([10080, 1440, 360, 60, 30]);
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-settings-changed' });
    });
    expect(screen.getByText('30 minutes')).toBeTruthy();

    // At max 5 reminders, "+ add" is disabled.
    const addBtn = screen.getByRole('button', { name: /\+ add/i }) as HTMLButtonElement;
    expect(addBtn.disabled).toBe(true);

    // Removing a reminder saves and triggers oc/calendar-settings-changed.
    sendMessage.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /remove 30 minutes/i }));
    await waitFor(async () => {
      expect((await getCalendarSettings()).remindersMinutes).toEqual([10080, 1440, 360, 60]);
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-settings-changed' });
    });
    expect((screen.getByRole('button', { name: /\+ add/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('changing Sync ahead (1–8 weeks) or toggling a course saves origin|courseId in disabledCourses and triggers oc/calendar-settings-changed', async () => {
    const origin = 'https://canvas.school.edu';
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'idle',
      coursesByOrigin: {
        [origin]: [
          { courseId: '101', name: 'Biology', courseCode: 'BIO 101' },
          { courseId: '210', name: 'Chemistry', courseCode: 'CHEM 210' },
        ],
      },
    });
    const sendMessage = mockSendMessage();

    render(<CalendarSection />);
    const windowSelect = (await screen.findByLabelText('Sync ahead')) as HTMLSelectElement;
    expect(Array.from(windowSelect.options).map((o) => o.value)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);

    fireEvent.change(windowSelect, { target: { value: '6' } });
    await waitFor(async () => {
      expect((await getCalendarSettings()).windowWeeks).toBe(6);
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-settings-changed' });
    });

    sendMessage.mockClear();
    const bioCheckbox = screen.getByRole('checkbox', { name: 'BIO 101' }) as HTMLInputElement;
    fireEvent.click(bioCheckbox);

    await waitFor(async () => {
      expect((await getCalendarSettings()).disabledCourses).toEqual({
        [courseKey(origin, '101')]: true,
      });
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-settings-changed' });
    });

    // Re-enabling removes the key from disabledCourses
    sendMessage.mockClear();
    fireEvent.click(bioCheckbox);
    await waitFor(async () => {
      expect((await getCalendarSettings()).disabledCourses).toEqual({});
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-settings-changed' });
    });
  });

  test('shows "Open Canvas to sync" when oc/calendar-has-canvas-tab returns false, "Reconnect Google" on status=reconnect, Workspace error copy on status=workspace-blocked, school-account hint on connect cancel/error, "Your Canvas calendar was removed; recreated it" on notice=calendar-recreated, and "Couldn\'t delete the Canvas calendar; you can remove it in Google Calendar." on notice=calendar-delete-failed', async () => {
    // 1. Open Canvas to sync when no Canvas tab is open + notice=calendar-recreated
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'idle',
      notice: 'calendar-recreated',
    });
    mockSendMessage((msg) => {
      if (msg.type === 'oc/calendar-has-canvas-tab') return { hasCanvasTab: false };
      return { ok: true };
    });

    const { unmount } = render(<CalendarSection />);
    const openCanvasBtn = (await screen.findByRole('button', { name: 'Open Canvas to sync' })) as HTMLButtonElement;
    expect(openCanvasBtn.disabled).toBe(false);
    expect(screen.getByText('Your Canvas calendar was removed; recreated it')).toBeTruthy();
    unmount();

    // 2. status=reconnect
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'reconnect',
      lastError: t.calendar.auth.reconnectRequired,
      notice: null,
    });
    const sendReconnect = mockSendMessage();
    const view2 = render(<CalendarSection />);
    const reconnectBtn = await screen.findByRole('button', { name: 'Reconnect Google' });
    expect(screen.getByText(t.calendar.auth.reconnectRequired)).toBeTruthy();
    fireEvent.click(reconnectBtn);
    await waitFor(() => {
      expect(sendReconnect).toHaveBeenCalledWith({ type: 'oc/calendar-connect' });
    });
    view2.unmount();

    // 3. status=workspace-blocked (disconnected)
    await updateCalendarState({
      connected: false,
      accountEmail: null,
      status: 'workspace-blocked',
      lastError: t.calendar.auth.workspaceBlocked,
      notice: null,
    });
    mockSendMessage();
    const view3 = render(<CalendarSection />);
    expect(
      await screen.findByText(/Your school blocks this app — connect a personal Google account/),
    ).toBeTruthy();
    view3.unmount();

    // 4. Connect cancel/error shows school-account hint exactly once (no duplication)
    const cancelMsg = `${t.calendar.auth.cancelled} ${t.calendar.auth.schoolAccountHint}`;
    await updateCalendarState({
      connected: false,
      accountEmail: null,
      status: 'disconnected',
      lastError: null,
      notice: null,
    });
    mockSendMessage(async (msg) => {
      if (msg.type === 'oc/calendar-connect') {
        await updateCalendarState({ lastError: cancelMsg });
        return { ok: false, reason: 'cancelled' };
      }
      return { hasCanvasTab: true };
    });
    const view4 = render(<CalendarSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(cancelMsg);
    expect(alert.textContent!.split(t.calendar.auth.schoolAccountHint).length - 1).toBe(1);
    view4.unmount();

    // 5. notice=calendar-delete-failed after disconnect
    await updateCalendarState({
      connected: false,
      accountEmail: null,
      status: 'disconnected',
      lastError: null,
      notice: 'calendar-delete-failed',
    });
    mockSendMessage();
    const view5 = render(<CalendarSection />);
    expect(
      await screen.findByText("Couldn't delete the Canvas calendar; you can remove it in Google Calendar."),
    ).toBeTruthy();
    view5.unmount();

    // 6. status=error displays lastError as-is and keeps Sync now actionable
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'error',
      lastError: t.calendar.syncFailed,
      notice: null,
    });
    mockSendMessage();
    render(<CalendarSection />);
    expect((await screen.findByRole('alert')).textContent).toBe(t.calendar.syncFailed);
    expect((screen.getByRole('button', { name: 'Sync now' }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('treats stale syncing status (>5 min) as idle so Sync now remains actionable', async () => {
    await updateCalendarSettings({ windowWeeks: 4 });

    // Fresh syncing disables Sync now and shows syncing status.
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'syncing',
      syncStartedAt: Date.now() - 10_000,
    });
    mockSendMessage();
    const freshView = render(<CalendarSection />);
    const syncingBtn = (await screen.findByRole('button', { name: t.calendar.syncing })) as HTMLButtonElement;
    expect(syncingBtn.disabled).toBe(true);
    freshView.unmount();

    // Stale syncing (>5 min) is treated as idle so Sync now remains actionable.
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'syncing',
      syncStartedAt: Date.now() - 6 * 60 * 1000,
    });
    const sendMessage = mockSendMessage();

    render(<CalendarSection />);

    const syncBtn = (await screen.findByRole('button', { name: 'Sync now' })) as HTMLButtonElement;
    expect(syncBtn.disabled).toBe(false);

    fireEvent.click(syncBtn);
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-sync-now' });
    });
  });

  test('refreshes "Open Canvas to sync" hint on focus/visibilitychange and keeps Sync now clickable', async () => {
    await updateCalendarState({
      connected: true,
      accountEmail: 'student@gmail.com',
      status: 'idle',
    });

    let hasTab = false;
    const sendMessage = mockSendMessage((msg) => {
      if (msg.type === 'oc/calendar-has-canvas-tab') return { hasCanvasTab: hasTab };
      if (msg.type === 'oc/calendar-sync-now') {
        return hasTab ? { ok: true, eventCount: 3 } : { ok: false, reason: 'no-canvas-tab' };
      }
      return { ok: true };
    });

    const { unmount } = render(<CalendarSection />);

    // Initially no Canvas tab -> shows "Open Canvas to sync" and remains clickable.
    const openCanvasBtn = (await screen.findByRole('button', { name: 'Open Canvas to sync' })) as HTMLButtonElement;
    expect(openCanvasBtn.disabled).toBe(false);

    // Canvas tab appears and window focus fires -> hint clears to "Sync now".
    hasTab = true;
    fireEvent(window, new Event('focus'));
    const syncNowBtn = await screen.findByRole('button', { name: 'Sync now' });
    expect(syncNowBtn).toBeTruthy();

    // Canvas tab closes; clicking "Sync now" sends oc/calendar-sync-now and shows "Open Canvas to sync".
    hasTab = false;
    fireEvent.click(syncNowBtn);
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith({ type: 'oc/calendar-sync-now' });
    });
    expect(await screen.findByRole('button', { name: 'Open Canvas to sync' })).toBeTruthy();

    // Canvas tab reappears and visibilitychange fires -> hint clears again.
    hasTab = true;
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByRole('button', { name: 'Sync now' })).toBeTruthy();

    // Listeners are cleaned up on unmount.
    sendMessage.mockClear();
    unmount();
    fireEvent(window, new Event('focus'));
    fireEvent(document, new Event('visibilitychange'));
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
