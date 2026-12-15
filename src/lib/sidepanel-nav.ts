import { browser } from 'wxt/browser';

export type SidepanelTab =
  | 'themes'
  | 'darkMode'
  | 'cards'
  | 'todo'
  | 'grades'
  | 'calendar'
  | 'aiAccess'
  | 'sites'
  | 'about';

export const SIDEPANEL_TABS: readonly SidepanelTab[] = [
  'themes',
  'darkMode',
  'cards',
  'todo',
  'grades',
  'calendar',
  'aiAccess',
  'sites',
  'about',
];

const REQUESTED_TAB_KEY = 'sidepanelRequestedTab';

interface RequestedTabPayload {
  tab: SidepanelTab;
  at: number;
}

function parseTab(value: unknown): SidepanelTab | null {
  if (typeof value !== 'object' || value === null) return null;
  const tab = (value as { tab?: unknown }).tab;
  return typeof tab === 'string' && (SIDEPANEL_TABS as readonly string[]).includes(tab)
    ? (tab as SidepanelTab)
    : null;
}

/** Requests the side panel to switch to `tab` on open (or immediately if already open). */
export function requestSidepanelTab(tab: SidepanelTab): Promise<void> {
  const payload: RequestedTabPayload = { tab, at: Date.now() };
  return browser.storage.session.set({ [REQUESTED_TAB_KEY]: payload });
}

/** Reads and clears any pending tab request from session storage. */
export async function consumeSidepanelTab(): Promise<SidepanelTab | null> {
  const items = await browser.storage.session.get(REQUESTED_TAB_KEY);
  const tab = parseTab(items[REQUESTED_TAB_KEY]);
  if (tab !== null) {
    await browser.storage.session.remove(REQUESTED_TAB_KEY);
  }
  return tab;
}

/** Watches for live tab requests while the side panel is already open. */
export function watchSidepanelTab(onTab: (tab: SidepanelTab) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area !== 'session' || !(REQUESTED_TAB_KEY in changes)) return;
    const tab = parseTab(changes[REQUESTED_TAB_KEY]?.newValue);
    if (tab === null) return;
    void browser.storage.session.remove(REQUESTED_TAB_KEY).catch(() => {});
    onTab(tab);
  };
  browser.storage.onChanged.addListener(listener);
  return () => {
    browser.storage.onChanged.removeListener(listener);
  };
}
