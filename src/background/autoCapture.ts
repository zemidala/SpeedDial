// Automatic thumbnails: when a bookmarked page is open in the active tab, its screenshot becomes the bookmark's
// thumbnail. No extra windows — the tab the user is looking at is captured
import {coverTop, THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH} from '../lib/images';
import {sendMessage} from '../lib/messages';
import {iconOnlyStorage} from '../lib/perBookmark';
import {SITE_ACCESS} from '../lib/permissionSets';
import {loadSettings} from '../lib/settings/storage';
import {indexBookmarks, needsScreenshot} from '../lib/thumbnails/autoCapture';
import {pageKey} from '../lib/url';
import {isFlatPicture} from '../lib/thumbnails/flatPicture';
import {bookmarkHasPage, getThumbnail, rememberFlat, saveThumbnailIf, type StoredThumbnail} from '../lib/thumbnails/storage';
import {isCaptureWindow} from './capture';

/** The page gets at least this long to draw itself after loading */
const MIN_DELAY = 1000;
/** A bookmark whose page failed to capture isn't tried again sooner than this */
const RETRY_AFTER = 10 * 60 * 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Page key → bookmark ids; built on demand and dropped whenever bookmarks change
let index: Promise<Map<string, string[]>> | null = null;
const busy = new Set<string>();

function bookmarksFor(url: string): Promise<string[]> {
  const key = pageKey(url);
  if (!key) return Promise.resolve([]);
  index ??= chrome.bookmarks.getTree().then(indexBookmarks);
  return index.then((pages) => pages.get(key) ?? []);
}

export function forgetBookmarkIndex(): void {
  index = null;
}

const attemptKey = (id: string) => `autoCaptureAttempt:${id}`;

async function triedRecently(ids: string[], now: number): Promise<Set<string>> {
  const attempts = await chrome.storage.session.get(ids.map(attemptKey));
  return new Set(ids.filter((id) => now - Number(attempts[attemptKey(id)] ?? 0) < RETRY_AFTER));
}

function rememberAttempt(ids: string[]): Promise<void> {
  const now = Date.now();
  return chrome.storage.session.set(Object.fromEntries(ids.map((id) => [attemptKey(id), now])));
}

async function withFlatChecked(id: string, stored: StoredThumbnail | undefined): Promise<StoredThumbnail | undefined> {
  if (stored?.source !== 'capture' || stored.flat !== undefined) return stored;
  const flat = await isFlatPicture(stored.blob).catch(() => undefined);
  if (flat === undefined) return stored;
  await rememberFlat(id, stored, flat);
  return {...stored, flat};
}

/** The tab, if it's still the visible tab of a normal window showing the same page */
async function visibleTab(tabId: number, url?: string): Promise<chrome.tabs.Tab | null> {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab?.active || tab.status !== 'complete' || tab.incognito || !tab.url || tab.discarded) return null;
  if (url !== undefined && pageKey(tab.url) !== pageKey(url)) return null;
  if (isCaptureWindow(tab.windowId)) return null;
  const window = await chrome.windows.get(tab.windowId).catch(() => undefined);
  return window && window.state !== 'minimized' ? tab : null;
}

/**
 * Screenshot of the tab if it's still in view — the user may have switched tabs or gone to another page meanwhile.
 * A busy browser sometimes fails a capture, so there's one more try
 */
async function captureTab(tabId: number, url: string): Promise<string | null> {
  for (let attempt = 0; ; attempt++) {
    const tab = await visibleTab(tabId, url);
    if (!tab) return null;
    try {
      const picture = await chrome.tabs.captureVisibleTab(tab.windowId, {format: 'png'});
      return (await visibleTab(tabId, url))?.windowId === tab.windowId ? picture : null;
    } catch (error) {
      if (attempt > 0) throw error;
      await sleep(MIN_DELAY);
    }
  }
}

/** Takes a screenshot of the tab for its bookmarks that need one; true — a thumbnail was saved */
export async function autoCapture(tabId: number): Promise<boolean> {
  const tab = await visibleTab(tabId);
  if (!tab?.url) return false;
  const url = tab.url;
  // "Loaded" and "activated" may both fire for one page; another page in the same tab is a separate job
  const page = pageKey(url);
  const job = `${tabId} ${page}`;
  if (!page || busy.has(job)) return false;
  busy.add(job);
  try {
    const settings = await loadSettings();
    if (settings.autoCapture === 'off' || !await chrome.permissions.contains(SITE_ACCESS)) return false;

    const now = Date.now();
    const due: string[] = [];
    // Bookmarks set to show the icon don't need screenshots
    const showIcon = await iconOnlyStorage.load();
    const ids = await bookmarksFor(url);
    const tried = await triedRecently(ids, now);
    for (const id of ids) {
      if (id in showIcon || tried.has(id)) continue;
      const found = await getThumbnail(id).catch(() => null);
      if (found === null) continue;
      const stored = await withFlatChecked(id, found);
      if (needsScreenshot(stored, settings.autoCapture, now)) due.push(id);
    }
    if (due.length === 0) return false;

    await sleep(Math.max(MIN_DELAY, settings.captureDelay * 1000));
    const dataUrl = await captureTab(tabId, url).catch(async (error: unknown) => {
      // A page that can't be captured isn't retried on every tab switch
      await rememberAttempt(due);
      throw error;
    });
    if (!dataUrl) return false;
    const screenshot = await coverTop(await (await fetch(dataUrl)).blob(), THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
    if (await isFlatPicture(screenshot)) {
      await rememberAttempt(due);
      return false;
    }

    const {autoCapture: mode} = await loadSettings();
    const iconChosen = await iconOnlyStorage.load();
    const saved: string[] = [];
    for (const id of due) {
      // A custom image chosen during the delay stays
      const written = !(id in iconChosen) && await bookmarkHasPage(id, url) && await saveThumbnailIf(
        id,
        {blob: screenshot, source: 'capture', updatedAt: Date.now(), flat: false},
        (stored) => needsScreenshot(stored, mode, now),
      );
      if (written) saved.push(id);
    }
    if (saved.length === 0) return false;
    await sendMessage({type: 'thumbnails-changed', ids: saved});
    return true;
  } catch (error) {
    // Some pages can't be captured (the browser's store, error pages) — that's not a problem
    console.warn('Automatic thumbnail failed', error);
    return false;
  } finally {
    busy.delete(job);
  }
}
