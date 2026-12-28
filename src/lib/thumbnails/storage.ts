// Storing bookmark thumbnails in IndexedDB. No Svelte — also used in the service worker.
import {idbClear, idbDelete, idbGet, idbGetTogether, idbSet, idbUpdate} from '../idb';
import {pageKey} from '../url';

/** capture — a screenshot; custom — the user's image; page — the picture the page declares for link previews */
export type ThumbnailSource = 'capture' | 'custom' | 'page';

export interface StoredThumbnail {
  blob: Blob;
  source: ThumbnailSource;
  updatedAt?: number;
  flat?: boolean;
}

export function getThumbnail(bookmarkId: string): Promise<StoredThumbnail | undefined> {
  return idbGet<StoredThumbnail>('thumbnails', bookmarkId);
}

export function getThumbnailTogether(bookmarkId: string): Promise<StoredThumbnail | undefined> {
  return idbGetTogether<StoredThumbnail>('thumbnails', bookmarkId);
}

export function saveThumbnail(bookmarkId: string, blob: Blob, source: ThumbnailSource): Promise<void> {
  return idbSet('thumbnails', bookmarkId, {blob, source, updatedAt: Date.now()} satisfies StoredThumbnail);
}

export function saveThumbnailIf(
  bookmarkId: string,
  thumbnail: StoredThumbnail,
  allowed: (stored: StoredThumbnail | undefined) => boolean,
  replaceUnreadable = false,
): Promise<boolean> {
  return idbUpdate<StoredThumbnail>(
    'thumbnails',
    bookmarkId,
    (stored) => (allowed(stored) ? thumbnail : undefined),
    replaceUnreadable,
  );
}

export function isSameThumbnail(a: StoredThumbnail | undefined, b: StoredThumbnail | undefined): boolean {
  return a?.source === b?.source && a?.updatedAt === b?.updatedAt;
}

export function rememberFlat(bookmarkId: string, checked: StoredThumbnail, flat: boolean): Promise<boolean> {
  return idbUpdate<StoredThumbnail>('thumbnails', bookmarkId, (stored) => (
    stored && isSameThumbnail(stored, checked) ? {...stored, flat} : undefined
  ));
}

export async function bookmarkHasPage(bookmarkId: string, url: string): Promise<boolean> {
  const [bookmark] = await chrome.bookmarks.get(bookmarkId).catch(() => []);
  return bookmark?.url !== undefined && pageKey(bookmark.url) === pageKey(url);
}

export function deleteThumbnail(bookmarkId: string): Promise<void> {
  return idbDelete('thumbnails', bookmarkId);
}

export function deleteThumbnailOf(bookmarkId: string, source: ThumbnailSource): Promise<boolean> {
  return idbUpdate<StoredThumbnail>('thumbnails', bookmarkId, (stored) => (stored?.source === source ? null : undefined));
}

export function clearThumbnails(): Promise<void> {
  return idbClear('thumbnails');
}
