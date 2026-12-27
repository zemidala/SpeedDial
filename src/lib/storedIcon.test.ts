import {describe, expect, it} from 'vitest';
import {
  type CachedSiteIcon,
  MISSING_ICON_TTL,
  RETRY_SOON_TTL,
  SITE_ICON_TTL,
  storedIconTtl,
  updateStoredIcon,
} from './storedIcon';

const icon = (size: number) => ({blob: new Blob([String(size)]), size});
const stored = (size: number, rest: Partial<CachedSiteIcon> = {}): CachedSiteIcon => ({...icon(size), fetchedAt: 0, ...rest});

describe('stored site icons', () => {
  it('a complete answer always replaces the stored icon', () => {
    const {entry, kept} = updateStoredIcon(stored(512), {icon: icon(48), final: true}, 5);
    expect(kept).toBe(false);
    expect(entry).toMatchObject({size: 48, fetchedAt: 5});
    expect(entry.retrySoon).toBeUndefined();
    expect(updateStoredIcon(stored(512), {icon: null, final: true}, 5).entry.blob).toBeNull();
  });

  it('an incomplete answer never erases a stored icon or swaps it for a smaller one', () => {
    for (const answer of [null, icon(48)]) {
      const {entry, kept} = updateStoredIcon(stored(180), {icon: answer, final: false}, 5);
      expect(kept).toBe(true);
      expect(entry).toMatchObject({size: 180, retrySoon: true});
    }
  });

  it('an icon of the same size is taken: the site may have a new logo', () => {
    const fresh = icon(57);
    const {entry, kept} = updateStoredIcon(stored(57, {retrySoon: true}), {icon: fresh, final: false}, 5);
    expect(kept).toBe(false);
    expect(entry.blob).toBe(fresh.blob);
  });

  it('a site that never answers in full is asked less and less often, then its smaller icon is accepted', () => {
    let entry = stored(180);
    const waits: number[] = [];
    for (let i = 0; i < 12; i++) {
      entry = updateStoredIcon(entry, {icon: icon(57), final: false}, i).entry;
      waits.push(storedIconTtl(entry));
      if (entry.size === 57) break;
    }
    expect(waits.slice(0, 3)).toEqual([RETRY_SOON_TTL, RETRY_SOON_TTL * 2, RETRY_SOON_TTL * 4]);
    expect(waits.at(-1)).toBe(SITE_ICON_TTL);
    expect(entry.size).toBe(57);
  });

  it('a site that never answers at all is asked less and less often, but at least daily', () => {
    let entry: CachedSiteIcon | undefined;
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      entry = updateStoredIcon(entry, {icon: null, final: false}, i).entry;
      waits.push(storedIconTtl(entry));
    }
    expect(waits.slice(0, 3)).toEqual([RETRY_SOON_TTL, RETRY_SOON_TTL * 2, RETRY_SOON_TTL * 4]);
    expect(waits.at(-1)).toBe(RETRY_SOON_TTL * 24);
    expect(storedIconTtl(updateStoredIcon(entry, {icon: icon(57), final: false}, 9).entry)).toBe(RETRY_SOON_TTL);
  });

  it('without an icon: soon after a failure, in a week when the site has none', () => {
    const none = {blob: null, size: 0, fetchedAt: 0};
    expect(storedIconTtl({...none, retrySoon: true})).toBe(RETRY_SOON_TTL);
    expect(storedIconTtl(none)).toBe(MISSING_ICON_TTL);
    expect(storedIconTtl(stored(180))).toBe(SITE_ICON_TTL);
  });
});
