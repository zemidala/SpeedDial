import {expect, openSettings, seed, test, tile, choose, pickColor} from './fixtures';

const LIGHT_SURFACE = 'rgb(255, 255, 255)';
const DARK_SURFACE = 'rgb(44, 48, 57)'; // #2c3039

test.beforeEach(async ({newtab}) => {
  // Exact colours are checked without softening the light theme
  await newtab.evaluate(() => chrome.storage.sync.set({settings: {lightDimming: 0}}));
  await newtab.reload();
  await seed(newtab, [
    {title: 'Example', url: 'https://example.com/'},
    {title: 'Папка', children: [{title: 'Внутри', url: 'https://inside.example/'}]},
  ]);
  await expect(tile(newtab, 'Example')).toBeVisible();
});

function surfaceColor(page: import('@playwright/test').Page) {
  return () => page.locator('.breadcrumbs').evaluate((el) => getComputedStyle(el).backgroundColor);
}

test('the default theme follows the system', async ({newtab}) => {
  await newtab.emulateMedia({colorScheme: 'dark'});
  await expect.poll(surfaceColor(newtab)).toBe(DARK_SURFACE);

  await newtab.emulateMedia({colorScheme: 'light'});
  await expect.poll(surfaceColor(newtab)).toBe(LIGHT_SURFACE);
});

test('switching the theme with the button and in the settings', async ({newtab}) => {
  await newtab.emulateMedia({colorScheme: 'light'});

  await newtab.getByRole('button', {name: 'Включить тёмную тему'}).click();
  await expect(newtab.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(surfaceColor(newtab)).toBe(DARK_SURFACE);

  await newtab.getByRole('button', {name: 'Включить светлую тему'}).click();
  await expect(newtab.locator('html')).toHaveAttribute('data-theme', 'light');

  // "System default" removes the explicit choice
  const dialog = await openSettings(newtab);
  await choose(dialog.getByLabel('Светлая или тёмная'), 'auto');
  await expect(newtab.locator('html')).not.toHaveAttribute('data-theme');
});

test('theme and custom CSS apply before the first paint, without a flash', async ({context, newtab}) => {
  await newtab.getByRole('button', {name: 'Включить тёмную тему'}).click();
  const dialog = await openSettings(newtab, 'Расширенные');
  await dialog.getByLabel('Пользовательский CSS').fill('.tile__title { letter-spacing: 3px; }');
  await expect(tile(newtab, 'Example').locator('.tile__title')).toHaveCSS('letter-spacing', '3px');

  // Record the state at the moment the parser reaches body — before the app starts
  await context.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      Object.assign(window, {
        atBody: {
          theme: document.documentElement.dataset.theme ?? null,
          css: document.getElementById('custom-css')?.textContent ?? null,
        },
      });
      observer.disconnect();
    }).observe(document, {childList: true, subtree: true});
  });
  await newtab.reload();

  expect(await newtab.evaluate(() => (window as unknown as {atBody: unknown}).atBody)).toEqual({
    theme: 'dark',
    css: '.tile__title { letter-spacing: 3px; }',
  });
  // Custom CSS overrides the page styles
  await expect(tile(newtab, 'Example').locator('.tile__title')).toHaveCSS('letter-spacing', '3px');
});

test('custom tile colour with readable text in the dark theme', async ({newtab}) => {
  await newtab.emulateMedia({colorScheme: 'dark'});
  const dialog = await openSettings(newtab);

  const field = dialog.getByRole('button', {name: 'Цвет плитки'});
  await expect(field).toContainText('по теме');
  await pickColor(field, '#ffffff');
  await expect(field).toContainText('#ffffff');

  // Tinting is off to check the pure colour
  await dialog.getByLabel('Подкрашивать плитку цветом иконки').uncheck();
  const card = tile(newtab, 'Example').locator('.tile__card');
  await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(card).toHaveCSS('color', 'rgb(31, 35, 40)');

  await field.click();
  const picker = newtab.getByRole('dialog', {name: 'Цвет плитки'});
  await picker.getByRole('button', {name: 'Сбросить'}).click();
  await expect(card).toHaveCSS('background-color', 'rgb(44, 48, 57)');
  await expect(picker.getByRole('button', {name: 'Сбросить'})).toBeDisabled();
  await expect(field).toContainText('по теме');
});

test('name position: inside and outside, top and bottom', async ({newtab}) => {
  const example = tile(newtab, 'Example');
  const card = example.locator('.tile__card');
  const title = example.locator('.tile__title');
  const place = async () => {
    const cardBox = (await card.boundingBox())!;
    const titleBox = (await title.boundingBox())!;
    const inside = titleBox.y >= cardBox.y && titleBox.y + titleBox.height <= cardBox.y + cardBox.height + 1;
    const top = titleBox.y < cardBox.y + cardBox.height / 2;
    return `${top ? 'top' : 'bottom'}-${inside ? 'inside' : 'outside'}`;
  };

  // By default the names are above the tiles
  expect(await place()).toBe('top-outside');
  const dialog = await openSettings(newtab);
  const buttons = dialog.getByRole('radiogroup', {name: 'Положение названий'});
  const choices = {
    'top-inside': 'Сверху, внутри плитки',
    'bottom-outside': 'Под плиткой',
    'bottom-inside': 'Снизу, внутри плитки',
    'top-outside': 'Над плиткой',
  };
  for (const [position, name] of Object.entries(choices)) {
    await buttons.getByRole('radio', {name}).check();
    await expect.poll(place).toBe(position);
  }
});

test('name alignment: left, center, right', async ({newtab}) => {
  const example = tile(newtab, 'Example');
  const card = example.locator('.tile__card');
  const text = example.locator('.tile__title-text');
  const side = async () => {
    const cardBox = (await card.boundingBox())!;
    const textBox = (await text.boundingBox())!;
    const left = textBox.x - cardBox.x;
    const right = cardBox.x + cardBox.width - (textBox.x + textBox.width);
    if (Math.abs(left - right) < 2) return 'center';
    return left < right ? 'left' : 'right';
  };

  expect(await side()).toBe('center');
  const dialog = await openSettings(newtab);
  const buttons = dialog.getByRole('radiogroup', {name: 'Выравнивание названий'});
  await expect(buttons.getByRole('radio', {name: 'По центру'})).toBeChecked();
  const choices = {left: 'По левому краю', right: 'По правому краю', center: 'По центру'};
  for (const [align, name] of Object.entries(choices)) {
    await buttons.getByRole('radio', {name}).check();
    await expect.poll(side).toBe(align);
  }

  // Arrow keys move the choice, like in any group of radio buttons
  await buttons.getByRole('radio', {name: 'По центру'}).press('ArrowRight');
  await expect(buttons.getByRole('radio', {name: 'По правому краю'})).toBeChecked();
  await expect.poll(side).toBe('right');
});

test('panel width, centring, names and service tiles', async ({newtab}) => {
  await newtab.setViewportSize({width: 1000, height: 800});
  const app = newtab.locator('.app');
  const dialog = await openSettings(newtab);

  await dialog.getByLabel('Ширина панели').fill('50');
  await expect.poll(() => app.evaluate((el) => el.getBoundingClientRect().width)).toBeCloseTo(480, 0);

  await dialog.getByLabel('Вертикальное центрирование').check();
  await expect(app).toHaveClass(/app--centered/);

  await dialog.getByLabel('Показывать названия закладок').uncheck();
  await expect(newtab.locator('.tile__title')).toHaveCount(0);
  await dialog.getByLabel('Показывать названия закладок').check();

  await dialog.getByLabel('Показывать иконки сайтов рядом с названием').check();
  await expect(tile(newtab, 'Example').locator('.tile__title .site-icon--mini')).toBeVisible();

  await dialog.getByLabel('Показывать плитку добавления закладки').uncheck();
  await expect(newtab.getByRole('button', {name: 'Добавить закладку'})).toHaveCount(0);

  await dialog.getByLabel('Показывать кнопку настроек').uncheck();
  await dialog.getByRole('button', {name: 'Готово'}).click();
  await expect(newtab.getByRole('button', {name: 'Настройки'})).toHaveCount(0);

  // Settings stay available from the context menu
  await newtab.locator('main').click({button: 'right', position: {x: 5, y: 5}});
  await newtab.getByRole('menuitem', {name: 'Настройки'}).click();
  await expect(newtab.getByRole('dialog', {name: 'Настройки'})).toBeVisible();
});

test('contrast: system default, high, normal', async ({newtab}) => {
  const html = newtab.locator('html');
  const cardBorder = tile(newtab, 'Example').locator('.tile__card');

  // "System default" follows prefers-contrast
  await expect(html).not.toHaveAttribute('data-contrast');
  await newtab.emulateMedia({contrast: 'more'});
  await expect(html).toHaveAttribute('data-contrast', 'high');
  await expect(cardBorder).toHaveCSS('border-top-width', '2px');

  // "Normal" — even with system high contrast
  const dialog = await openSettings(newtab);
  await choose(dialog.getByLabel('Контрастность'), 'normal');
  await expect(html).not.toHaveAttribute('data-contrast');
  await expect(cardBorder).toHaveCSS('border-top-width', '1px');

  await newtab.emulateMedia({contrast: 'no-preference'});
  await choose(dialog.getByLabel('Контрастность'), 'high');
  await expect(html).toHaveAttribute('data-contrast', 'high');
  // A folder gets an accent-coloured border, names are bold
  await expect(tile(newtab, 'Папка').locator('.tile__card')).toHaveCSS('border-top-color', 'rgb(0, 102, 204)');
  await expect(tile(newtab, 'Example').locator('.tile__title')).toHaveCSS('font-weight', '600');

  // Applied before the first paint
  await dialog.getByRole('button', {name: 'Готово'}).click();
  await newtab.reload();
  await expect(html).toHaveAttribute('data-contrast', 'high');
});

test('fonts: text size, font sample, custom font, tile names', async ({newtab}) => {
  const html = newtab.locator('html');
  const title = tile(newtab, 'Example').locator('.tile__title');
  const dialog = await openSettings(newtab);

  await expect(html).toHaveCSS('font-size', '16px');
  await choose(dialog.getByLabel('Размер шрифта'), 'Крупный');
  await expect(html).toHaveCSS('font-size', '18px');
  await expect(title).toHaveCSS('font-size', '14.625px'); // 0.8125rem at 18px

  // The sample text is set in the chosen font
  await choose(dialog.getByLabel('Шрифт', {exact: true}), 'Georgia');
  await expect(dialog.getByText('Съешь же ещё этих мягких французских булок, да выпей чаю'))
    .toHaveCSS('font-family', /Georgia/);

  // "Other…" — any name typed in
  await choose(dialog.getByLabel('Шрифт', {exact: true}), 'Другой…');
  await dialog.getByLabel('Название шрифта').fill('Comic Sans MS');
  await expect(newtab.locator('body')).toHaveCSS('font-family', /^"?Comic Sans MS/);

  // Size, bold and alignment are buttons in one row, like in Word
  await dialog.getByRole('radiogroup', {name: 'Размер названий плиток'}).getByRole('radio', {name: 'Мелкий'}).check();
  await dialog.getByRole('checkbox', {name: 'Жирные названия плиток'}).check();
  await expect(title).toHaveCSS('font-size', '13.5px'); // 0.75rem at 18px
  await expect(title).toHaveCSS('font-weight', '600');

  // Text size is applied before the first paint — no jump
  await dialog.getByRole('button', {name: 'Готово'}).click();
  await newtab.reload();
  expect(await newtab.evaluate(() => document.documentElement.style.fontSize)).toBe('112.5%');
});

test('page background: colour', async ({newtab}) => {
  const dialog = await openSettings(newtab);
  await choose(dialog.getByLabel('Фон', {exact: true}), 'color');
  await pickColor(dialog.getByRole('button', {name: 'Цвет фона'}), '#336699');
  await expect(newtab.locator('body')).toHaveCSS('background-color', 'rgb(51, 102, 153)');
});

test('colour picker: swatches, hue and brightness from the keyboard, a wrong code is ignored', async ({newtab}) => {
  const dialog = await openSettings(newtab);
  await choose(dialog.getByLabel('Фон', {exact: true}), 'color');
  const field = dialog.getByRole('button', {name: 'Цвет фона'});
  const body = newtab.locator('body');
  await field.click();
  const picker = newtab.getByRole('dialog', {name: 'Цвет фона'});
  const code = picker.getByLabel('Код цвета');

  await picker.getByRole('button', {name: '#107c10'}).click();
  await expect(body).toHaveCSS('background-color', 'rgb(16, 124, 16)');
  await expect(picker.getByRole('button', {name: '#107c10'})).toHaveAttribute('aria-pressed', 'true');
  await expect(code).toHaveValue('#107c10');

  const hue = picker.getByRole('slider', {name: 'Оттенок'});
  await hue.press('Home');
  await expect(hue).toHaveAttribute('aria-valuenow', '0');
  await expect(code).toHaveValue('#7c1010');

  const area = picker.getByRole('slider', {name: 'Насыщенность и яркость'});
  for (let step = 0; step < 10; step++) await area.press('Shift+ArrowDown');
  await expect(code).toHaveValue('#000000');
  await expect(body).toHaveCSS('background-color', 'rgb(0, 0, 0)');

  await code.fill('#12');
  await expect(body).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await code.press('Escape');
  await expect(picker).toBeHidden();
  await expect(field).toBeFocused();
  await expect(field).toContainText('#000000');
  await expect(dialog).toBeVisible();
});

test('a folder tile without previews shows the folder icon', async ({newtab}) => {
  const folder = tile(newtab, 'Папка');
  await expect(folder.locator('.folder-preview')).toBeVisible();

  const dialog = await openSettings(newtab, 'Общие');
  await dialog.getByLabel('Миниатюры сайтов на папке').uncheck();
  await expect(folder.locator('.folder-preview')).toHaveCount(0);
  await expect(folder.locator('.folder-tile__icon')).toBeVisible();
});
