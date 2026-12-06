import { browser } from 'wxt/browser';
import type { OcMessage } from './messages';

/**
 * Custom school domains (Canvas hosted outside *.instructure.com).
 *
 * The user opts in one origin at a time: the popup requests that single https
 * origin from Chrome, and the background registers the Canvas content script
 * for every granted custom origin under one dynamic registration.
 */

const SCRIPT_ID = 'oc-custom-sites';
const SITES_CHANGED: OcMessage = { type: 'oc/sites-changed' };

// Lowercase DNS labels separated by dots: no wildcards, no trailing dot,
// no empty labels. IPv4 literals also match this shape.
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
const SINGLE_ORIGIN_RE = /^https:\/\/([^/]+)\/\*$/;

/**
 * Returns the match pattern `https://<host>/*` for exactly the origin of `url`,
 * or null when that origin must not be offered as a custom site:
 * - anything that isn't an absolute https URL (http, chrome:, file:, data:, ...);
 * - URLs with userinfo;
 * - non-default ports (match patterns cannot express a port, so granting
 *   `https://host/*` would cover more than the user's origin); :443 is dropped;
 * - instructure.com and its subdomains (already covered by the manifest);
 * - IPv6 literals (match-pattern support for them is inconsistent);
 *   https IPv4 literals are accepted, they still name a single origin;
 * - hostnames with wildcards, empty labels or a trailing dot.
 * The hostname is lowercased by the URL parser.
 */
export function originPattern(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (parsed.port !== '') return null;

  const host = parsed.hostname;
  if (!HOSTNAME_RE.test(host)) return null;
  if (host === 'instructure.com' || host.endsWith('.instructure.com')) return null;

  return `https://${host}/*`;
}

/** True when `url` belongs to an Instructure host or a granted custom school origin. */
export function isCanvasOriginUrl(
  url: string | undefined,
  customSites: readonly string[],
): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
    return false;
  }
  const host = parsed.hostname;
  if (host === 'instructure.com' || host.endsWith('.instructure.com')) {
    return true;
  }
  const pattern = originPattern(url);
  return pattern !== null && customSites.includes(pattern);
}

/** True only for a pattern of the exact form originPattern() produces. */
function isCustomSitePattern(pattern: string): boolean {
  const host = SINGLE_ORIGIN_RE.exec(pattern)?.[1];
  return host !== undefined && originPattern(`https://${host}/`) === pattern;
}

/** Granted optional origins, minus the manifest's host permissions, limited to single-origin patterns. */
export async function listCustomSites(): Promise<string[]> {
  const manifestHosts = new Set(browser.runtime.getManifest().host_permissions ?? []);
  const { origins = [] } = await browser.permissions.getAll();
  return origins.filter((origin) => !manifestHosts.has(origin) && isCustomSitePattern(origin));
}

async function notifySitesChanged(): Promise<void> {
  try {
    await browser.runtime.sendMessage(SITES_CHANGED);
  } catch {
    // The background also reacts to permission changes and syncs on startup.
  }
}

/**
 * Asks Chrome for access to the origin of `url`. Must be called directly from a
 * click handler: permissions.request needs the user gesture, so it is the first
 * thing that runs (no await before it).
 */
export async function addSite(url: string): Promise<boolean> {
  const pattern = originPattern(url);
  if (pattern === null) return false;
  const granted = await browser.permissions.request({ origins: [pattern] });
  if (granted) await notifySitesChanged();
  return granted;
}

/** Revokes a custom site previously returned by listCustomSites(). */
export async function removeSite(pattern: string): Promise<void> {
  if (!isCustomSitePattern(pattern)) return;
  await browser.permissions.remove({ origins: [pattern] });
  await notifySitesChanged();
}

async function syncOnce(): Promise<void> {
  const matches = await listCustomSites();
  const existing = await browser.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  const isRegistered = existing.length > 0;

  if (matches.length === 0) {
    if (isRegistered) await browser.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    return;
  }

  const script = {
    id: SCRIPT_ID,
    matches,
    js: ['content-scripts/canvas.js'],
    css: ['content-scripts/canvas.css'],
    runAt: 'document_start' as const,
    allFrames: false,
    persistAcrossSessions: true,
  };
  if (isRegistered) {
    await browser.scripting.updateContentScripts([script]);
  } else {
    await browser.scripting.registerContentScripts([script]);
  }
}

let syncChain: Promise<void> = Promise.resolve();

/**
 * Makes the dynamic content-script registration match the granted custom sites.
 * Calls are serialized so overlapping triggers (startup, install, messages,
 * permission events) never race on register/update/unregister.
 */
export function syncSiteScripts(): Promise<void> {
  const run = syncChain.then(syncOnce);
  syncChain = run.catch(() => {});
  return run;
}
