import type {Locator, Page} from '@playwright/test';
import {expect, openSettings, seed, test, tile} from './fixtures';

const useSettings = async (page: Page, settings: Record<string, unknown>) => {
  await page.evaluate((settings) => {
    localStorage.removeItem('settings-cache');
    return chrome.storage.sync.set({settings});
  }, settings);
  await page.reload();
};

test('the welcome page scrolls in a low window', async ({context, extensionId}) => {
  const page = await context.newPage();
  await page.setViewportSize({width: 800, height: 400});
  await page.goto(`chrome-extension://${extensionId}/welcome.html`);
  const support = page.locator('.welcome__support .button');
  await expect(support).toBeAttached();
  await page.mouse.move(400, 200);
  await page.mouse.wheel(0, 3000);
  await expect(support).toBeInViewport({ratio: 1});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

const contrast = (locator: Locator, background: string) => locator.evaluate((el, background) => {
  const context = new OffscreenCanvas(1, 1).getContext('2d')!;
  const luminance = (color: string) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].map((value) => {
      const share = value / 255;
      return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(getComputedStyle(el).color), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}, background);

for (const [theme, backgroundColor] of [['light', '#1f2933'], ['dark', '#f3e9d2'], ['light', '#808080'], ['dark', '#808080']]) {
  test(`names on the page's own colour are readable: ${theme}, ${backgroundColor}`, async ({newtab}) => {
    await seed(newtab, [
      {title: 'Example', url: 'https://example.com/'},
      {title: 'Folder', children: []},
    ]);
    for (const titlePosition of ['top-outside', 'bottom-outside']) {
      await useSettings(newtab, {theme, background: 'color', backgroundColor, titlePosition});
      await expect(tile(newtab, 'Example')).toBeVisible();
      for (const name of ['Example', 'Folder']) {
        expect(await contrast(newtab.locator('.tile__title-text', {hasText: name}), backgroundColor), name).toBeGreaterThan(4.5);
      }
      const add = newtab.locator('.tile--action').last();
      expect(await contrast(add.locator('.tile__title'), backgroundColor), 'add').toBeGreaterThan(4.5);
      expect(await contrast(add.locator('.tile__card'), backgroundColor), 'plus').toBeGreaterThan(4.5);
    }
    await useSettings(newtab, {theme, background: 'color', backgroundColor, showBackTile: false, showAddTile: false});
    await tile(newtab, 'Folder').click();
    const empty = newtab.locator('.bookmark-grid__empty');
    await expect(empty).toBeVisible();
    expect(await contrast(empty, backgroundColor), 'empty').toBeGreaterThan(4.5);
  });
}

test('custom CSS still sets the colour of names on the page\'s own colour', async ({newtab}) => {
  await seed(newtab, [{title: 'Example', url: 'https://example.com/'}]);
  await useSettings(newtab, {background: 'color', backgroundColor: '#1f2933', titlePosition: 'top-outside', customCss: '.tile__title { color: rgb(1, 2, 3); }'});
  await expect(tile(newtab, 'Example').locator('.tile__title')).toHaveCSS('color', 'rgb(1, 2, 3)');
});

test('a link marked as broken, names inside and the hovered "Add" tile keep readable colours on the page\'s own colour', async ({newtab}) => {
  await seed(newtab, [{title: 'Example', url: 'https://example.com/'}]);
  await newtab.evaluate(async () => {
    const [{id}] = await chrome.bookmarks.search({url: 'https://example.com/'});
    await chrome.storage.local.set({[`brokenLinks:${id}`]: {checkedAt: Date.now(), reason: 'test'}});
  });
  const settings = {theme: 'light', background: 'color', backgroundColor: '#1f2933', tileColor: '#ffffff'};
  await useSettings(newtab, {...settings, titlePosition: 'top-outside'});
  await expect(newtab.locator('.tile--broken')).toBeVisible();
  expect(await contrast(tile(newtab, 'Example').locator('.tile__title-text'), '#1f2933')).toBeGreaterThan(4.5);
  const add = newtab.locator('.tile--action').last();
  await add.hover();
  expect(await contrast(add.locator('.tile__card'), '#ffffff')).toBeGreaterThan(4.5);
  for (const [tileColor, titlePosition] of [['#ffffff', 'bottom-inside'], ['#1f2933', 'bottom-inside'], ['#1f2933', 'top-inside']]) {
    await useSettings(newtab, {...settings, tileColor, titlePosition});
    await expect(newtab.locator('.tile--broken')).toBeVisible();
    expect(await contrast(tile(newtab, 'Example').locator('.tile__title-text'), tileColor), titlePosition).toBeGreaterThan(4.5);
  }
  await useSettings(newtab, {theme: 'light', background: 'url', backgroundUrl: 'https://picture.example/a.png', titlePosition: 'top-outside'});
  await expect(newtab.locator('body')).toHaveClass(/page--background-image/);
  await expect(tile(newtab, 'Example').locator('.tile__title-text')).toHaveCSS('color', 'rgb(255, 255, 255)');
});

test('in a narrow window the buttons of the settings stay inside their rows', async ({newtab}) => {
  for (const [width, fontSize] of [[420, 'm'], [500, 'm'], [561, 'm'], [561, 'xl'], [761, 'xl']] as const) {
    await newtab.setViewportSize({width, height: 800});
    await useSettings(newtab, {fontSize});
    const dialog = await openSettings(newtab);
    for (const name of ['Общие', 'Вид', 'Копии', 'Расширенные', 'О программе']) {
      await dialog.getByRole('tab', {name}).click();
      expect(await dialog.locator('.modal__body').evaluate((body) => [...body.querySelectorAll('.button')].flatMap((button) => {
        const box = button.getBoundingClientRect();
        const row = (button.closest('.setting-row') ?? body).getBoundingClientRect();
        return box.right > row.right + 0.5 || button.scrollWidth > button.clientWidth ? [`${button.textContent.trim()} ${box.right} of ${row.right}`] : [];
      })), `${name}, ${width}, ${fontSize}`).toEqual([]);
    }
  }
});

for (const browserLocale of ['ru-RU', 'en-US']) {
  test.describe(browserLocale, () => {
    test.use({browserLocale});
    test('the popup holds its buttons and numbers at every font size', async ({context, extensionId, newtab}) => {
      const popup = await context.newPage();
      for (const fontSize of ['xs', 's', 'm', 'l', 'xl']) {
        await newtab.evaluate((fontSize) => localStorage.setItem('settings-cache', JSON.stringify({settings: {fontSize}})), fontSize);
        await popup.goto(`chrome-extension://${extensionId}/popup.html`);
        await expect(popup.locator('.popup__updates')).toBeVisible();
        expect(await popup.evaluate(() => {
          const body = document.body.getBoundingClientRect();
          const outside = [...document.querySelectorAll('.button, .popup__stat')]
            .filter((el) => el.getBoundingClientRect().right > body.right - 15.5 || el.scrollWidth > el.clientWidth);
          const cut = [...document.querySelectorAll('.popup__stat dt')].filter((el) => el.scrollWidth > el.clientWidth);
          return [...outside, ...cut].map((el) => el.textContent.trim());
        }), fontSize).toEqual([]);
      }
    });
  });
}

test('with a white tint the item under the pointer stands out', async ({newtab}) => {
  await seed(newtab, [{title: 'Example', url: 'https://example.com/'}]);
  for (const lightDimming of [0, 15]) {
    await useSettings(newtab, {theme: 'light', themePreset: 'custom', customTint: '#ffffff', customAccent: '#6750a4', lightDimming});
    await tile(newtab, 'Example').click({button: 'right'});
    const item = newtab.getByRole('menuitem').first();
    await item.hover();
    const menu = await newtab.locator('.context-menu').evaluate((el) => getComputedStyle(el).backgroundColor);
    const hovered = await item.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(hovered).not.toBe('rgba(0, 0, 0, 0)');
    expect(hovered).not.toBe(menu);
    await newtab.keyboard.press('Escape');
  }
});
