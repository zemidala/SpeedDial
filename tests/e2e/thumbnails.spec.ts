import type {Page} from '@playwright/test';
import {expect, keepWholeImage, makePng, openSettings, seed, test, tile, choose} from './fixtures';

test.use({hostAccess: true});
// Screenshots need real windows to be drawn; with many browsers running in parallel one sometimes isn't ready in time
test.describe.configure({retries: 2});

test.beforeEach(async ({newtab, pageServer}) => {
  await seed(newtab, [
    {title: 'Shot', url: pageServer},
    {title: 'Папка', children: [{title: 'Inner', url: `${pageServer}inner`}]},
  ]);
  await expect(tile(newtab, 'Shot')).toBeVisible();
});

const thumbnailOf = (page: Page, title: string) => tile(page, title).locator('.tile__thumbnail');

interface Stored {
  source: string;
  updatedAt?: number;
  color: number[];
}

const idOf = async (page: Page, title: string) => (await tile(page, title).getAttribute('data-bookmark-id'))!;

function putThumbnail(page: Page, id: string, color: string, source: string, updatedAt?: number) {
  return page.evaluate(async ({id, color, source, updatedAt}) => {
    const canvas = new OffscreenCanvas(800, 500);
    const context = canvas.getContext('2d')!;
    context.fillStyle = color;
    context.fillRect(0, 0, 800, 500);
    const blob = await canvas.convertToBlob({type: 'image/jpeg'});
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('speeddial');
      request.onsuccess = () => {
        const transaction = request.result.transaction('thumbnails', 'readwrite');
        transaction.objectStore('thumbnails').put({blob, source, ...(updatedAt === undefined ? {} : {updatedAt})}, id);
        transaction.oncomplete = () => {
          request.result.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
      };
    });
    await chrome.runtime.sendMessage({type: 'thumbnails-changed', ids: [id]}).catch(() => undefined);
  }, {id, color, source, updatedAt});
}

function storedThumbnail(page: Page, id: string): Promise<Stored | null> {
  return page.evaluate(async (id) => {
    const stored = await new Promise<{blob: Blob; source: string; updatedAt?: number} | undefined>((resolve) => {
      const request = indexedDB.open('speeddial');
      request.onsuccess = () => {
        const get = request.result.transaction('thumbnails').objectStore('thumbnails').get(id);
        get.onsuccess = () => {
          request.result.close();
          resolve(get.result);
        };
      };
    });
    if (!stored) return null;
    const bitmap = await createImageBitmap(stored.blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const pixel = context.getImageData(bitmap.width - 1, bitmap.height - 1, 1, 1).data;
    return {source: stored.source, updatedAt: stored.updatedAt, color: [...pixel.slice(0, 3)]};
  }, id);
}

/** The bookmark's "Icon…" dialog from the context menu */
async function openIconDialog(page: Page, title: string) {
  await tile(page, title).click({button: 'right'});
  await page.getByRole('menuitem', {name: 'Значок…'}).click();
  return page.getByRole('dialog', {name: `Значок «${title}»`});
}

async function chooseImage(page: Page, title: string, color: string) {
  const dialog = await openIconDialog(page, title);
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', {name: 'Выбрать картинку…'}).click();
  await (await chooser).setFiles({name: 'logo.png', mimeType: 'image/png', buffer: await makePng(page, 300, color)});
  await keepWholeImage(page);
  await expect(dialog.getByRole('status')).toHaveText('Картинка обновлена');
  return dialog;
}

test('page screenshot from the "Icon" dialog and removing the thumbnail', async ({newtab}) => {
  const dialog = await openIconDialog(newtab, 'Shot');
  await dialog.getByRole('button', {name: 'Сделать снимок страницы'}).click();
  // While it's being taken, the preview says so and the buttons wait
  await expect(dialog.getByRole('status').filter({hasText: 'Делается снимок страницы…'})).toBeVisible();
  await expect(dialog.getByRole('button', {name: 'Обновить иконку сайта'})).toBeDisabled();

  // The preview in the dialog and the tile update when the screenshot is ready
  await expect(dialog.getByRole('img', {name: 'Текущая картинка'})).toBeVisible({timeout: 20_000});
  await expect(dialog.getByRole('status')).toHaveText('Снимок страницы готов');
  // A part of the screenshot can be chosen right away; the whole one is kept
  await keepWholeImage(newtab);
  // The screenshot window was in front; focus is back in the window with the new tab
  expect(await newtab.evaluate(async () => (await chrome.windows.getLastFocused()).id))
    .toBe(await newtab.evaluate(async () => (await chrome.windows.getCurrent()).id));
  const thumbnail = thumbnailOf(newtab, 'Shot');
  await expect(thumbnail).toHaveAttribute('src', /^blob:/);
  // The screenshot colour is the stub page's background
  const color = await thumbnail.evaluate(async (img: HTMLImageElement) => {
    const canvas = new OffscreenCanvas(1, 1);
    const context = canvas.getContext('2d')!;
    context.drawImage(img, img.naturalWidth - 1, img.naturalHeight - 1, 1, 1, 0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  });
  expect(color[2]).toBeGreaterThan(180); // Blue channel of #00a0e0

  await dialog.getByRole('button', {name: 'Убрать картинку'}).click();
  await expect(thumbnail).toHaveCount(0);
  await dialog.getByRole('button', {name: 'Готово'}).click();
});

test('thumbnail refresh button with subfolders', async ({newtab}) => {
  const dialog = await openSettings(newtab, 'Общие');
  await dialog.getByLabel('Задержка перед снимком').fill('0');
  await dialog.getByLabel('Включая подпапки').check();
  await dialog.getByRole('button', {name: 'Готово'}).click();

  await newtab.getByRole('button', {name: 'Обновить миниатюры'}).click();
  await expect(thumbnailOf(newtab, 'Shot')).toBeVisible({timeout: 30_000});

  await tile(newtab, 'Папка').click();
  await expect(thumbnailOf(newtab, 'Inner')).toBeVisible({timeout: 30_000});
});

test('creating thumbnails stops on a second press', async ({newtab}) => {
  test.setTimeout(60_000);
  // A long delay before the screenshot — enough time to stop while the first page's window is open
  const settings = await openSettings(newtab, 'Общие');
  await settings.getByLabel('Задержка перед снимком').fill('6');
  await settings.getByLabel('Включая подпапки').check();
  await settings.getByRole('button', {name: 'Готово'}).click();

  await newtab.getByRole('button', {name: 'Обновить миниатюры'}).click();
  const stop = newtab.getByRole('button', {name: 'Остановить создание миниатюр'});
  await expect(stop).toHaveText('0/2');

  // A tab opened mid-capture also offers to stop it. Wait for the screenshot window: capturing is under way
  await expect.poll(() => newtab.evaluate(async () => (await chrome.windows.getAll()).length)).toBe(2);
  await newtab.reload();
  await expect(stop).toHaveText('0/2');

  // Declined to stop — capturing continues
  await stop.click();
  await newtab.getByRole('dialog', {name: 'Остановить создание миниатюр?'}).getByRole('button', {name: 'Отмена'}).click();
  await expect(stop).toBeVisible();

  await stop.click();
  await newtab.getByRole('dialog', {name: 'Остановить создание миниатюр?'}).getByRole('button', {name: 'Остановить'}).click();
  await expect(newtab.getByRole('button', {name: 'Обновить миниатюры'})).toBeVisible();

  // The screenshot window closed right away, and after the delay no thumbnails appeared
  await expect.poll(() => newtab.evaluate(async () => (await chrome.windows.getAll()).length)).toBe(1);
  await newtab.waitForTimeout(8000);
  await expect(thumbnailOf(newtab, 'Shot')).toHaveCount(0);
  await expect(newtab.getByRole('button', {name: 'Обновить миниатюры'})).toBeVisible();
});

test('screenshot when creating a bookmark', async ({newtab, pageServer}) => {
  const dialog = await openSettings(newtab, 'Общие');
  await dialog.getByLabel('Снимок страницы при создании закладки').check();
  await dialog.getByRole('button', {name: 'Готово'}).click();

  await newtab.getByRole('button', {name: 'Добавить закладку'}).click();
  const form = newtab.getByRole('dialog', {name: 'Новая закладка'});
  await form.getByLabel('Название').fill('Новая');
  await form.getByLabel('Адрес').fill(`${pageServer}new`);
  await form.getByRole('button', {name: 'Создать'}).click();

  await expect(thumbnailOf(newtab, 'Новая')).toBeVisible({timeout: 20_000});
});

test('custom image instead of a screenshot; clearing thumbnails', async ({newtab}) => {
  const iconDialog = await chooseImage(newtab, 'Shot', '#ff8800');
  await iconDialog.getByRole('button', {name: 'Готово'}).click();
  await expect(thumbnailOf(newtab, 'Shot')).toBeVisible();

  const dialog = await openSettings(newtab, 'Расширенные');
  await dialog.getByRole('button', {name: 'Очистить'}).first().click();
  await newtab.getByRole('dialog', {name: 'Очистить миниатюры?'}).getByRole('button', {name: 'Очистить'}).click();
  await expect(dialog.getByRole('status')).toHaveText('Миниатюры удалены');
  await expect(thumbnailOf(newtab, 'Shot')).toHaveCount(0);
});

test('undoing a deletion brings back thumbnails too', async ({newtab}) => {
  await tile(newtab, 'Папка').click();
  const iconDialog = await chooseImage(newtab, 'Inner', '#ff00ff');
  await iconDialog.getByRole('button', {name: 'Готово'}).click();
  // The bar's name depends on the browser: "Панель закладок" in Chrome, "Панель избранного" in Edge
  const [bar] = await newtab.evaluate(() => chrome.bookmarks.get('1'));
  await newtab.getByRole('navigation', {name: 'Путь к папке'}).getByRole('button', {name: bar.title}).click();

  await tile(newtab, 'Папка').click({button: 'right'});
  await newtab.getByRole('menuitem', {name: 'Удалить', exact: true}).click();
  await expect(tile(newtab, 'Папка')).toHaveCount(0);
  await newtab.getByRole('button', {name: 'Отменить'}).click();

  await tile(newtab, 'Папка').click();
  await expect(thumbnailOf(newtab, 'Inner')).toBeVisible();
});

test('a thumbnail is removed together with its bookmark', async ({newtab}) => {
  const iconDialog = await chooseImage(newtab, 'Shot', '#00ff00');
  await iconDialog.getByRole('button', {name: 'Готово'}).click();
  const id = await tile(newtab, 'Shot').getAttribute('data-bookmark-id');
  await expect(thumbnailOf(newtab, 'Shot')).toBeVisible();

  await newtab.evaluate((id) => chrome.bookmarks.remove(id), id!);
  await expect.poll(() => newtab.evaluate((id) => new Promise((resolve) => {
    const request = indexedDB.open('speeddial');
    request.onsuccess = () => {
      const get = request.result.transaction('thumbnails').objectStore('thumbnails').get(id);
      get.onsuccess = () => resolve(get.result === undefined);
    };
  }), id!)).toBe(true);
});

test.describe('automatic thumbnails', () => {
  test.beforeEach(async ({context}) => {
    await context.route('https://auto.example/**', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0;background:#e02000"><h1 style="text-align:center">Auto page</h1></body>',
    }));
  });

  test('opening a bookmarked site makes its thumbnail', async ({context, newtab}) => {
    await seed(newtab, [
      {title: 'Auto', url: 'https://auto.example/page'},
      {title: 'Copy', url: 'http://www.auto.example/page/'},
      {title: 'Other', url: 'https://auto.example/other'},
    ]);
    await expect(tile(newtab, 'Auto')).toBeVisible();

    const site = await context.newPage();
    await site.goto('https://auto.example/page#section');

    // Both bookmarks of the page get the screenshot; the tab isn't opened anywhere else
    await expect(thumbnailOf(newtab, 'Auto')).toBeVisible({timeout: 15_000});
    await expect(thumbnailOf(newtab, 'Copy')).toBeVisible();
    await expect(thumbnailOf(newtab, 'Other')).toHaveCount(0);
    expect(await newtab.evaluate(async () => (await chrome.windows.getAll()).length)).toBe(1);

    const color = await thumbnailOf(newtab, 'Auto').evaluate(async (img: HTMLImageElement) => {
      const canvas = new OffscreenCanvas(1, 1);
      const context = canvas.getContext('2d')!;
      context.drawImage(img, img.naturalWidth - 1, img.naturalHeight - 1, 1, 1, 0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    });
    expect(color[0]).toBeGreaterThan(180); // Red channel of #e02000
    // The usual thumbnail proportions whatever the window shape
    const ratio = await thumbnailOf(newtab, 'Auto').evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight);
    expect(ratio).toBeCloseTo(1.6, 1);
  });

  test('a blank page isn\'t saved and is tried again after a pause', async ({context, newtab}) => {
    let body = '';
    await context.route('https://slow.example/**', (route) => route.fulfill({
      contentType: 'text/html', body: `<body style="margin:0;background:#fff">${body}</body>`,
    }));
    await seed(newtab, [{title: 'Slow', url: 'https://slow.example/'}]);
    await expect(tile(newtab, 'Slow')).toBeVisible();
    const id = await idOf(newtab, 'Slow');
    const attempt = `autoCaptureAttempt:${id}`;

    const site = await context.newPage();
    await site.goto('https://slow.example/');
    await expect.poll(() => newtab.evaluate(async (key) => key in await chrome.storage.session.get(key), attempt), {timeout: 15_000}).toBe(true);
    expect(await storedThumbnail(newtab, id)).toBeNull();

    body = '<h1 style="text-align:center">Ready now</h1>';
    const lastTry = (minutes: number) => newtab.evaluate(
      ({key, minutes}) => chrome.storage.session.set({[key]: Date.now() - minutes * 60 * 1000}), {key: attempt, minutes});
    await lastTry(9);
    await site.reload();
    await site.waitForTimeout(3000);
    expect(await storedThumbnail(newtab, id)).toBeNull();

    await lastTry(11);
    await site.reload();
    await expect.poll(async () => (await storedThumbnail(newtab, id))?.source, {timeout: 15_000}).toBe('capture');
  });

  test('a blank screenshot saved earlier is replaced; a page picture and an own image aren\'t', async ({context, newtab}) => {
    await seed(newtab, [
      {title: 'Blank', url: 'https://auto.example/blank'},
      {title: 'Cover', url: 'https://auto.example/cover'},
      {title: 'Mine', url: 'https://auto.example/mine'},
    ]);
    await expect(tile(newtab, 'Mine')).toBeVisible();
    const [blank, cover, mine] = [await idOf(newtab, 'Blank'), await idOf(newtab, 'Cover'), await idOf(newtab, 'Mine')];
    await putThumbnail(newtab, blank, '#ffffff', 'capture', Date.now());
    await putThumbnail(newtab, cover, '#0000ff', 'page', 1000);
    await putThumbnail(newtab, mine, '#ffffff', 'custom', 1000);

    const site = await context.newPage();
    for (const path of ['mine', 'cover']) {
      await site.goto(`https://auto.example/${path}`);
      await site.waitForTimeout(2500);
    }
    await site.goto('https://auto.example/blank');
    await expect.poll(async () => (await storedThumbnail(newtab, blank))?.color[1], {timeout: 15_000}).toBeLessThan(80);
    expect(await storedThumbnail(newtab, cover)).toMatchObject({source: 'page', updatedAt: 1000});
    expect(await storedThumbnail(newtab, mine)).toMatchObject({source: 'custom', updatedAt: 1000});
  });

  test('with refreshing on, an old page picture gives way to a screenshot', async ({context, newtab}) => {
    await newtab.evaluate(() => chrome.storage.sync.set({settings: {autoCapture: 'stale'}}));
    await newtab.reload();
    await seed(newtab, [
      {title: 'Old', url: 'https://auto.example/old'},
      {title: 'Fresh', url: 'https://auto.example/fresh'},
    ]);
    await expect(tile(newtab, 'Fresh')).toBeVisible();
    const [old, fresh] = [await idOf(newtab, 'Old'), await idOf(newtab, 'Fresh')];
    const day = 24 * 60 * 60 * 1000;
    await putThumbnail(newtab, old, '#0000ff', 'page', Date.now() - 8 * day);
    await putThumbnail(newtab, fresh, '#0000ff', 'page', Date.now() - day);

    const site = await context.newPage();
    await site.goto('https://auto.example/fresh');
    await site.waitForTimeout(2500);
    await site.goto('https://auto.example/old');
    await expect.poll(async () => (await storedThumbnail(newtab, old))?.source, {timeout: 15_000}).toBe('capture');
    expect((await storedThumbnail(newtab, fresh))?.source).toBe('page');
  });

  test('a custom image is kept; nothing happens when turned off', async ({context, newtab}) => {
    await seed(newtab, [
      {title: 'Auto', url: 'https://auto.example/'},
      {title: 'Off', url: 'https://auto.example/off'},
    ]);
    const iconDialog = await chooseImage(newtab, 'Auto', '#00ff00');
    await iconDialog.getByRole('button', {name: 'Готово'}).click();
    const custom = await thumbnailOf(newtab, 'Auto').getAttribute('src');

    const dialog = await openSettings(newtab, 'Общие');
    await choose(dialog.getByLabel('Автоматические миниатюры'), 'Выключены');
    await dialog.getByRole('button', {name: 'Готово'}).click();

    const site = await context.newPage();
    await site.goto('https://auto.example/');
    await site.goto('https://auto.example/off');
    await site.waitForTimeout(3000);
    await expect(thumbnailOf(newtab, 'Auto')).toHaveAttribute('src', custom!);
    await expect(thumbnailOf(newtab, 'Off')).toHaveCount(0);
  });
});

test('a tile with a thumbnail never flashes its icon', async ({context, newtab}) => {
  await putThumbnail(newtab, await idOf(newtab, 'Shot'), '#0000ff', 'capture', 1000);
  const next = await context.newPage();
  await next.addInitScript(() => {
    new MutationObserver((changes) => {
      for (const {addedNodes} of changes) {
        for (const node of addedNodes) {
          if (!(node instanceof Element)) continue;
          for (const icon of [node, ...node.querySelectorAll('*')]) {
            if (icon.matches('.tile[href] .tile__visual .site-icon')) document.documentElement.dataset.flashed = 'yes';
          }
        }
      }
    }).observe(document, {childList: true, subtree: true});
  });
  await next.goto(newtab.url());
  await expect(thumbnailOf(next, 'Shot')).toBeVisible();
  expect(await next.evaluate(() => document.documentElement.dataset.flashed)).toBeUndefined();
});

test('a storage that never answers doesn\'t leave the tiles empty', async ({context, newtab}) => {
  await newtab.evaluate(() => chrome.storage.sync.set({settings: {siteIcons: true}}));
  const next = await context.newPage();
  await next.addInitScript(() => {
    IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest;
  });
  await next.goto(newtab.url());
  await expect(tile(next, 'Shot').locator('.site-icon')).toHaveClass(/site-icon--letter/);
});

test('the refresh button leaves the user\'s own images alone', async ({newtab, pageServer}) => {
  await newtab.evaluate((url) => chrome.bookmarks.create({parentId: '1', title: 'Mine', url}), `${pageServer}mine`);
  const mine = await idOf(newtab, 'Mine');
  await putThumbnail(newtab, mine, '#00ff00', 'custom', 1000);

  await newtab.getByRole('button', {name: 'Обновить миниатюры'}).click();
  await expect(thumbnailOf(newtab, 'Shot')).toBeVisible({timeout: 30_000});
  await expect(newtab.getByRole('button', {name: 'Обновить миниатюры'})).toBeVisible({timeout: 30_000});
  expect(await storedThumbnail(newtab, mine)).toMatchObject({source: 'custom', updatedAt: 1000});
});

test('a page that comes out blank keeps the previous picture', async ({context, newtab}) => {
  await context.route('https://blank.example/**', (route) => route.fulfill({
    contentType: 'text/html', body: '<body style="margin:0;background:#fff"></body>',
  }));
  await newtab.evaluate(() => chrome.bookmarks.create({parentId: '1', title: 'Blank', url: 'https://blank.example/'}));
  const id = await idOf(newtab, 'Blank');
  await putThumbnail(newtab, id, '#0000ff', 'capture', 1000);

  const dialog = await openIconDialog(newtab, 'Blank');
  await dialog.getByRole('button', {name: 'Сделать снимок страницы'}).click();
  await expect(dialog.getByRole('alert')).toHaveText('Снимок сделать не удалось: страница не открылась или осталась пустой', {timeout: 30_000});
  expect(await storedThumbnail(newtab, id)).toMatchObject({source: 'capture', updatedAt: 1000});
});

test('a failed screenshot asked for in another tab doesn\'t end this one', async ({newtab}) => {
  const settings = await openSettings(newtab, 'Общие');
  await settings.getByLabel('Задержка перед снимком').fill('3');
  await settings.getByRole('button', {name: 'Готово'}).click();
  const id = await idOf(newtab, 'Shot');

  const dialog = await openIconDialog(newtab, 'Shot');
  await dialog.getByRole('button', {name: 'Сделать снимок страницы'}).click();
  await expect.poll(() => newtab.evaluate(async () => (await chrome.windows.getAll()).length)).toBe(2);
  const other = await newtab.context().newPage();
  await other.goto(newtab.url());
  await other.evaluate((id) => chrome.runtime.sendMessage({type: 'capture-result', id, outcome: 'failed', request: 'other'}).catch(() => undefined), id);
  await other.close();
  await newtab.waitForTimeout(300);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect.poll(async () => (await storedThumbnail(newtab, id))?.source, {timeout: 30_000}).toBe('capture');
  await expect(newtab.getByRole('dialog')).toHaveCount(2);
});

test('a thumbnail that can\'t be read is replaced only by a screenshot asked for in the dialog', async ({context, newtab}) => {
  const id = await idOf(newtab, 'Shot');
  await putThumbnail(newtab, id, '#00ff00', 'custom', 1000);
  await context.serviceWorkers()[0].evaluate((id) => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, key) {
      return this.name === 'thumbnails' && key === id ? this.add({}, id) : get.call(this, key);
    };
  }, id);

  await newtab.evaluate(({id, url}) => chrome.runtime.sendMessage({type: 'capture-thumbnails', items: [{id, url}], keepCustom: true})
    .catch(() => undefined), {id, url: (await newtab.evaluate((id) => chrome.bookmarks.get(id), id))[0].url});
  await newtab.waitForTimeout(3000);
  expect(await storedThumbnail(newtab, id)).toMatchObject({source: 'custom', updatedAt: 1000});

  const dialog = await openIconDialog(newtab, 'Shot');
  await dialog.getByRole('button', {name: 'Сделать снимок страницы'}).click();
  await expect.poll(async () => (await storedThumbnail(newtab, id))?.source, {timeout: 30_000}).toBe('capture');
});

test('an own image set while the folder is being captured stays', async ({newtab}) => {
  const settings = await openSettings(newtab, 'Общие');
  await settings.getByLabel('Задержка перед снимком').fill('3');
  await settings.getByRole('button', {name: 'Готово'}).click();
  const id = await idOf(newtab, 'Shot');

  await newtab.getByRole('button', {name: 'Обновить миниатюры'}).click();
  await expect.poll(() => newtab.evaluate(async () => (await chrome.windows.getAll()).length)).toBe(2);
  await putThumbnail(newtab, id, '#00ff00', 'custom', 1000);
  await expect(newtab.getByRole('button', {name: 'Обновить миниатюры'})).toBeVisible({timeout: 30_000});
  expect(await storedThumbnail(newtab, id)).toMatchObject({source: 'custom', updatedAt: 1000});
});

test('an address changed while the screenshot was being taken: it isn\'t saved', async ({newtab, pageServer}) => {
  const settings = await openSettings(newtab, 'Общие');
  await settings.getByLabel('Задержка перед снимком').fill('3');
  await settings.getByRole('button', {name: 'Готово'}).click();
  const id = await idOf(newtab, 'Shot');

  await newtab.getByRole('button', {name: 'Обновить миниатюры'}).click();
  await expect.poll(() => newtab.evaluate(async () => (await chrome.windows.getAll()).length)).toBe(2);
  await newtab.evaluate(({id, url}) => chrome.bookmarks.update(id, {url}), {id, url: `${pageServer}elsewhere`});
  await expect(newtab.getByRole('button', {name: 'Обновить миниатюры'})).toBeVisible({timeout: 30_000});
  expect(await storedThumbnail(newtab, id)).toBeNull();
});

test('the "Icon" dialog says where the picture is from and when it was made', async ({newtab}) => {
  const id = await idOf(newtab, 'Shot');
  await putThumbnail(newtab, id, '#0000ff', 'capture', new Date(2025, 11, 12, 12).getTime());
  await newtab.reload();
  const dialog = await openIconDialog(newtab, 'Shot');
  await expect(dialog.getByText('Снимок страницы, 12 декабря 2025 г.', {exact: true})).toBeVisible();

  await putThumbnail(newtab, id, '#0000ff', 'page');
  await newtab.reload();
  await expect((await openIconDialog(newtab, 'Shot')).getByText('Картинка со страницы', {exact: true})).toBeVisible();
});

test('undoing a deletion keeps the date of the thumbnail', async ({newtab}) => {
  await putThumbnail(newtab, await idOf(newtab, 'Shot'), '#0000ff', 'capture', 1000);
  await tile(newtab, 'Shot').click({button: 'right'});
  await newtab.getByRole('menuitem', {name: 'Удалить', exact: true}).click();
  await expect(tile(newtab, 'Shot')).toHaveCount(0);
  await newtab.getByRole('button', {name: 'Отменить'}).click();
  await expect(thumbnailOf(newtab, 'Shot')).toBeVisible();
  expect(await storedThumbnail(newtab, await idOf(newtab, 'Shot'))).toMatchObject({source: 'capture', updatedAt: 1000});
});
