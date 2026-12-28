import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {isRecentMiss, MISS_TTL, pageImageFit, pickPageImages, rememberMiss} from './pageImage';

describe('pickPageImages', () => {
  const base = 'https://example.com/news/article';

  it('all declared pictures: og:image:secure_url first, then og:image, then twitter:image', () => {
    expect(pickPageImages([
      {key: 'twitter:image', content: 'https://example.com/t.png'},
      {key: 'OG:Image', content: 'https://example.com/og.png'},
      {key: 'og:image:secure_url', content: 'https://example.com/secure.png'},
    ], base)).toEqual(['https://example.com/secure.png', 'https://example.com/og.png', 'https://example.com/t.png']);
    expect(pickPageImages([{key: 'twitter:image:src', content: 'https://example.com/t.png'}], base))
      .toEqual(['https://example.com/t.png']);
  });

  it('the same picture is listed once, and there are no more than four', () => {
    expect(pickPageImages([
      {key: 'og:image', content: '/a.png'},
      {key: 'twitter:image', content: 'https://example.com/a.png'},
    ], base)).toEqual(['https://example.com/a.png']);
    expect(pickPageImages([1, 2, 3, 4, 5, 6].map((n) => ({key: 'og:image', content: `/${n}.png`})), base)).toHaveLength(4);
  });

  it('resolves relative addresses against the page', () => {
    expect(pickPageImages([{key: 'og:image', content: ' /img/cover.jpg '}], base)).toEqual(['https://example.com/img/cover.jpg']);
    expect(pickPageImages([{key: 'og:image', content: '//cdn.example.com/a.jpg'}], base)).toEqual(['https://cdn.example.com/a.jpg']);
  });

  it('skips empty and non-web addresses, other tags — none', () => {
    expect(pickPageImages([
      {key: 'og:image', content: '  '},
      {key: 'og:image', content: 'data:image/png;base64,AAAA'},
      {key: 'og:image', content: 'https://example.com/second.png'},
    ], base)).toEqual(['https://example.com/second.png']);
    expect(pickPageImages([{key: 'description', content: 'https://example.com/x.png'}], base)).toEqual([]);
    expect(pickPageImages([], base)).toEqual([]);
  });
});

describe('pageImageFit', () => {
  it('wide pictures are covers, square and tall ones are spare', () => {
    expect(pageImageFit(1200, 630)).toBe('cover');
    expect(pageImageFit(600, 500)).toBe('cover');
    expect(pageImageFit(512, 512)).toBe('spare');
    expect(pageImageFit(600, 900)).toBe('spare');
  });

  it('too small in either direction — no', () => {
    expect(pageImageFit(299, 299)).toBeNull();
    expect(pageImageFit(1200, 100)).toBeNull();
    expect(pageImageFit(300, 157)).toBe('cover');
    expect(pageImageFit(300, 149)).toBeNull();
  });
});

describe('page image misses', () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('a page without a picture isn\'t asked again for a week', () => {
    const now = Date.now();
    rememberMiss('https://www.example.com/page/', now);
    expect(isRecentMiss('https://example.com/page', now + 1000)).toBe(true);
    expect(isRecentMiss('https://example.com/other', now + 1000)).toBe(false);
    expect(isRecentMiss('https://example.com/page', now + MISS_TTL)).toBe(false);
  });

  it('misses of versions that looked at one picture only don\'t count', () => {
    localStorage.setItem('pageImageMisses', JSON.stringify({'example.com': Date.now()}));
    expect(isRecentMiss('https://example.com/')).toBe(false);
    rememberMiss('https://example.com/');
    expect(localStorage.getItem('pageImageMisses')).toBeNull();
  });

  it('old entries are dropped when a new one is written', () => {
    const now = Date.now();
    rememberMiss('https://old.example/', now - MISS_TTL - 1);
    rememberMiss('https://new.example/', now);
    expect(JSON.parse(localStorage.getItem('pageImagesMisses')!)).toEqual({'new.example': now});
  });

  it('without storage nothing breaks — the page is just asked again', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(() => rememberMiss('https://example.com/')).not.toThrow();
    expect(isRecentMiss('https://example.com/')).toBe(false);
  });
});
