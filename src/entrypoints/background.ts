import { browser, type Browser } from 'wxt/browser';
import { applyActionIcon, COLOR_SCHEME_DOCUMENT_PATH, ensureColorSchemeWatcher } from '../lib/action-icon';
import {
  connectCalendar,
  disconnectCalendar,
  hasOpenCanvasTab,
  isCanvasSnapshot,
  requestSyncFromOpenCanvasTabs,
  syncSnapshot,
} from '../lib/calendar/sync-orchestrator';
import { PREVIEW_PORT_NAME, type CalendarActionResult, type McpActionResult, type OcMessage } from '../lib/messages';
import {
  enableMcpAccess,
  getMcpStatusReply,
  onMcpAlarm,
  onMcpLifecycle,
  refreshMcpCourses,
  respondToPairingApproval,
  revokeAllMcpSessions,
  setMcpAllowlist,
} from '../lib/mcp/client';
import { isCanvasOriginUrl, listCustomSites, syncSiteScripts } from '../lib/sites';
import { recordKnownOrigin } from '../lib/storage/mcp-store';
import { refreshThemeCache } from '../lib/storage/theme-cache-store';

const THEME_CACHE_SOURCES: Record<string, readonly string[]> = {
  // buildThemeCache reads only settings and saved themes; cardSettings don't feed it.
  sync: ['settings'],
  local: ['savedThemes'],
};

function refreshThemeCacheInBackground(): void {
  refreshThemeCache().catch((err: unknown) => {
    console.error('open-campus: failed to refresh theme cache', err);
  });
}

function syncSiteScriptsInBackground(): Promise<void> {
  return syncSiteScripts().catch((err: unknown) => {
    console.error('open-campus: failed to sync custom site scripts', err);
  });
}

function disableGlobalSidePanel(): void {
  browser.sidePanel?.setOptions?.({ enabled: false }).catch((err: unknown) => {
    console.error('open-campus: failed to disable global side panel', err);
  });
}

function onLifecycle(): void {
  refreshThemeCacheInBackground();
  void syncSiteScriptsInBackground();
  disableGlobalSidePanel();
  void onMcpLifecycle().catch((err: unknown) => {
    console.error('open-campus: failed to initialize MCP lifecycle', err);
  });
}

async function fetchStylesheetTexts(urls: string[]): Promise<(string | null)[]> {
  return Promise.all(
    urls.map(async (url) => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        return await res.text();
      } catch {
        return null;
      }
    }),
  );
}

/** True when a pushed snapshot comes from a tab showing the snapshot's own Canvas origin. */
function isSnapshotFromItsTab(snapshot: unknown, sender: Browser.runtime.MessageSender): boolean {
  if (!isCanvasSnapshot(snapshot) || !sender.tab?.url) return false;
  try {
    return new URL(sender.tab.url).origin === snapshot.origin;
  } catch {
    return false;
  }
}

/** The reply to a calendar message, or null when the message isn't one or isn't allowed from `sender`. */
function routeCalendarMessage(message: unknown, sender: Browser.runtime.MessageSender): Promise<unknown> | null {
  const msg = message as Partial<OcMessage> | null;
  if (msg?.type === 'oc/calendar-snapshot') {
    // Pushed by the Canvas content script after a page load.
    if (msg.trigger !== 'auto' || !isSnapshotFromItsTab(msg.snapshot, sender)) return null;
    void recordKnownOrigin(msg.snapshot!.origin).catch(() => {});
    return syncSnapshot(msg.snapshot!, 'auto');
  }
  // Everything else comes from the side panel or popup (user clicks), never a content script.
  if (sender.tab) return null;
  switch (msg?.type) {
    case 'oc/calendar-connect':
      return connectCalendar().then((result) => {
        // First sync straight away. connectCalendar has released the sync lock by now; the
        // reply doesn't wait for the sync.
        if (result.ok) {
          requestSyncFromOpenCanvasTabs(true, 'manual').catch((err: unknown) => {
            console.error('open-campus: calendar sync after connect failed', err);
          });
        }
        return result;
      });
    case 'oc/calendar-disconnect':
      return disconnectCalendar(msg.deleteCalendar === true);
    case 'oc/calendar-sync-now':
      return requestSyncFromOpenCanvasTabs(true, 'manual');
    case 'oc/calendar-settings-changed':
      return requestSyncFromOpenCanvasTabs(true, 'settings');
    case 'oc/calendar-has-canvas-tab':
      return hasOpenCanvasTab().then((hasCanvasTab) => ({ hasCanvasTab }));
    default:
      return null;
  }
}

/** The reply to an MCP message, or null when the message isn't one or isn't allowed from `sender`. */
function routeMcpMessage(message: unknown, sender: Browser.runtime.MessageSender): Promise<unknown> | null {
  const msg = message as Partial<OcMessage> | null;
  if (msg?.type === 'oc/canvas-origin-seen') {
    if (!sender.tab?.url || typeof msg.origin !== 'string') return null;
    let tabOrigin: string;
    try {
      tabOrigin = new URL(sender.tab.url).origin;
    } catch {
      return null;
    }
    if (tabOrigin !== msg.origin) return null;
    return listCustomSites()
      .then((customSites) =>
        isCanvasOriginUrl(tabOrigin, customSites) ? recordKnownOrigin(tabOrigin).then(() => undefined) : undefined,
      )
      .catch(() => undefined);
  }
  // Everything else comes from the side panel or popup (user clicks), never a content script.
  if (sender.tab) return null;
  switch (msg?.type) {
    case 'oc/mcp-status':
      return getMcpStatusReply();
    case 'oc/mcp-set-enabled':
      return enableMcpAccess(msg.enabled === true);
    case 'oc/mcp-approve':
      return respondToPairingApproval(
        typeof msg.requestId === 'string' ? msg.requestId : '',
        msg.approve === true,
      );
    case 'oc/mcp-revoke-all':
      return revokeAllMcpSessions();
    case 'oc/mcp-set-allowlist':
      return setMcpAllowlist(
        typeof msg.allowedCourses === 'object' && msg.allowedCourses !== null
          ? (msg.allowedCourses as Record<string, true>)
          : {},
      );
    case 'oc/mcp-refresh-courses':
      return refreshMcpCourses();
    default:
      return null;
  }
}

function startColorSchemeWatcher(): void {
  ensureColorSchemeWatcher().catch((err: unknown) => {
    console.error('open-campus: failed to open color scheme watcher', err);
  });
}

export default defineBackground(() => {
  disableGlobalSidePanel();
  // Runs on every service-worker start, which covers browser start, install and reload.
  startColorSchemeWatcher();
  void onMcpLifecycle().catch((err: unknown) => {
    console.error('open-campus: failed to start MCP relay client', err);
  });
  browser.runtime.onInstalled.addListener(onLifecycle);
  browser.runtime.onStartup.addListener(onLifecycle);
  browser.alarms?.onAlarm?.addListener((alarm) => {
    void onMcpAlarm(alarm.name).catch((err: unknown) => {
      console.error('open-campus: MCP reconnect alarm failed', err);
    });
  });

  // Close a tab-specific side panel if that Canvas tab navigates away from Canvas.
  browser.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete' && changeInfo.url === undefined) return;
    void listCustomSites()
      .then((customSites) => {
        if (!isCanvasOriginUrl(tab.url, customSites)) {
          return browser.sidePanel?.setOptions?.({ tabId, enabled: false });
        }
        return undefined;
      })
      .catch(() => {});
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (THEME_CACHE_SOURCES[area]?.some((key) => key in changes)) refreshThemeCacheInBackground();
  });

  // Site access can also change from chrome://extensions, and the popup may
  // close before it sends oc/sites-changed, so react to the events too.
  browser.permissions.onAdded.addListener(() => void syncSiteScriptsInBackground());
  browser.permissions.onRemoved.addListener(() => void syncSiteScriptsInBackground());
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if ((message as Partial<OcMessage> | null)?.type !== 'oc/sites-changed' || sender.tab) return undefined;
    // Reply once the registration is current so the sender can reload the tab.
    void syncSiteScriptsInBackground().then(() => sendResponse(undefined));
    return true;
  });

  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    const msg = message as Partial<OcMessage> | null;
    if (msg?.type !== 'oc/color-scheme' || sender.tab) return undefined;
    if (sender.url !== browser.runtime.getURL(COLOR_SCHEME_DOCUMENT_PATH)) return undefined;
    applyActionIcon(msg.dark === true).catch((err: unknown) => {
      console.error('open-campus: failed to update toolbar icon', err);
    });
    return undefined;
  });

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const reply = routeCalendarMessage(message, sender);
    if (reply === null) return undefined;
    void reply.then(sendResponse, (err: unknown) => {
      console.error('open-campus: calendar request failed', err);
      const failure: CalendarActionResult = { ok: false, reason: 'error' };
      sendResponse(failure);
    });
    return true;
  });

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const reply = routeMcpMessage(message, sender);
    if (reply === null) return undefined;
    void reply.then(sendResponse, (err: unknown) => {
      console.error('open-campus: MCP request failed', err);
      const failure: McpActionResult = { ok: false, error: 'Request failed.' };
      sendResponse(failure);
    });
    return true;
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== PREVIEW_PORT_NAME || port.sender?.tab) return;
    let tabIds: number[] = [];
    port.onMessage.addListener((msg: unknown) => {
      if (typeof msg === 'object' && msg !== null && Array.isArray((msg as { tabIds?: unknown }).tabIds)) {
        tabIds = (msg as { tabIds: unknown[] }).tabIds.filter(
          (id): id is number => typeof id === 'number' && Number.isInteger(id) && id >= 0,
        );
      }
    });
    port.onDisconnect.addListener(() => {
      const targets = tabIds;
      tabIds = [];
      const endMsg: OcMessage = { type: 'oc/preview-end' };
      for (const tabId of targets) {
        void browser.tabs.sendMessage(tabId, endMsg).catch(() => {});
      }
    });
  });

  if (import.meta.env.MODE === 'development') {
    browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
      const msg = message as Partial<OcMessage> | null;
      if (msg?.type === 'oc/fetch-css' && Array.isArray(msg.urls)) {
        void fetchStylesheetTexts(msg.urls).then((texts) => {
          sendResponse({ texts });
        });
        return true;
      }
      // The spike page runs in a tab, so sender.tab is set; accept it only
      // from this extension's own pages, never from a content script.
      if (msg?.type === 'oc/run-google-spike' && sender.url?.startsWith(browser.runtime.getURL('/'))) {
        void import('../lib/dev/google-spike')
          .then(({ runGoogleSpike }) => runGoogleSpike())
          .then(sendResponse, (err: unknown) => {
            sendResponse({ error: err instanceof Error ? err.message : String(err) });
          });
        return true;
      }
      if (msg?.type === 'oc/run-mcp-spike' && sender.url?.startsWith(browser.runtime.getURL('/'))) {
        void import('../lib/dev/mcp-spike')
          .then(({ runMcpSpike }) =>
            runMcpSpike({
              canvasOrigin: typeof msg.canvasOrigin === 'string' ? msg.canvasOrigin : undefined,
              courseId: typeof msg.courseId === 'string' ? msg.courseId : undefined,
              fileId: typeof msg.fileId === 'string' ? msg.fileId : undefined,
              relayUrl: typeof msg.relayUrl === 'string' ? msg.relayUrl : undefined,
            }),
          )
          .then(sendResponse, (err: unknown) => {
            sendResponse({ error: err instanceof Error ? err.message : String(err) });
          });
        return true;
      }
      if (msg?.type === 'oc/mcp-spike-connect' && sender.url?.startsWith(browser.runtime.getURL('/'))) {
        void import('../lib/dev/mcp-spike')
          .then(({ connectPersistentSpikeSocket }) =>
            connectPersistentSpikeSocket({
              relayUrl: typeof msg.relayUrl === 'string' ? msg.relayUrl : undefined,
              userId: typeof msg.userId === 'string' ? msg.userId : undefined,
            }),
          )
          .then(sendResponse, (err: unknown) => {
            sendResponse({
              ok: false,
              connected: false,
              userId: '',
              relayUrl: '',
              error: err instanceof Error ? err.message : String(err),
            });
          });
        return true;
      }
      if (msg?.type === 'oc/mcp-spike-disconnect' && sender.url?.startsWith(browser.runtime.getURL('/'))) {
        void import('../lib/dev/mcp-spike')
          .then(({ disconnectPersistentSpikeSocket }) => disconnectPersistentSpikeSocket())
          .then(sendResponse, (err: unknown) => {
            sendResponse({ ok: false, connected: false, error: err instanceof Error ? err.message : String(err) });
          });
        return true;
      }
      return undefined;
    });
  }
});
