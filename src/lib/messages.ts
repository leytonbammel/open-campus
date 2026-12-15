import type { ActiveCourse, UpcomingItem } from './canvas/types';
import type { McpSettings, McpState } from './storage/mcp-store';

export const PREVIEW_PORT_NAME = 'oc-preview';

export interface CanvasSnapshot {
  origin: string;
  userId: string;
  fetchedAt: number;
  windowStartIso: string;
  windowEndIso: string;
  complete: boolean;
  courses: ActiveCourse[];
  items: UpcomingItem[];
}

export type SnapshotReply =
  | { ok: true; snapshot: CanvasSnapshot }
  | { ok: false; reason: 'not-canvas' | 'fetch-failed' };

export type CalendarErrorReason =
  | 'disconnected'
  | 'reconnect'
  | 'workspace-blocked'
  | 'no-canvas-tab'
  | 'not-configured'
  | 'cancelled'
  | 'error';

export type CalendarActionResult =
  | { ok: true; eventCount?: number; email?: string | null }
  | { ok: false; reason: CalendarErrorReason };

export type McpActionResult =
  | { ok: true }
  | { ok: false; error: string };

export interface McpStatusReply {
  settings: McpSettings;
  state: McpState;
  connectorUrl: string | null;
  configured: boolean;
}

export type OcMessage =
  | {
      type: 'oc/preview';
      varsCss: string;
      fontHref: string | null;
      dark: boolean;
      cardPalette: string[];
      cardImages: string[];
    }
  | { type: 'oc/preview-end' }
  | { type: 'oc/fetch-css'; urls: string[] } // dev only; reply: { texts: (string | null)[] }
  | { type: 'oc/sites-changed' }
  | { type: 'oc/color-scheme'; dark: boolean } // from the offscreen document only
  | { type: 'oc/canvas-origin-seen'; origin: string } // from Canvas content script
  | {
      type: 'oc/offscreen-extract-file';
      downloadUrl: string;
      credentials: 'omit' | 'include';
      contentType: string | null;
      filename: string;
      maxBytes: number;
      offset: number;
      maxChars: number;
    } // background -> offscreen only
  | { type: 'oc/mcp-status' } // reply: McpStatusReply
  | { type: 'oc/mcp-set-enabled'; enabled: boolean } // reply: McpActionResult
  | { type: 'oc/mcp-approve'; requestId: string; approve: boolean } // reply: McpActionResult
  | { type: 'oc/mcp-revoke-all' } // reply: McpActionResult
  | { type: 'oc/mcp-set-allowlist'; allowedCourses: Record<string, true> } // reply: McpActionResult
  | { type: 'oc/mcp-refresh-courses' } // reply: McpActionResult
  | { type: 'oc/run-google-spike' } // dev only; reply: SpikeReport
  | {
      type: 'oc/run-mcp-spike';
      canvasOrigin?: string;
      courseId?: string;
      fileId?: string;
      relayUrl?: string;
    } // dev only; reply: McpSpikeReport
  | { type: 'oc/mcp-spike-connect'; relayUrl?: string; userId?: string } // dev only; reply: McpSpikeSocketStatus
  | { type: 'oc/mcp-spike-disconnect' } // dev only; reply: { ok: true; connected: false }
  | { type: 'oc/calendar-snapshot'; snapshot: CanvasSnapshot; trigger: 'auto' }
  | { type: 'oc/calendar-request-snapshot'; bypassCache: boolean } // reply: SnapshotReply
  | { type: 'oc/calendar-connect' } // reply: CalendarActionResult
  | { type: 'oc/calendar-disconnect'; deleteCalendar: boolean } // reply: CalendarActionResult
  | { type: 'oc/calendar-sync-now' } // reply: CalendarActionResult
  | { type: 'oc/calendar-settings-changed' } // reply: CalendarActionResult
  | { type: 'oc/calendar-has-canvas-tab' }; // reply: { hasCanvasTab: boolean }
