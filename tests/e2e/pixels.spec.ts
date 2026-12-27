import {expect, openSettings, seed, test, tile} from './fixtures';

for (const iconStyle of ['plate', 'fill', 'smart']) {
  test(`tiles, icons and folder cells sit on whole pixels, ${iconStyle}`, async ({newtab}) => {
    await seed(newtab, [
      {title: 'Example', url: 'https://example.com/'},
      {title: 'A longer name', url: 'https://second.example/'},
      {title: 'Folder', children: [
        {title: 'Inside', url: 'https://inside.example/'},
        {title: 'Nested', children: [{title: 'Deep', url: 'https://deep.example/'}]},
      ]},
    ]);
    for (const titlePosition of ['top-outside', 'bottom-inside']) {
      await newtab.evaluate((settings) => {
        localStorage.removeItem('settings-cache');
        return chrome.storage.sync.set({settings});
      }, {iconStyle, titlePosition, columns: 7, iconScale: 63, showTitleIcons: true, subfolderStyle: 'contents', verticalCenter: true});
      await newtab.reload();
      await expect(tile(newtab, 'Example')).toBeVisible();
      for (const [width, height] of [[1440, 900], [1367, 901], [801, 903], [420, 900]]) {
        await newtab.setViewportSize({width, height});
        await expect.poll(() => newtab.evaluate(() => {
          const selector = '.app, .bookmark-grid, .tile__card, .tile__title, .tile__title-text, .preview-cell, .site-icon, '
            + '.site-icon__image, .site-icon-smart, .site-icon-smart__image, .site-icon-smart__plate, .action-tile__icon';
          return [...document.querySelectorAll(selector)].flatMap((el) => {
            const box = el.getBoundingClientRect();
            const sides = [box.left, box.top, box.width, box.height];
            return sides.some((side) => Math.abs(side - Math.round(side)) > 0.02) ? [`${el.getAttribute('class')} ${sides}`] : [];
          });
        }), {message: `${titlePosition}, ${width}×${height}`}).toEqual([]);
      }
    }
  });
}

test('the services menu fits a narrow window and sits on whole pixels', async ({newtab}) => {
  for (const width of [320, 360, 361, 362, 420, 560, 561, 1366]) {
    await newtab.setViewportSize({width, height: 700});
    await newtab.reload();
    await newtab.getByRole('button', {name: 'Сервисы'}).click();
    const menu = newtab.getByRole('navigation', {name: 'Сервисы'});
    await expect(menu.getByRole('link').first()).toBeVisible();
    expect(await menu.evaluate((el) => [el, ...el.querySelectorAll('a')].flatMap((item) => {
      const box = item.getBoundingClientRect();
      const whole = [box.left, box.top, box.width, box.height].every((side) => Math.abs(side - Math.round(side)) <= 0.02);
      return whole && box.left >= 8 && box.right <= innerWidth ? [] : [`${item.className} ${box.left} ${box.right} ${box.top} ${box.height}`];
    })), `${width}`).toEqual([]);
  }
});

test('the settings window sits on whole pixels, its spacing and heights are multiples of 4', async ({newtab}) => {
  const dialog = await openSettings(newtab);
  for (const [width, height] of [[1440, 900], [1367, 901], [801, 851]]) {
    await newtab.setViewportSize({width, height});
    for (const name of ['Общие', 'Вид', 'Копии', 'Расширенные', 'О программе']) {
      const tab = dialog.getByRole('tab', {name});
      await tab.click();
      expect(await tab.locator('.settings-tabs__label').evaluate((el) => el.scrollWidth <= el.clientWidth), `${name}, ${width}`).toBe(true);
      await expect.poll(() => dialog.evaluate((root) => {
        const whole = (value: number) => Math.abs(value - Math.round(value)) <= 0.02;
        const selector = '.settings-tabs__tab, .setting-row, .setting-row__text, .setting-row__hint, .setting-row__control, .button, '
          + '.input, .switch, .tool-button, .theme-card, .theme-card__tile, .modal__footer';
        return [root, ...root.querySelectorAll(selector)].flatMap((el) => {
          const box = el.getBoundingClientRect();
          if (!box.width) return [];
          const control = el.matches('.button, .input, .switch, .tool-button, .theme-card');
          const fine = [box.left, box.top, box.width, box.height].every(whole) && (!control || box.height % 4 === 0);
          return fine ? [] : [`${el.getAttribute('class')} ${[box.left, box.top, box.width, box.height]}`];
        });
      }), {message: `${name}, ${width}×${height}`}).toEqual([]);
    }
  }
});
