import type { CalendarErrorReason } from '@/lib/messages';
import { isSyncStale, type CalendarState, type CalendarSyncStatus } from '@/lib/storage/calendar-store';
import { t } from '@/lib/strings';

export function formatTimeHHMM(epochMs: number): string {
  const date = new Date(epochMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getEffectiveCalendarStatus(state: CalendarState, nowMs?: number): CalendarSyncStatus {
  return isSyncStale(state, nowMs) ? 'idle' : state.status;
}

export function fallbackCalendarErrorForReason(reason: CalendarErrorReason, isConnect: boolean): string | null {
  switch (reason) {
    case 'workspace-blocked':
      return t.calendar.auth.workspaceBlocked;
    case 'reconnect':
      return t.calendar.auth.reconnectRequired;
    case 'not-configured':
      return t.calendar.auth.notConfigured;
    case 'cancelled':
      return `${t.calendar.auth.cancelled} ${t.calendar.auth.schoolAccountHint}`;
    case 'no-canvas-tab':
    case 'disconnected':
      return null;
    case 'error':
      return isConnect ? `${t.calendar.auth.failed} ${t.calendar.auth.schoolAccountHint}` : t.calendar.syncFailed;
  }
}

export function getCalendarDisplayedError(
  state: CalendarState,
  localError: string | null = null,
  nowMs?: number,
): string | null {
  const effectiveStatus = getEffectiveCalendarStatus(state, nowMs);
  return (
    state.lastError ??
    (effectiveStatus === 'workspace-blocked'
      ? t.calendar.auth.workspaceBlocked
      : effectiveStatus === 'reconnect'
        ? t.calendar.auth.reconnectRequired
        : effectiveStatus === 'error'
          ? t.calendar.syncFailed
          : localError)
  );
}

export function formatSidepanelSyncStatus(state: CalendarState, isSyncing: boolean): string {
  if (isSyncing) return t.calendar.syncing;
  if (state.lastSyncAt !== null) {
    const unit = state.lastEventCount === 1 ? t.calendar.eventSingular : t.calendar.eventPlural;
    return `${t.calendar.lastSynced} ${formatTimeHHMM(state.lastSyncAt)} · ${state.lastEventCount} ${unit}`;
  }
  return t.calendar.notSyncedYet;
}

export interface PopupSyncStatusOptions {
  isSyncing: boolean;
  hasCanvasTab: boolean;
  localError?: string | null;
  nowMs?: number;
}

export function formatPopupSyncStatus(state: CalendarState, options: PopupSyncStatusOptions): string {
  const effectiveStatus = getEffectiveCalendarStatus(state, options.nowMs);
  if (options.isSyncing) return t.calendar.syncing;
  if (effectiveStatus === 'workspace-blocked') {
    return state.lastError ?? t.calendar.auth.workspaceBlocked;
  }
  if (effectiveStatus === 'reconnect') {
    return t.calendar.reconnectButton;
  }
  if (effectiveStatus === 'error' || options.localError) {
    return options.localError ?? state.lastError ?? t.calendar.syncFailed;
  }
  if (!options.hasCanvasTab) {
    return t.calendar.openCanvasToSync;
  }
  if (state.lastSyncAt !== null) {
    return `${t.popup.calendarSynced} ${formatTimeHHMM(state.lastSyncAt)}`;
  }
  return t.calendar.notSyncedYet;
}
