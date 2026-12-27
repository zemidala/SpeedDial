export interface CachedSiteIcon {
  blob: Blob | null; // null — the site has nothing better than the regular favicon
  size: number;
  fetchedAt: number;
  /** Only a stand-in: the site didn't answer, or a better icon didn't download in time — asked again soon */
  retrySoon?: boolean;
  retries?: number;
}

const DAY = 24 * 60 * 60 * 1000;
export const SITE_ICON_TTL = 30 * DAY;
export const MISSING_ICON_TTL = 7 * DAY;
export const RETRY_SOON_TTL = 60 * 60 * 1000;

export function storedIconTtl({blob, retrySoon, retries = 0}: CachedSiteIcon): number {
  if (!retrySoon) return blob ? SITE_ICON_TTL : MISSING_ICON_TTL;
  return Math.min(RETRY_SOON_TTL * 2 ** retries, blob ? SITE_ICON_TTL : DAY);
}

export function updateStoredIcon(
  stored: CachedSiteIcon | undefined,
  {icon, final}: {icon: {blob: Blob; size: number} | null; final: boolean},
  now: number,
): {entry: CachedSiteIcon; kept: boolean} {
  if (final) return {entry: {blob: icon?.blob ?? null, size: icon?.size ?? 0, fetchedAt: now}, kept: false};
  const givenUp = Boolean(stored?.retrySoon) && storedIconTtl(stored!) >= SITE_ICON_TTL;
  const kept = Boolean(stored?.blob) && (!icon || (icon.size < stored!.size && !givenUp));
  const retries = stored?.retrySoon && (stored.blob || !icon) ? (stored.retries ?? 0) + 1 : 0;
  const {blob, size} = kept ? stored! : icon ?? {blob: null, size: 0};
  return {entry: {blob, size, fetchedAt: now, retrySoon: true, retries}, kept};
}
