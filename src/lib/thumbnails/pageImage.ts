// The picture a page declares for link previews (og:image and the like) as a thumbnail: no window is opened, only the
// page's markup and the picture are downloaded. Needs permission to access sites
import {coverCenter, coverTop, THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH} from '../images';
import {requestSitePage} from '../messages';
import {pageKey} from '../url';

/** Meta tags with a preview picture, best first */
const IMAGE_KEYS = ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src'];
/** Narrower pictures are logos or tracking pixels, not a view of the page */
export const MIN_PAGE_IMAGE_WIDTH = 300;
export const MIN_PAGE_IMAGE_HEIGHT = 150;
const MIN_COVER_RATIO = 1.2;
const MAX_CANDIDATES = 4;
const MAX_IMAGE_BYTES = 5_000_000;
const IMAGE_TIMEOUT = 10_000;
const ALL_IMAGES_TIMEOUT = 20_000;

/** A page without a picture is asked again after this — sites add them */
export const MISS_TTL = 7 * 24 * 60 * 60 * 1000;
const MISSES_KEY = 'pageImagesMisses';
const OLD_MISSES_KEY = 'pageImageMisses';

export interface MetaTag {
  /** property or name */
  key: string;
  content: string;
}

/** The addresses of the page's preview pictures, best first */
export function pickPageImages(metas: MetaTag[], baseUrl: string): string[] {
  const found = new Set<string>();
  for (const key of IMAGE_KEYS) {
    for (const meta of metas) {
      if (meta.key.toLowerCase() !== key || !meta.content.trim()) continue;
      try {
        const url = new URL(meta.content.trim(), baseUrl);
        if (url.protocol === 'https:' || url.protocol === 'http:') found.add(url.href);
      } catch {
        // An invalid address — try the next tag
      }
    }
  }
  return [...found].slice(0, MAX_CANDIDATES);
}

export function pageImageFit(width: number, height: number): 'cover' | 'spare' | null {
  if (width < MIN_PAGE_IMAGE_WIDTH || height < MIN_PAGE_IMAGE_HEIGHT) return null;
  return width / height >= MIN_COVER_RATIO ? 'cover' : 'spare';
}

/** A busy or failing server: its answer says nothing about the page, it's worth asking again later */
const isTemporary = (status: number) => status === 408 || status === 429 || status >= 500;

/**
 * The page's preview picture cut to the thumbnail's proportions. final — the answer can be remembered: false when
 * the site or the picture didn't answer, then it's worth asking again on the next new tab
 */
export async function fetchPageImage(pageUrl: string): Promise<{image: Blob | null; final: boolean}> {
  const response = await requestSitePage(pageUrl).catch(() => null);
  if (!response || 'error' in response) return {image: null, final: false};
  if (!response.ok || !response.contentType.includes('html')) return {image: null, final: !isTemporary(response.status)};

  // Page scripts don't run when parsed with DOMParser — only <meta> and <base> are read
  const doc = new DOMParser().parseFromString(response.text, 'text/html');
  const baseHref = doc.querySelector('base[href]')?.getAttribute('href');
  const baseUrl = baseHref ? new URL(baseHref, response.url).href : response.url;
  const metas = [...doc.querySelectorAll('meta[content]')].map((meta) => ({
    key: meta.getAttribute('property') ?? meta.getAttribute('name') ?? '',
    content: meta.getAttribute('content') ?? '',
  }));
  const deadline = Date.now() + ALL_IMAGES_TIMEOUT;
  let spare: Blob | null = null;
  let final = true;
  let unreachable = false;
  for (const imageUrl of pickPageImages(metas, baseUrl)) {
    const timeout = Math.min(IMAGE_TIMEOUT, deadline - Date.now());
    if (timeout <= 0) {
      final = false;
      break;
    }
    const answer = await loadImage(imageUrl, timeout);
    if (answer === 'retry') {
      final = false;
    } else if (answer === 'unreachable') {
      unreachable = true;
    } else if (answer?.fit === 'cover') {
      return {image: await coverTop(answer.blob, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT), final: true};
    } else if (answer) {
      spare ??= answer.blob;
    }
  }
  if (spare && final) return {image: await coverCenter(spare, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT), final: true};
  return {image: null, final: final && !unreachable};
}

async function loadImage(url: string, timeout: number): Promise<{blob: Blob; fit: 'cover' | 'spare'} | 'retry' | 'unreachable' | null> {
  let blob: Blob;
  try {
    // No cookies: only the public picture is needed
    const response = await fetch(url, {credentials: 'omit', signal: AbortSignal.timeout(timeout)});
    const type = response.headers.get('content-type') ?? '';
    if (!response.ok || !type.startsWith('image/') || type.includes('svg')) {
      await response.body?.cancel();
      return isTemporary(response.status) ? 'retry' : null;
    }
    blob = await response.blob();
  } catch (error) {
    return error instanceof TypeError ? 'unreachable' : 'retry';
  }
  if (blob.size > MAX_IMAGE_BYTES) return null;
  try {
    const bitmap = await createImageBitmap(blob);
    const fit = pageImageFit(bitmap.width, bitmap.height);
    bitmap.close();
    return fit && {blob, fit};
  } catch {
    return null; // Not a picture the browser can draw
  }
}

/** Pages found to have no picture: page key → when. Kept in this browser only, a lost list just means asking again */
function readMisses(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MISSES_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, number> : {};
  } catch {
    return {};
  }
}

export function isRecentMiss(pageUrl: string, now = Date.now()): boolean {
  const key = pageKey(pageUrl);
  const time = key ? readMisses()[key] : undefined;
  return typeof time === 'number' && now - time < MISS_TTL;
}

export function rememberMiss(pageUrl: string, now = Date.now()): void {
  const key = pageKey(pageUrl);
  if (!key) return;
  // Old entries go when a new one is written — the list doesn't grow forever
  const misses = Object.fromEntries(Object.entries(readMisses()).filter(([, time]) => now - time < MISS_TTL));
  misses[key] = now;
  try {
    localStorage.setItem(MISSES_KEY, JSON.stringify(misses));
    localStorage.removeItem(OLD_MISSES_KEY);
  } catch {
    // Storage is full or blocked — the page will be asked again next time
  }
}

export function forgetMisses(): void {
  try {
    localStorage.removeItem(MISSES_KEY);
  } catch {
    // Nothing to forget
  }
}
