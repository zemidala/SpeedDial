// Automatic thumbnails: which bookmarks a visited page belongs to and whether they need a new screenshot.
// No Svelte and no chrome.* — pure helpers for the service worker, covered by unit tests
import type {AutoCapture} from '../settings/schema';
import {pageKey} from '../url';
import type {StoredThumbnail} from './storage';

/** A screenshot or a page's preview picture is refreshed on a visit once it's older than this */
export const STALE_AFTER = 7 * 24 * 60 * 60 * 1000;

/** Page key → ids of the bookmarks with that page */
export function indexBookmarks(nodes: chrome.bookmarks.BookmarkTreeNode[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  const visit = (node: chrome.bookmarks.BookmarkTreeNode) => {
    const key = node.url ? pageKey(node.url) : null;
    if (key) index.set(key, [...index.get(key) ?? [], node.id]);
    node.children?.forEach(visit);
  };
  nodes.forEach(visit);
  return index;
}

/**
 * Whether a visit should take a screenshot for the bookmark. A custom image is never replaced; the page's preview
 * picture is a thumbnail like any other: it stays in the "missing" mode and is replaced once old in the "stale" mode.
 * A blank screenshot is taken again in any mode
 */
export function needsScreenshot(stored: StoredThumbnail | undefined, mode: AutoCapture, now: number): boolean {
  if (mode === 'off') return false;
  if (!stored) return true;
  if (stored.source === 'custom') return false;
  if (stored.source === 'capture' && stored.flat) return true;
  return mode === 'stale' && now - (stored.updatedAt ?? 0) > STALE_AFTER;
}
