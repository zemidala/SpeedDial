import {describe, expect, it} from 'vitest';
import {apcaContrast, contrastRatio, mixColors, parseHex} from '../color';
import {withDimming} from './current';
import {customPreset, dimLightPalette, paletteCss, type ThemePalette} from './palette';
import {THEME_PRESETS} from './presets';

const AA = 4.5; // WCAG AA for normal text

/** All "text on background" pairs used in the interface that lack contrast */
function contrastProblems(palette: ThemePalette): string[] {
  const pairs: Array<[keyof ThemePalette, keyof ThemePalette]> = [
    ['text', 'surface'],
    ['text', 'surfaceMuted'],
    ['text', 'surfaceHover'],
    ['text', 'tile'],
    ['text', 'folder'],
    ['text', 'pageFrom'],
    ['text', 'pageTo'],
    ['textMuted', 'surface'],
    ['textMuted', 'surfaceMuted'],
    ['textMuted', 'tile'],
    ['accent', 'surface'],
    ['accentText', 'accent'],
    ['accentText', 'accentHover'],
    ['danger', 'surface'],
    ['dangerText', 'danger'],
  ];
  return pairs
    .map(([foreground, background]) => ({foreground, background, ratio: contrastRatio(palette[foreground]!, palette[background]!)}))
    .filter(({ratio}) => ratio < AA)
    .map(({foreground, background, ratio}) => `${foreground} на ${background}: ${ratio.toFixed(2)}`);
}

describe('built-in themes', () => {
  it('themes have distinct ids and names', () => {
    expect(new Set(THEME_PRESETS.map((preset) => preset.id)).size).toBe(THEME_PRESETS.length);
    expect(new Set(THEME_PRESETS.map((preset) => preset.name)).size).toBe(THEME_PRESETS.length);
  });

  describe.each(THEME_PRESETS.flatMap((preset) => [
    [`${preset.name}, светлая`, preset.light],
    [`${preset.name}, тёмная`, preset.dark],
  ] as const))('%s', (_name, palette) => {
    it('all text is readable (WCAG AA contrast)', () => {
      expect(contrastProblems(palette)).toEqual([]);
    });

    it('tiles and folders differ from the page background and from each other', () => {
      expect(palette.tile).not.toBe(palette.folder);
      expect(contrastRatio(palette.folder, palette.pageFrom)).toBeGreaterThan(1.02);
    });
  });
});

describe('custom colours', () => {
  // Various accents and tints, including hard-to-read ones: yellow, pale grey, near-black
  const accents = ['#ff0000', '#ffd700', '#00ff00', '#1e90ff', '#8a2be2', '#cccccc', '#111111', '#ff69b4'];
  const tints = ['#ffffff', '#000000', '#3366ff', '#ff8800', '#22aa55', '#999999', '#ffff00', '#aa00aa'];

  it.each(accents.flatMap((accent) => tints.map((tint) => [accent, tint])))('акцент %s, оттенок %s — всё читается', (accent, tint) => {
    const preset = customPreset(accent, tint);
    expect(contrastProblems(preset.light)).toEqual([]);
    expect(contrastProblems(preset.dark)).toEqual([]);
  });
});

describe('filled controls in the dark theme (theme.css --accent-fill, --danger-fill)', () => {
  const darken = (hex: string, keep: number): number[] => {
    const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
    const [r, g, b] = parseHex(hex)!.map((value) => lin(value / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) * keep;
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) * keep;
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) * keep;
    return [
      4.0767416621 * l ** 3 - 3.3077115913 * m ** 3 + 0.2309699292 * s ** 3,
      -1.2684380046 * l ** 3 + 2.6097574011 * m ** 3 - 0.3413193965 * s ** 3,
      -0.0041960863 * l ** 3 - 0.7034186147 * m ** 3 + 1.707614701 * s ** 3,
    ].map((value) => Math.round(Math.min(1, Math.max(0, gamma(value))) * 255));
  };
  const lc = (background: number[]) => Math.abs(apcaContrast([255, 255, 255], background));
  const accents = ['#ff0000', '#ffd700', '#00ff00', '#1e90ff', '#8a2be2', '#cccccc', '#111111', '#ff69b4'];
  const palettes = [
    ...THEME_PRESETS.map((preset) => [preset.name, preset.dark] as const),
    ...accents.map((accent) => [`custom ${accent}`, customPreset(accent, '#3366ff').dark] as const),
  ];

  it.each(palettes)('%s: white text on the fill at least Lc 75', (_name, palette) => {
    for (const colour of [palette.accent, palette.danger]) {
      expect(lc(darken(colour, 0.6))).toBeGreaterThanOrEqual(75);
      expect(lc(darken(colour, 0.55))).toBeGreaterThanOrEqual(75);
    }
  });
});

describe('text on the resolved palette (APCA)', () => {
  const lc = (text: string, background: string) => Math.abs(apcaContrast(parseHex(text)!, parseHex(background)!));
  const presets = [
    ...THEME_PRESETS,
    ...['#ffd700', '#00ff00', '#cccccc', '#111111'].map((accent) => customPreset(accent, '#3366ff')),
  ];
  const cases = presets.flatMap((preset) => [0, 5, 10, 15].map((dimming) => [preset.name, dimming, preset] as const));

  it.each(cases)('%s, softening %s%%: text, secondary and error text at least Lc 75',(_name, dimming, preset) => {
    const resolved = withDimming(preset, dimming);
    for (const [palette, dark] of [[resolved.light, false], [resolved.dark, true]] as const) {
      const panels = [palette.surface, palette.surfaceMuted, palette.tile];
      if (dark) panels.push(mixColors(palette.surface, '#ffffff', 0.04));
      for (const panel of panels) {
        expect(lc(palette.text, panel)).toBeGreaterThanOrEqual(75);
        expect(lc(palette.textMuted, panel)).toBeGreaterThanOrEqual(75);
        expect(lc(palette.dangerInk!, panel)).toBeGreaterThanOrEqual(75);
      }    }
  });

  it('secondary text stays distinct from the main text', () => {
    for (const preset of THEME_PRESETS) {
      const resolved = withDimming(preset, 10);
      expect(resolved.light.textMuted).not.toBe(resolved.light.text);
      expect(resolved.dark.textMuted).not.toBe(resolved.dark.text);
    }
  });
});

describe('softened light theme', () => {
  const amounts = [0.1, 0.2, 0.3];

  it.each(THEME_PRESETS.flatMap((preset) => amounts.map((amount) => [preset.name, amount, preset.light] as const)))(
    '%s, приглушение %s — всё читается',
    (_name, amount, palette) => {
      expect(contrastProblems(dimLightPalette(palette, amount))).toEqual([]);
    },
  );

  it.each(amounts)('свои цвета, приглушение %s — всё читается', (amount) => {
    for (const [accent, tint] of [['#ffd700', '#ffffff'], ['#1e90ff', '#ffff00'], ['#cccccc', '#aa00aa']]) {
      expect(contrastProblems(dimLightPalette(customPreset(accent, tint).light, amount))).toEqual([]);
    }
  });

  it('a hovered item stands out from the panel, whatever the tint', () => {
    for (const tint of ['#ffffff', '#fffff0', '#808080', '#000000', '#ffff00', '#aa00aa']) {
      const preset = customPreset('#6750a4', tint);
      for (const amount of [0, 0.1, 0.15]) {
        const {surface, surfaceHover} = dimLightPalette(preset.light, amount);
        expect(contrastRatio(surface, surfaceHover), `${tint}, ${amount}`).toBeGreaterThan(1.08);
      }
      expect(contrastRatio(preset.dark.surface, preset.dark.surfaceHover), `${tint}, dark`).toBeGreaterThan(1.08);
    }
  });

  it('backgrounds darken, icon plates half as much', () => {
    const light = THEME_PRESETS[0].light;
    const dimmed = dimLightPalette(light, 0.2);
    const drop = (from: string, to: string) => contrastRatio(from, '#000000') - contrastRatio(to, '#000000');
    expect(drop(light.surface, dimmed.surface)).toBeGreaterThan(0);
    expect(drop(light.plate, dimmed.plate)).toBeLessThan(drop(light.surface, dimmed.surface));
    expect(dimLightPalette(light, 0)).toBe(light);
  });
});

describe('paletteCss', () => {
  it('light-dark() variables for every colour', () => {
    const css = paletteCss(THEME_PRESETS[0]);
    expect(css).toMatch(/^:root:root \{/);
    expect(css).toContain('--surface: light-dark(#ffffff, #2c3039);');
    expect(css).toContain('--tile-bg: light-dark(#ffffff, #2c3039);');
    expect(css.match(/light-dark/g)).toHaveLength(20);
  });
});
