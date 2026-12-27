import {cpSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {type BrowserContext, chromium, type Locator, type Page, test as base} from '@playwright/test';

export const EXTENSION_PATH = resolve(import.meta.dirname, '../../dist');

export interface SeedItem {
  title: string;
  url?: string;
  children?: SeedItem[];
}

/** A copy of the build in a temporary folder — its manifest can be changed */
function copyBuild(): string {
  const path = mkdtempSync(join(tmpdir(), 'speeddial-'));
  cpSync(EXTENSION_PATH, path, {recursive: true});
  return path;
}

export function patchManifest(buildPath: string, patch: (manifest: Record<string, unknown>) => void): void {
  const manifestPath = join(buildPath, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  patch(manifest);
  writeFileSync(manifestPath, JSON.stringify(manifest));
}

let hostAccessBuild: string | null = null;

/**
 * A copy of the build with site access in the manifest: the browser grants it to an unpacked
 * extension on install. Needed for page screenshots — a permission prompt can't be clicked in a test
 */
function getHostAccessBuild(): string {
  if (!hostAccessBuild) {
    hostAccessBuild = copyBuild();
    patchManifest(hostAccessBuild, (manifest) => {
      manifest.host_permissions = ['<all_urls>'];
    });
  }
  return hostAccessBuild;
}

interface WorkerFixtures {
  pageServer: string;
}

interface Fixtures {
  /** Site access granted up front (via the manifest) */
  hostAccess: boolean;
  /** A separate copy of the build for the test — if the test changes its files */
  isolatedBuild: boolean;
  /** Browser language; the tests are written for the Russian interface */
  browserLocale: string;
  /** Optional permissions granted up front: moved to "permissions" in a copy of the manifest */
  grantedPermissions: string[];
  extensionPath: string;
  context: BrowserContext;
  extensionId: string;
  newtab: Page;
}

// Each test gets a clean Chromium profile with the extension loaded from dist/
export const test = base.extend<Fixtures, WorkerFixtures>({
  // eslint-disable-next-line no-empty-pattern
  pageServer: [async ({}, use) => {
    const server = createServer((request, response) => {
      const background = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('bg') ?? '00a0e0';
      response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      response.end(`<body style="margin:0;background:#${background.replace(/[^0-9a-f]/gi, '')}"><h1>Shot</h1></body>`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await new Promise((resolve) => server.close(resolve));
  }, {scope: 'worker'}],

  hostAccess: [false, {option: true}],
  isolatedBuild: [false, {option: true}],
  browserLocale: ['ru-RU', {option: true}],
  grantedPermissions: [[], {option: true}],

  extensionPath: async ({hostAccess, isolatedBuild, grantedPermissions}, use) => {
    if (grantedPermissions.length > 0) {
      const path = copyBuild();
      patchManifest(path, (manifest) => {
        manifest.permissions = [...(manifest.permissions as string[]), ...grantedPermissions];
      });
      await use(path);
      return;
    }
    await use(isolatedBuild ? copyBuild() : hostAccess ? getHostAccessBuild() : EXTENSION_PATH);
  },

  context: async ({extensionPath, browserLocale}, use) => {
    const context = await chromium.launchPersistentContext('', {
      // E2E_CHANNEL=msedge runs the tests in the installed Edge
      channel: process.env.E2E_CHANNEL ?? 'chromium',
      // "System default" gives this locale's language
      locale: browserLocale,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        // The browser's own names (e.g. of the bookmarks bar) in the same language
        `--lang=${browserLocale}`,
      ],
    });
    await use(context);
    await context.close();
  },

  extensionId: async ({context}, use) => {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    await use(new URL(worker.url()).host);
  },

  newtab: async ({context, extensionId}, use) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/newtab.html`);
    await use(page);
  },
});

export const {expect} = test;

/** Picks an option of one of our dropdowns by its value or its visible name */
export async function choose(field: Locator, option: string): Promise<void> {
  await field.click();
  const list = field.page().getByRole('listbox');
  await list.locator(`[role="option"][data-value="${option}"]`)
    .or(list.getByRole('option', {name: option, exact: true}))
    .first()
    .click();
}

export async function pickColor(field: Locator, hex: string): Promise<void> {
  await field.click();
  const code = field.page().locator('.color-picker:popover-open').getByLabel('Код цвета');
  await code.fill(hex);
  await code.press('Enter');
}

/** Creates bookmarks via the API; by default — in the bookmarks bar */
export async function seed(page: Page, items: SeedItem[], parentId = '1'): Promise<void> {
  await page.evaluate(async ({items, parentId}) => {
    async function create(list: SeedItem[], parent: string) {
      for (const {title, url, children} of list) {
        const node = await chrome.bookmarks.create({parentId: parent, title, url});
        if (children) await create(children, node.id);
      }
    }
    await create(items, parentId);
  }, {items, parentId});
}

/** Direct access to the bookmarks API for assertions */
export function getChildren(page: Page, folderId: string) {
  return page.evaluate((id) => chrome.bookmarks.getChildren(id), folderId);
}

export function tile(page: Page, title: string) {
  return page.locator('[data-bookmark-id]', {has: page.getByText(title, {exact: true})});
}

/** Waits for tiles to finish the reorder animation: until then their on-screen position is intermediate */
export async function waitForTileAnimations(page: Page) {
  // An animation cut short by the next reorder is cancelled — it counts as finished too
  await page.locator('.bookmark-grid').evaluate((grid) =>
    Promise.all(grid.getAnimations({subtree: true}).map((animation) => animation.finished.catch(() => undefined))));
}

/**
 * Drops the dragged tile at x, y. A real browser sends dragover continuously, while Playwright does so
 * only on mouse moves and cancels the drop without a fresh dragover, so the mouse is wiggled before releasing
 */
export async function dropAt(page: Page, x: number, y: number) {
  for (const dx of [2, 1, 0]) {
    await page.mouse.move(x + dx, y);
    await page.waitForTimeout(100);
  }
  await page.mouse.up();
}

/** Opens the settings dialog on the given tab */
export async function openSettings(page: Page, tab: 'Вид' | 'Общие' | 'Копии' | 'Расширенные' | 'О программе' = 'Вид') {
  await page.getByRole('button', {name: 'Настройки'}).click();
  const dialog = page.getByRole('dialog', {name: 'Настройки'});
  await dialog.getByRole('tab', {name: tab}).click();
  return dialog;
}

/** A PNG of the given size with a solid fill (or only a circle in the centre — with transparent corners) */
export async function makePng(page: Page, size: number, color: string, shape: 'square' | 'circle' = 'square') {
  const bytes = await page.evaluate(async ({size, color, shape}) => {
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext('2d')!;
    context.fillStyle = color;
    if (shape === 'square') {
      context.fillRect(0, 0, size, size);
    } else {
      context.arc(size / 2, size / 2, size / 3, 0, Math.PI * 2);
      context.fill();
    }
    const blob = await canvas.convertToBlob({type: 'image/png'});
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, {size, color, shape});
  return Buffer.from(bytes);
}

/** An .ico with a single PNG image (that's how large favicon versions are stored) */
export function makeIco(png: Buffer, size: number): Buffer {
  const header = Buffer.alloc(6 + 16);
  header.writeUInt16LE(1, 2); // Type: icon
  header.writeUInt16LE(1, 4); // One image
  header.writeUInt8(size >= 256 ? 0 : size, 6); // Width (0 = 256)
  header.writeUInt8(size >= 256 ? 0 : size, 7); // Height
  header.writeUInt16LE(1, 10); // Planes
  header.writeUInt16LE(32, 12); // Bits per pixel
  header.writeUInt32LE(png.length, 14); // Data size
  header.writeUInt32LE(22, 18); // Data offset
  return Buffer.concat([header, png]);
}

/** After choosing or pasting an image the crop dialog opens: keep the whole image, as before cropping existed */
export async function keepWholeImage(page: Page) {
  await page.getByRole('dialog', {name: 'Выберите область'}).getByRole('button', {name: 'Вся картинка'}).click();
}

/** Imitates granted site access: the permission prompt is browser UI and can't be clicked in a test */
export async function grantPermissions(context: BrowserContext) {
  await context.addInitScript(() => {
    Object.defineProperty(chrome.permissions, 'contains', {value: async () => true});
    Object.defineProperty(chrome.permissions, 'request', {value: async () => true});
  });
}
