// Colour helpers: the main colour of an icon, readable text colour, a placeholder colour from a string

export interface PixelAnalysis {
  /** Main colour of the image (#rrggbb), or null if there are no opaque pixels */
  color: string | null;
  tinted: boolean;
  /** Average colour of the edges; null if the edges are transparent. Used to fill around the icon seamlessly */
  edgeColor: string | null;
  /** Opaque corners — the icon has its own background and can be stretched over the whole plate */
  fullBleed: boolean;
  /**
   * A black or dark grey logo on a transparent background (like GitHub's): invisible on a dark tile,
   * so there it's drawn light
   */
  darkMonochrome: boolean;
  lightMonochrome: boolean;
}

/** Share of the opaque pixels that must be dark and colourless for a "dark monochrome" icon */
const DARK_MONOCHROME_SHARE = 0.9;
const BRIGHT_DETAIL_SHARE = 0.02;

function monochromeKind(data: Uint8ClampedArray): {darkMonochrome: boolean; lightMonochrome: boolean} {
  let opaque = 0;
  let dark = 0;
  let light = 0;
  let bright = 0;
  let lightest = 0;
  let darkest = 255;
  let transparent = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) {
      transparent++;
      continue;
    }
    opaque++;
    const max = Math.max(data[i], data[i + 1], data[i + 2]);
    const min = Math.min(data[i], data[i + 1], data[i + 2]);
    if (max < 90 && max - min < 25) dark++;
    if (min > 170 && max - min < 25) light++;
    if (max > 150) bright++;
    lightest = Math.max(lightest, max);
    darkest = Math.min(darkest, min);
  }
  // Transparent around the logo — an icon with its own background shows fine as it is
  const logo = opaque > 0 && transparent > 0;
  return {
    darkMonochrome: logo && dark / opaque >= DARK_MONOCHROME_SHARE && bright / opaque <= BRIGHT_DETAIL_SHARE,
    lightMonochrome: logo && light === opaque && lightest - darkest < 24,
  };
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

export function parseHex(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function normalizeHex(text: string): string | null {
  const value = text.trim().replace(/^#?/, '#').toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(value)) return `#${[...value.slice(1)].map((digit) => digit + digit).join('')}`;
  return /^#[0-9a-f]{6}$/.test(value) ? value : null;
}

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = (parseHex(hex) ?? [0, 0, 0]).map((value) => value / 255);
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let h = 0;
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
  }
  return {h: (h * 60 + 360) % 360, s: max === 0 ? 0 : delta / max, v: max};
}

export function hsvToHex({h, s, v}: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return toHex(channel(5), channel(3), channel(1));
}

type Rgb = [number, number, number];

const MIN_CHROMA = 32;
const MIN_SATURATION = 0.2;
const MIN_COLOR_SHARE = 0.05;
const MIN_COLOR_PIXELS = 4;
const MIN_SHARE_WITH_WHITE = 0.01;
const HUE_BINS = 36;
const YELLOW_FROM = 3;
const YELLOW_TO = 7;
const YELLOW_WEIGHT = 0.6;

const averageColor = (pixels: Rgb[]) =>
  [0, 1, 2].map((i) => pixels.reduce((sum, pixel) => sum + pixel[i], 0) / pixels.length) as Rgb;

function isColored([r, g, b]: Rgb): boolean {
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  return chroma >= MIN_CHROMA && chroma / max >= MIN_SATURATION;
}

export function dominantColor(pixels: Rgb[], minShare: number, minPixels = MIN_COLOR_PIXELS): Rgb | null {
  const bins = Array.from({length: HUE_BINS}, () => ({weight: 0, r: 0, g: 0, b: 0}));
  let colored = 0;
  for (const pixel of pixels) {
    if (!isColored(pixel)) continue;
    const [r, g, b] = pixel;
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    colored++;
    const sector = max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    const bin = bins[Math.floor((((sector + 6) % 6) / 6) * HUE_BINS) % HUE_BINS];
    const weight = 1 + (chroma / max) * 2;
    bin.weight += weight;
    bin.r += r * weight;
    bin.g += g * weight;
    bin.b += b * weight;
  }
  if (colored < minPixels || colored < pixels.length * minShare) return null;

  const near = (center: number) => [-1, 0, 1].map((offset) => bins[(center + offset + HUE_BINS) % HUE_BINS]);
  const sum = (group: typeof bins, key: keyof (typeof bins)[number]) => group.reduce((total, bin) => total + bin[key], 0);
  const strongest = (list: number[], weight: (i: number) => number) => list.reduce((best, i) => (weight(i) > weight(best) ? i : best));
  const votes = bins.map((bin, i) => bin.weight * (i >= YELLOW_FROM && i <= YELLOW_TO ? YELLOW_WEIGHT : 1));
  const hue = strongest(bins.map((_, i) => i), (i) => votes.at(i - 1)! + votes[i] + votes[(i + 1) % HUE_BINS]);
  const peak = strongest([hue - 1, hue, hue + 1].map((i) => (i + HUE_BINS) % HUE_BINS), (i) => bins[i].weight);
  const group = near(peak);
  const weight = sum(group, 'weight');
  return [sum(group, 'r') / weight, sum(group, 'g') / weight, sum(group, 'b') / weight];
}

function neutralColor(pixels: Rgb[]): Rgb | null {
  if (pixels.length === 0) return null;
  const plain = pixels.filter((pixel) => !isColored(pixel));
  const grey = plain.filter((pixel) => Math.min(...pixel) <= 235 && Math.max(...pixel) >= 25);
  if (grey.length >= pixels.length * MIN_COLOR_SHARE) return averageColor(grey);
  return averageColor(plain.length > 0 ? plain : pixels);
}

/** Analyses RGBA pixels (as in ImageData.data) */
export function analyzePixels(data: Uint8ClampedArray, width: number, height: number): PixelAnalysis {
  const pixels: Array<[number, number, number]> = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] >= 200) pixels.push([data[i], data[i + 1], data[i + 2]]);
  }
  const kind = monochromeKind(data);
  const monochrome = kind.darkMonochrome || kind.lightMonochrome;
  const own = monochrome ? null : dominantColor(
    pixels.filter((pixel) => Math.min(...pixel) <= 235),
    MIN_COLOR_SHARE,
    Math.max(MIN_COLOR_PIXELS, pixels.length * MIN_SHARE_WITH_WHITE),
  );
  const color = own ?? neutralColor(pixels);
  return {
    color: color && toHex(...color),
    tinted: own !== null,
    edgeColor: averageEdgeColor(data, width, height),
    fullBleed: hasOpaqueCorners(data, width, height),
    ...kind,
  };
}

function averageEdgeColor(data: Uint8ClampedArray, width: number, height: number): string | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let opaque = 0;
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x !== 0 && y !== 0 && x !== width - 1 && y !== height - 1) continue;
      const i = (y * width + x) * 4;
      total++;
      if (data[i + 3] < 200) continue;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      opaque++;
    }
  }
  // If more than half of the edge is transparent, the icon has no single background
  return opaque > total / 2 ? toHex(r / opaque, g / opaque, b / opaque) : null;
}

function hasOpaqueCorners(data: Uint8ClampedArray, width: number, height: number): boolean {
  if (width < 2 || height < 2) return false;
  const corners: Array<[number, number]> = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]];
  return corners.every(([x, y]) => data[(y * width + x) * 4 + 3] > 245);
}

const BLOCK_THRESHOLD = 3; // Average pixel spread inside a square below which it counts as single-coloured
// Share of non-uniform squares at which the image still counts as upscaled (to allow for compression artefacts).
// In a real image the outlines don't match the square grid, and there are noticeably more non-uniform squares
const IRREGULAR_SHARE = 0.02;

/**
 * A size×size image consists of single-coloured factor×factor squares — i.e. it was upscaled without smoothing.
 * Every square is checked, not the average: a flat logo with large fills has almost all squares
 * single-coloured, but not on its outlines
 */
function isBlocky(data: Uint8ClampedArray, size: number, factor: number): boolean {
  let irregular = 0;
  for (let by = 0; by < size; by += factor) {
    for (let bx = 0; bx < size; bx += factor) {
      // Colours with transparency taken into account: the colour of transparent pixels doesn't matter
      const sum = [0, 0, 0, 0];
      for (let y = by; y < by + factor; y++) {
        for (let x = bx; x < bx + factor; x++) {
          const i = (y * size + x) * 4;
          const alpha = data[i + 3] / 255;
          sum[0] += data[i] * alpha;
          sum[1] += data[i + 1] * alpha;
          sum[2] += data[i + 2] * alpha;
          sum[3] += data[i + 3];
        }
      }
      const count = factor * factor;
      const average = sum.map((value) => value / count);
      let deviation = 0;
      for (let y = by; y < by + factor; y++) {
        for (let x = bx; x < bx + factor; x++) {
          const i = (y * size + x) * 4;
          const alpha = data[i + 3] / 255;
          deviation += Math.abs(data[i] * alpha - average[0]) + Math.abs(data[i + 1] * alpha - average[1])
            + Math.abs(data[i + 2] * alpha - average[2]) + Math.abs(data[i + 3] - average[3]);
        }
      }
      if (deviation / (count * 4) >= BLOCK_THRESHOLD) irregular++;
    }
  }
  return irregular <= (size / factor) ** 2 * IRREGULAR_SHARE;
}

/**
 * The real resolution of a size×size image. The browser returns a 16×16 favicon scaled up to 64×64,
 * and the file size doesn't show it — but the pixels do: they come in single-coloured squares.
 * A single-colour image without details looks equally good at any size — size is returned for it
 */
export function effectiveResolution(data: Uint8ClampedArray, size: number, minSize = 16): number {
  if (isBlocky(data, size, size)) return size;
  let effective = size;
  while (effective / 2 >= minSize) {
    const factor = size / (effective / 2);
    if (!Number.isInteger(factor) || !isBlocky(data, size, factor)) break;
    effective /= 2;
  }
  return effective;
}

/** Average difference between two images of the same size (0–255) */
export function meanDifference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  if (a.length !== b.length || a.length === 0) return 255;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/** Relative luminance per WCAG */
function luminance([r, g, b]: [number, number, number]): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/**
 * APCA lightness contrast (Lc) of a colour on a background, as in APCA-W3 0.0.98G: about ±108 at most; negative —
 * light on dark. |Lc| 75 suits body text, 45 large text, 30 large shapes without text
 */
export function apcaContrast([tr, tg, tb]: readonly number[], [br, bg, bb]: readonly number[]): number {
  const y = (r: number, g: number, b: number) =>
    0.2126729 * (r / 255) ** 2.4 + 0.7151522 * (g / 255) ** 2.4 + 0.072175 * (b / 255) ** 2.4;
  const soften = (value: number) => (value > 0.022 ? value : value + (0.022 - value) ** 1.414);
  const text = soften(y(tr, tg, tb));
  const background = soften(y(br, bg, bb));
  if (background > text) {
    const s = (background ** 0.56 - text ** 0.57) * 1.14;
    return s < 0.1 ? 0 : (s - 0.027) * 100;
  }
  const s = (background ** 0.65 - text ** 0.62) * 1.14;
  return s > -0.1 ? 0 : (s + 0.027) * 100;
}

const LIGHT_INK = '#e6e6e6';
const DARK_INK = '#1f1f1f';
const DARKEST_KEPT = '#595959';

export function betterInverted(logo: 'dark' | 'light', color: string | null, background: string): boolean {
  if (logo === 'light') return contrastRatio(DARK_INK, background) > contrastRatio(color ?? '#ffffff', background);
  const own = color && contrastRatio(color, '#000000') <= contrastRatio(DARKEST_KEPT, '#000000') ? color : '#000000';
  return contrastRatio(LIGHT_INK, background) > contrastRatio(own, background);
}

export function hasLightText(background: string): boolean {
  const rgb = parseHex(background);
  // Threshold at which the contrast with white and black text is equal
  return rgb !== null && luminance(rgb) <= 0.179;
}

/** Text colour readable on the given background */
export function readableTextColor(background: string): string {
  return hasLightText(background) ? '#f0f2f4' : '#1f2328';
}

/** WCAG contrast of two colours: 1 to 21. Normal text needs at least 4.5 */
export function contrastRatio(a: string, b: string): number {
  const rgbA = parseHex(a);
  const rgbB = parseHex(b);
  if (!rgbA || !rgbB) return 1;
  const [light, dark] = [luminance(rgbA), luminance(rgbB)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Mix of colours: amount = 0 — colour a, 1 — colour b */
export function mixColors(a: string, b: string, amount: number): string {
  const rgbA = parseHex(a) ?? [0, 0, 0];
  const rgbB = parseHex(b) ?? [0, 0, 0];
  const [r, g, bl] = rgbA.map((value, i) => value + (rgbB[i] - value) * amount);
  return toHex(r, g, bl);
}

/**
 * A colour readable on the background: if the contrast is too low, gradually shift the colour towards black or white
 * (whichever gives more contrast), keeping the hue as much as possible
 */
export function ensureContrast(color: string, background: string, minRatio: number): string {
  if (contrastRatio(color, background) >= minRatio) return color;
  const target = contrastRatio('#000000', background) > contrastRatio('#ffffff', background) ? '#000000' : '#ffffff';
  for (let step = 1; step <= 20; step++) {
    const candidate = mixColors(color, target, step / 20);
    if (contrastRatio(candidate, background) >= minRatio) return candidate;
  }
  return target;
}

export function ensureApca(color: string, backgrounds: string[], minLc: number, target: string): string {
  const passes = (candidate: string) => {
    const text = parseHex(candidate);
    return !!text && backgrounds.every((background) => {
      const rgb = parseHex(background);
      return !rgb || Math.abs(apcaContrast(text, rgb)) >= minLc;
    });
  };
  if (passes(color)) return color;
  for (let step = 1; step <= 40; step++) {
    const candidate = mixColors(color, target, step / 40);
    if (passes(candidate)) return candidate;
  }
  return target;
}

/** A stable pleasant colour from a string — for the letter placeholder */
export function hashColor(text: string): string {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return `hsl(${Math.abs(hash) % 360} 55% 48%)`;
}
