import {expect, openSettings, seed, test, tile} from './fixtures';

test.beforeEach(async ({newtab}) => {
  await seed(newtab, [{title: 'Example', url: 'https://example.com/'}]);
  await expect(tile(newtab, 'Example')).toBeVisible();
});

test('own tooltips: on hover and keyboard focus, never the browser one, Esc hides', async ({newtab}) => {
  const tooltip = newtab.getByRole('tooltip');
  const settingsButton = newtab.getByRole('button', {name: 'Настройки'});

  await settingsButton.hover();
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText('Настройки');
  await expect(settingsButton).not.toHaveAttribute('title');
  await expect(settingsButton).toHaveAttribute('aria-describedby', 'ui-tip');

  // Under the button, inside the window
  const button = (await settingsButton.boundingBox())!;
  const tip = (await tooltip.boundingBox())!;
  expect(tip.y).toBeGreaterThanOrEqual(button.y + button.height);
  expect(tip.x).toBeGreaterThanOrEqual(8);
  expect(tip.x + tip.width).toBeLessThanOrEqual(newtab.viewportSize()!.width - 8);

  await newtab.keyboard.press('Escape');
  await expect(tooltip).toBeHidden();
  await newtab.mouse.move(5, 400);
  await expect(settingsButton).not.toHaveAttribute('aria-describedby');

  await tile(newtab, 'Example').hover();
  await expect(tooltip).toHaveText('Example');

  // From the keyboard the tooltip comes with the focus
  await newtab.mouse.move(5, 400);
  await expect(tooltip).toBeHidden();
  await newtab.keyboard.press('Shift');
  await settingsButton.focus();
  await expect(tooltip).toHaveText('Настройки');
  await settingsButton.blur();
  await expect(tooltip).toBeHidden();
});

test('a tooltip shows above an open dialog', async ({newtab}) => {
  const dialog = await openSettings(newtab, 'Вид');
  await dialog.locator('[title]').first().hover();
  const tooltip = newtab.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveJSProperty('popover', 'manual');
  expect(await tooltip.evaluate((element) => element.matches(':popover-open'))).toBe(true);
});
