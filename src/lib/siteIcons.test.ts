import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fetchSiteIcon} from './siteIcons';

vi.mock('./messages', () => ({
  requestSitePage: async (url: string) => ({ok: true, status: 200, contentType: 'text/plain', url, text: ''}),
}));

describe('fetchSiteIcon', () => {
  let now: number;
  let requested: string[];

  const answer = (icons: Record<string, number>, delay: number) => {
    vi.stubGlobal('fetch', async (url: string) => {
      now += delay;
      const path = new URL(url).pathname;
      requested.push(path);
      return icons[path]
        ? new Response(new Uint8Array(icons[path]), {headers: {'content-type': 'image/png'}})
        : new Response('', {status: 404});
    });
    vi.stubGlobal('createImageBitmap', async (blob: Blob) => ({width: blob.size, height: blob.size, close() {}}));
  };

  beforeEach(() => {
    now = 0;
    requested = [];
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a small icon is only for now when the time ran out before the larger ones were tried', async () => {
    answer({'/android-chrome-512x512.png': 48, '/apple-touch-icon.png': 48, '/favicon.svg': 48}, 3000);
    const {icon, final} = await fetchSiteIcon('https://site.example/');
    expect(icon?.size).toBe(48);
    expect(requested.length).toBeLessThan(5);
    expect(final).toBe(false);
  });

  it('a small icon is kept for long once every address was tried', async () => {
    answer({'/apple-touch-icon.png': 48}, 10);
    const {icon, final} = await fetchSiteIcon('https://site.example/');
    expect(icon?.size).toBe(48);
    expect(requested).toHaveLength(5);
    expect(final).toBe(true);
  });

  it('the search stops at a sharp icon', async () => {
    answer({'/android-chrome-512x512.png': 512, '/apple-touch-icon.png': 180}, 10);
    const {icon, final} = await fetchSiteIcon('https://site.example/');
    expect(icon!.size).toBeGreaterThanOrEqual(96);
    expect(requested).toHaveLength(1);
    expect(final).toBe(true);
  });
});
