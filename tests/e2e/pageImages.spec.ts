import type {BrowserContext, Page} from '@playwright/test';
import {expect, grantPermissions, makePng, openSettings, seed, test, tile} from './fixtures';

// Stub site: a page with an og:image and the picture. The CORS header is needed while site access is imitated
async function serveSite(context: BrowserContext, origin: string, files: Record<string, {type: string; body: Buffer | string}>) {
  const headers = {'Access-Control-Allow-Origin': '*'};
  await context.route(`${origin}/**`, (route) => {
    const file = files[new URL(route.request().url()).pathname];
    return file
      ? route.fulfill({headers, contentType: file.type, body: file.body})
      : route.fulfill({headers, status: 404});
  });
}

async function enablePageImages(context: BrowserContext, newtab: Page) {
  await grantPermissions(context);
  // Automatic screenshots off: the test is about the picture, not about what replaces it
  await newtab.evaluate(() => chrome.storage.sync.set({settings: {pageImages: true, autoCapture: 'off'}}));
  await newtab.reload();
}

const page = (...images: string[]) =>
  `<html><head>${images.map((image) => `<meta property="og:image" content="${image}">`).join('')}</head><body></body></html>`;

async function widePng(newtab: Page, width: number, height: number, color: string): Promise<Buffer> {
  return Buffer.from(await newtab.evaluate(async ({width, height, color}) => {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d')!;
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
    return [...new Uint8Array(await (await canvas.convertToBlob({type: 'image/png'})).arrayBuffer())];
  }, {width, height, color}));
}

test('a bookmark without a thumbnail shows the page\'s preview picture', async ({context, newtab}) => {
  await serveSite(context, 'https://news.example', {
    '/article': {type: 'text/html', body: page('/cover.png')},
    '/cover.png': {type: 'image/png', body: await makePng(newtab, 600, '#3070d0')},
  });
  await enablePageImages(context, newtab);
  await seed(newtab, [{title: 'News', url: 'https://news.example/article'}]);

  await expect(tile(newtab, 'News').locator('.tile__thumbnail')).toHaveAttribute('src', /^blob:/);

  // Kept as a thumbnail: after a reload it's there without asking the site
  await context.unroute('https://news.example/**');
  await context.route('https://news.example/**', (route) => route.abort());
  await newtab.reload();
  await expect(tile(newtab, 'News').locator('.tile__thumbnail')).toHaveAttribute('src', /^blob:/);
});

test('broken, low and square pictures give way to a wide one further down', async ({context, newtab}) => {
  await serveSite(context, 'https://many.example', {
    '/': {type: 'text/html', body: page('/gone.png', '/strip.png', '/logo.png', '/cover.png')},
    '/strip.png': {type: 'image/png', body: await widePng(newtab, 1200, 100, '#d03030')},
    '/logo.png': {type: 'image/png', body: await makePng(newtab, 512, '#30d030')},
    '/cover.png': {type: 'image/png', body: await widePng(newtab, 1200, 630, '#3070d0')},
    '/square': {type: 'text/html', body: page('/strip.png', '/logo.png')},
  });
  await enablePageImages(context, newtab);
  await seed(newtab, [
    {title: 'Many', url: 'https://many.example/'},
    {title: 'Square', url: 'https://many.example/square'},
  ]);

  const colorOf = (title: string) => tile(newtab, title).locator('.tile__thumbnail').evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = new OffscreenCanvas(1, 1);
    const context = canvas.getContext('2d')!;
    context.drawImage(img, 0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return ['red', 'green', 'blue'][[red, green, blue].indexOf(Math.max(red, green, blue))];
  });
  await expect.poll(() => colorOf('Many')).toBe('blue');
  await expect.poll(() => colorOf('Square')).toBe('green');
});

test('a square picture doesn\'t take the place of a wide one that is unavailable for now', async ({context, newtab}) => {
  const headers = {'Access-Control-Allow-Origin': '*'};
  const cover = await widePng(newtab, 1200, 630, '#3070d0');
  const logo = await makePng(newtab, 512, '#30d030');
  let busy = true;
  let logoAsked = false;
  await context.route('https://busy.example/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/logo.png') {
      logoAsked = true;
      return route.fulfill({headers, contentType: 'image/png', body: logo});
    }
    if (path !== '/cover.png') return route.fulfill({headers, contentType: 'text/html', body: page('/cover.png', '/logo.png')});
    return busy ? route.fulfill({headers, status: 503}) : route.fulfill({headers, contentType: 'image/png', body: cover});
  });
  await enablePageImages(context, newtab);
  await seed(newtab, [{title: 'Busy', url: 'https://busy.example/'}]);
  await expect.poll(() => logoAsked).toBe(true);
  await newtab.waitForTimeout(500);
  await expect(tile(newtab, 'Busy').locator('.tile__thumbnail')).toHaveCount(0);

  busy = false;
  await newtab.reload();
  await expect(tile(newtab, 'Busy').locator('.tile__thumbnail')).toBeVisible();
});

test('a square picture is taken when the other one can\'t be reached at all', async ({context, newtab}) => {
  await serveSite(context, 'https://half.example', {
    '/': {type: 'text/html', body: page('https://gone.example/cover.png', '/logo.png')},
    '/logo.png': {type: 'image/png', body: await makePng(newtab, 512, '#30d030')},
  });
  await context.route('https://gone.example/**', (route) => route.abort());
  await enablePageImages(context, newtab);
  await seed(newtab, [{title: 'Half', url: 'https://half.example/'}]);
  await expect(tile(newtab, 'Half').locator('.tile__thumbnail')).toBeVisible();
});

test('off by default: the site isn\'t asked', async ({context, newtab}) => {
  let asked = false;
  await context.route('https://quiet.example/**', (route) => {
    asked = true;
    return route.fulfill({contentType: 'text/html', body: page('/cover.png')});
  });
  await grantPermissions(context);
  await newtab.reload();
  await seed(newtab, [{title: 'Quiet', url: 'https://quiet.example/'}]);

  await expect(tile(newtab, 'Quiet').locator('.site-icon')).toBeVisible();
  await newtab.waitForTimeout(500);
  expect(asked).toBe(false);
  await expect(tile(newtab, 'Quiet').locator('.tile__thumbnail')).toHaveCount(0);
});

test('a small picture is a logo, not a preview — the icon stays', async ({context, newtab}) => {
  await serveSite(context, 'https://small.example', {
    '/': {type: 'text/html', body: page('/logo.png')},
    '/logo.png': {type: 'image/png', body: await makePng(newtab, 120, '#d03030')},
  });
  await enablePageImages(context, newtab);
  await seed(newtab, [{title: 'Small', url: 'https://small.example/'}]);

  await expect(tile(newtab, 'Small').locator('.site-icon')).toBeVisible();
  await newtab.waitForTimeout(1000);
  await expect(tile(newtab, 'Small').locator('.tile__thumbnail')).toHaveCount(0);
});

test('turning it off removes the page pictures', async ({context, newtab}) => {
  await serveSite(context, 'https://news.example', {
    '/': {type: 'text/html', body: page('https://news.example/cover.png')},
    '/cover.png': {type: 'image/png', body: await makePng(newtab, 600, '#3070d0')},
  });
  await enablePageImages(context, newtab);
  await seed(newtab, [{title: 'News', url: 'https://news.example/'}]);
  await expect(tile(newtab, 'News').locator('.tile__thumbnail')).toBeVisible();

  const dialog = await openSettings(newtab, 'Общие');
  const toggle = dialog.getByRole('switch', {name: 'Картинка со страницы'});
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await newtab.keyboard.press('Escape');

  await expect(tile(newtab, 'News').locator('.tile__thumbnail')).toHaveCount(0);
  await expect(tile(newtab, 'News').locator('.site-icon')).toBeVisible();
});
