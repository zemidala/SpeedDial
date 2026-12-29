// How a site icon fills a tile in the "by the logo" style: what the icon is (a shape with a one-colour edge, a shape
// with a busy background, a logo on transparency, a photo) and where its drawing is. Pure pixel analysis, tested
// on its own; SiteIcon draws by the result
import {apcaContrast, dominantColor} from './color';

/**
 * seamless — a square filled to its edges, with a one-colour edge and a drawing inside: the tile takes the edge
 * colour and the icon merges into it; app — any other shape (a circle, a rounded square, a busy edge): shown whole;
 * logo — a drawing on transparency, or a one-colour silhouette: on a plate of its colour; photo — a picture: covers
 */
export type LayoutKind = 'seamless' | 'app' | 'logo' | 'photo';

/** A rectangle in fractions of the image's width and height */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Plate = 'light' | 'dark';

export interface IconLayout {
  kind: LayoutKind;
  /** The edge colour (#rrggbb) — the tile's colour for a seamless icon */
  edgeColor: string;
  /** A shape with a one-colour edge and a drawing inside — seamless if it fills the square, else an app icon */
  uniformEdge: boolean;
  /** The edge's colours at the top and the bottom when they differ (GitHub's dark square is lighter at the top) */
  edgeGradient: [string, string] | null;
  /** A light edge (a white background, like VK's): in the dark theme it's cut out, or the icon stays on a plate */
  lightEdge: boolean;
  /** The drawing of a seamless icon can't be seen on a dark tile (Wikipedia's black W): its edge isn't cut out */
  darkDrawing: boolean;
  /** The visible part of the image */
  box: Box;
  /** The drawing: for a seamless icon — what differs from the edge colour; otherwise the visible part */
  contentBox: Box;
  /** Plates for a logo: a pale and a dark shade of its colour */
  plates: Record<Plate, string>;
  /** Which plate a logo stands on in the light and in the dark theme */
  plateFor: Record<Plate, Plate>;
  /**
   * The logo has a colour of its own, so its plates are shades of it. A colourless logo (GitHub's) would only get
   * a grey plate — a square a shade off the tile; on its own theme's side it stands on the tile itself
   */
  tinted: boolean;
}

/** Visible: more opaque than this */
const VISIBLE_ALPHA = 128;
/** Counted as solid paint */
const OPAQUE_ALPHA = 200;
/** A shape fills this much of its box (a circle — π/4) … */
const SHAPE_COVERAGE = 0.7;
/** … and this much of the band along the box's edge (an inscribed circle — about 0.35, a square — all of it) */
const SHAPE_EDGE = 0.3;
/** Width of that band, as a share of the shorter side */
const EDGE_BAND = 0.07;
/** A pixel is of the edge colour if it's closer to it than this (RGB distance, 0–441) */
const EDGE_DISTANCE = 24;
/**
 * A one-colour edge: this share of the band is of the edge colour (a drawing may touch the edge here and there).
 * Less, and the tile in the edge's median colour shows the icon's square: Rutube's red corner, a thin frame
 */
const EDGE_SHARE = 0.9;
/** A drawing: pixels farther than this from the edge colour … */
const DRAWING_DISTANCE = 40;
/** … making up this share of the shape */
const DRAWING_SHARE = 0.03;
/** A silhouette: the whole edge band is one colour and there's no drawing */
const SILHOUETTE_EDGE_SHARE = 0.95;
/** A photo: this many distinct colours (5 bits per channel) and no colour taking more than PHOTO_TOP_SHARE */
const PHOTO_COLORS = 900;
const PHOTO_TOP_SHARE = 0.05;
/** Lc enough for a large shape without text: the theme's own plate is kept if it reaches this */
const PLATE_LC = 30;
/** In the dark theme its own plate is kept down to this: a pale plate glares among dark tiles (Deezer's purple heart) */
const DARK_PLATE_LC = 25;
/** Top and bottom edge colours closer than this (RGB distance) count as one colour */
const GRADIENT_DISTANCE = 6;
/** A dark tile, to judge whether a drawing is seen on it */
const DARK_TILE: Rgb = [24, 26, 30];
/** A drawing isn't seen on it if more than DARK_SHARE of its paint is below this Lc (Gosuslugi's dark blue text) */
const DARK_LC = 25;
const DARK_SHARE = 0.25;
/** Background cut-out: pixels this close to the edge colour (RGB distance), joined to the edge, are background */
const BACKGROUND_DISTANCE = 96;
/** Per channel: this close to the edge colour is the background itself (an off-white #fefefe edge with 255 pixels) */
const BACKGROUND_NOISE = 8;
/** Edge lighter than this (relative luminance) is "light": white, but also pale blue like Reddit's — a glare among dark tiles */
const LIGHT_EDGE = 0.6;

const LOGO_COLOR_SHARE = 0.15;
const DETAIL_MIN_PIXELS = 0.001;
const DETAIL_MAX_PIXELS = 0.3;
const DETAIL_FLAT_SHARE = 0.5;
const DETAIL_SHARP_SHARE = 0.5;
const DETAIL_RIM_SHARE = 0.25;
const DETAIL_STEP = 0.35;
const DETAIL_SPREAD = 6;
const SAME_COLOR = 4;

type Rgb = [number, number, number];

const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mix = (a: Rgb, b: Rgb, amount: number): Rgb => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * amount)) as Rgb;
const hex = (rgb: Rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * (r / 255) ** 2.2 + 0.7152 * (g / 255) ** 2.2 + 0.0722 * (b / 255) ** 2.2;
}

/** RGBA pixels of a size×size copy of the icon (drawn whole and centred). null — nothing visible */
export function analyzeLayout(data: Uint8ClampedArray, size: number): IconLayout | null {
  const at = (x: number, y: number): [number, number, number, number] => {
    const i = (y * size + x) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  };

  // The visible part; a soft shadow around a shape (Google's circle) isn't part of it
  let x0 = size, y0 = size, x1 = -1, y1 = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (at(x, y)[3] <= VISIBLE_ALPHA) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  if (x1 < 0) return null;
  const boxWidth = x1 - x0 + 1;
  const boxHeight = y1 - y0 + 1;
  const band = Math.max(2, Math.round(Math.min(boxWidth, boxHeight) * EDGE_BAND));

  // Paint in the box and along its edge; colours for the photo check; logo pixels for the plate
  let opaque = 0;
  let bandTotal = 0;
  const edge: Rgb[] = [];
  const edgeTop: Rgb[] = [];
  const edgeBottom: Rgb[] = [];
  const counts = new Map<number, number>();
  const logo: Rgb[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const [r, g, b, a] = at(x, y);
      const inBand = x - x0 < band || x1 - x < band || y - y0 < band || y1 - y < band;
      if (inBand) bandTotal++;
      if (a <= OPAQUE_ALPHA) continue;
      opaque++;
      if (inBand) edge.push([r, g, b]);
      if (y - y0 < band) edgeTop.push([r, g, b]);
      if (y1 - y < band) edgeBottom.push([r, g, b]);
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      logo.push([r, g, b]);
    }
  }
  const shape = opaque / (boxWidth * boxHeight) >= SHAPE_COVERAGE && edge.length / bandTotal >= SHAPE_EDGE;

  const medianRgb = (pixels: Rgb[]): Rgb => [0, 1, 2].map((i) => median(pixels.map((p) => p[i]))) as Rgb;
  const edgeRgb: Rgb = edge.length > 0 ? medianRgb(edge) : [255, 255, 255];
  const topRgb = medianRgb(edgeTop);
  const bottomRgb = medianRgb(edgeBottom);
  const gradient = edgeTop.length > 0 && edgeBottom.length > 0 && distance(topRgb, bottomRgb) > GRADIENT_DISTANCE;
  const edgeShare = edge.length > 0 ? edge.filter((p) => distance(p, edgeRgb) <= EDGE_DISTANCE).length / edge.length : 0;

  // The drawing: paint unlike the edge colour
  let cx0 = size, cy0 = size, cx1 = -1, cy1 = -1, drawing = 0;
  const drawingPixels: Rgb[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const pixel = at(x, y);
      if (pixel[3] <= OPAQUE_ALPHA || distance(pixel, edgeRgb) <= DRAWING_DISTANCE) continue;
      drawing++;
      drawingPixels.push([pixel[0], pixel[1], pixel[2]]);
      cx0 = Math.min(cx0, x);
      cy0 = Math.min(cy0, y);
      cx1 = Math.max(cx1, x);
      cy1 = Math.max(cy1, y);
    }
  }
  const hasDrawing = opaque > 0 && drawing / opaque >= DRAWING_SHARE;

  const full = opaque >= size * size * 0.95;
  const uniformEdge = shape && edgeShare >= EDGE_SHARE && hasDrawing;
  const topShare = Math.max(...counts.values()) / opaque;
  const photo = full && counts.size >= PHOTO_COLORS && topShare < PHOTO_TOP_SHARE;

  let kind: LayoutKind;
  if (photo) kind = 'photo';
  // Only a square filled to its edges merges into the tile; a shape on transparency (YouTube's rounded red
  // rectangle, Discord's circle) is its brand's outline and is shown whole
  else if (uniformEdge && full) kind = 'seamless';
  else if (shape && !(edgeShare >= SILHOUETTE_EDGE_SHARE && !hasDrawing)) kind = 'app';
  else kind = 'logo';

  // A logo's plate: a shade of its main colour (grey if it has none), pale or dark — whichever its pixels
  // stand out on more; the theme's own plate wins once it's enough
  const own = dominantColor(logo, LOGO_COLOR_SHARE);
  const tinted = own !== null;
  const hue: Rgb = own ?? [128, 128, 128];
  const plates: Record<Plate, Rgb> = {light: mix(hue, [255, 255, 255], 0.88), dark: mix(hue, [18, 20, 24], 0.86)};
  const sample = logo.filter((_, i) => i % 3 === 0);
  const score = (plate: Rgb) => median(sample.map((p) => Math.abs(apcaContrast(p, plate))));
  const scores = {light: score(plates.light), dark: score(plates.dark)};
  const choose = (own: Plate): Plate => {
    const other: Plate = own === 'light' ? 'dark' : 'light';
    return scores[own] >= (own === 'dark' ? DARK_PLATE_LC : PLATE_LC) || scores[own] >= scores[other] ? own : other;
  };

  const box = (left: number, top: number, right: number, bottom: number): Box =>
    ({x: left / size, y: top / size, w: (right - left + 1) / size, h: (bottom - top + 1) / size});
  const visible = box(x0, y0, x1, y1);
  return {
    kind,
    edgeColor: hex(edgeRgb),
    uniformEdge,
    edgeGradient: kind === 'seamless' && gradient ? [hex(topRgb), hex(bottomRgb)] : null,
    lightEdge: relativeLuminance(edgeRgb) > LIGHT_EDGE,
    darkDrawing: drawingPixels.filter((p) => Math.abs(apcaContrast(p, DARK_TILE)) < DARK_LC).length
      > drawingPixels.length * DARK_SHARE,
    box: visible,
    contentBox: uniformEdge && cx1 >= 0 ? box(cx0, cy0, cx1, cy1) : visible,
    plates: {light: hex(plates.light), dark: hex(plates.dark)},
    plateFor: {light: choose('light'), dark: choose('dark')},
    tinted,
  };
}

interface FlatDetail {
  color: Rgb;
  level: number;
}

function flatDetails(
  candidates: Uint8Array, away: Float32Array, width: number, height: number, reach: number, colorAt: (i: number) => Rgb,
): {of: Uint16Array; list: FlatDetail[]} {
  const count = width * height;
  const of = new Uint16Array(count);
  const list: FlatDetail[] = [];
  const parts = new Int32Array(count);
  const soft = (i: number) => candidates[i] === 1 && away[i] > EDGE_DISTANCE;
  let id = 0;
  for (let start = 0; start < count; start++) {
    if (parts[start] || !soft(start)) continue;
    const part = [start];
    parts[start] = ++id;
    const border: Array<{i: number; outside: number}> = [];
    let rim = 0;
    for (let head = 0; head < part.length; head++) {
      const i = part[head];
      const x = i % width;
      let outside = Infinity;
      let touches = false;
      for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next < 0 || next >= count) continue;
        if (soft(next)) {
          if (!parts[next]) {
            parts[next] = id;
            part.push(next);
          }
        } else if (candidates[next]) {
          outside = Math.min(outside, away[next]);
        } else {
          touches = true;
        }
      }
      if (touches) rim++;
      if (outside !== Infinity) border.push({i, outside});
    }
    if (part.length < Math.max(4, count * DETAIL_MIN_PIXELS) || part.length > count * DETAIL_MAX_PIXELS || rim > part.length * DETAIL_RIM_SHARE) continue;

    const levels = new Uint32Array(Math.ceil(BACKGROUND_DISTANCE) + DETAIL_SPREAD + 1);
    for (const i of part) levels[Math.floor(away[i])]++;
    let flat = 0;
    let from = 0;
    for (let low = 0; low + DETAIL_SPREAD < levels.length; low++) {
      let sum = 0;
      for (let k = 0; k < DETAIL_SPREAD; k++) sum += levels[low + k];
      if (sum > flat) {
        flat = sum;
        from = low;
      }
    }
    if (flat < part.length * DETAIL_FLAT_SHARE) continue;

    const body = part.filter((i) => away[i] >= from && away[i] < from + DETAIL_SPREAD);
    const level = body.reduce((sum, i) => sum + away[i], 0) / body.length;
    if (level <= DRAWING_DISTANCE) continue;
    const sharp = border.filter(({i, outside}) => {
      const x = i % width;
      const y = (i - x) / width;
      for (let ny = Math.max(0, y - reach + 1); ny < Math.min(height, y + reach); ny++) {
        for (let nx = Math.max(0, x - reach + 1); nx < Math.min(width, x + reach); nx++) {
          const n = ny * width + nx;
          if (parts[n] === id && away[n] - outside >= level * DETAIL_STEP) return true;
        }
      }
      return false;
    }).length;
    if (sharp < border.length * DETAIL_SHARP_SHARE || list.length >= 65535) continue;

    const color = [0, 1, 2].map((c) => Math.round(body.reduce((sum, i) => sum + colorAt(i)[c], 0) / body.length)) as Rgb;
    list.push({color, level});
    for (const i of part) of[i] = list.length;
  }
  return {of, list};
}

/**
 * Cuts a seamless icon's background out (in place): the edge-coloured area joined to the image's edge or to
 * transparency becomes transparent, and its soft border turns into partial transparency of the drawing's colour —
 * as if the drawing had been painted on nothing (colour to alpha), so no light fringe is left on a dark tile.
 * Light parts inside the drawing aren't joined to the edge and stay
 */
export function cutOutBackground(
  data: Uint8ClampedArray, width: number, height: number, edgeColor: string, enlarged = 1,
): void {
  const edge = [1, 3, 5].map((i) => parseInt(edgeColor.slice(i, i + 2), 16)) as Rgb;
  const count = width * height;
  const source = data.slice();
  const colorAt = (i: number): Rgb => [source[i * 4], source[i * 4 + 1], source[i * 4 + 2]];
  const away = new Float32Array(count);
  const edgeR = edge[0];
  const edgeG = edge[1];
  const edgeB = edge[2];
  for (let i = 0, o = 0; i < count; i++, o += 4) {
    if (source[o + 3] <= VISIBLE_ALPHA) continue;
    const r = source[o] - edgeR;
    const g = source[o + 1] - edgeG;
    const b = source[o + 2] - edgeB;
    away[i] = Math.sqrt(r * r + g * g + b * b);
  }

  const candidates = new Uint8Array(count);
  const queue: number[] = [];
  const visit = (i: number) => {
    if (candidates[i] || away[i] > BACKGROUND_DISTANCE) return;
    candidates[i] = 1;
    queue.push(i);
  };
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < count - width) visit(i + width);
  }

  const reach = Math.max(1, Math.round(enlarged));
  const details = flatDetails(candidates, away, width, height, reach, colorAt);
  const background = candidates.slice();
  if (details.list.length > 0) for (let i = 0; i < count; i++) if (details.of[i]) background[i] = 0;

  const around = (i: number, radius: number, check: (n: number) => boolean): boolean => {
    const x = i % width;
    const y = (i - x) / width;
    for (let ny = Math.max(0, y - radius); ny <= Math.min(height - 1, y + radius); ny++) {
      for (let nx = Math.max(0, x - radius); nx <= Math.min(width - 1, x + radius); nx++) {
        if (check(ny * width + nx)) return true;
      }
    }
    return false;
  };
  const isSolid = (i: number): boolean => {
    const [red, green, blue] = colorAt(i);
    const differs = (n: number) => {
      if (background[n]) return true;
      const r = source[n * 4] - red;
      const g = source[n * 4 + 1] - green;
      const b = source[n * 4 + 2] - blue;
      return r * r + g * g + b * b > SAME_COLOR * SAME_COLOR;
    };
    return around(i, 1, (n) => !differs(n) && !around(n, 1, differs));
  };

  // The anti-aliased border of the drawing lies just outside the background — a pixel's ring around it is cut too:
  // the drawing's own colour stays opaque there, a half-tone becomes half-transparent
  const cut = background.slice();
  for (let i = 0; i < count; i++) {
    if (!background[i]) continue;
    const x = i % width;
    const y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) cut[ny * width + nx] = 1;
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const o = i * 4;
    if (details.of[i]) {
      const detail = details.list[details.of[i] - 1];
      const share = away[i] / detail.level;
      if (share >= 0.95 || !around(i, reach, (n) => background[n] === 1)) continue;
      for (let c = 0; c < 3; c++) data[o + c] = detail.color[c];
      data[o + 3] = Math.round(source[o + 3] * share);
      continue;
    }
    if (!cut[i]) continue;
    // How much of each channel is the drawing's: the most any channel moved off the edge colour towards 0 or 255
    let alpha = 0;
    for (let c = 0; c < 3; c++) {
      const value = data[o + c];
      const shift = Math.abs(value - edge[c]);
      const room = value > edge[c] ? 255 - edge[c] : edge[c];
      if (shift > BACKGROUND_NOISE && room > 0) alpha = Math.max(alpha, shift / room);
    }
    if (alpha < 1 && !background[i] && source[o + 3] > OPAQUE_ALPHA && isSolid(i)) continue;
    if (alpha < 0.02) {
      data[o + 3] = 0;
      continue;
    }
    for (let c = 0; c < 3; c++) data[o + c] = Math.round(edge[c] + (data[o + c] - edge[c]) / alpha);
    data[o + 3] = Math.round(data[o + 3] * alpha);
  }
}
