import {MediaQuery} from 'svelte/reactivity';
import {analyzePixels, effectiveResolution, meanDifference} from './color';
import {extractLargestIcoImage, isIco} from './ico';
import {VECTOR_SIZE} from './iconCandidates';
import {analysisKey, forgetAnalyses, type IconAnalysis, loadAnalyses, rememberAnalysis, STORAGE_PATIENCE} from './iconAnalysis';
import {type CachedSiteIcon, storedIconTtl, updateStoredIcon} from './storedIcon';
import {analyzeLayout, cutOutBackground, type IconLayout} from './iconLayout';
import {idbClear, idbDelete, idbGet, idbGetTogether, idbSet, idbUpdateAll} from './idb';
import {buildLogoUrl, logoTemplate, UNKNOWN_SITE_URL} from './logoServices';
import {permissions} from './permissions.svelte';
import {settings} from './settings/store.svelte';
import {fetchSiteIcon, queued} from './siteIcons';
import {dependsOnColorScheme, fixSvgColorScheme} from './svgScheme';
import {getFaviconUrl, isWebUrl} from './url';

/** browser — from the browser cache; site — from the site itself; external — from a third-party service */
export type IconSource = 'browser' | 'site' | 'external';

export interface IconInfo {
  src: string;
  /** Real image resolution in pixels (upscaled images — by their original size); SVG — VECTOR_SIZE */
  size: number;
  source: IconSource;
  vector: boolean;
  /** Main colour of the icon; null if the pixels can't be read */
  color: string | null;
  tinted: boolean;
  /** Colour of the icon's edges — for seamlessly filling the area around it */
  edgeColor: string | null;
  /** The icon has its own opaque background — it can be stretched over the whole plate */
  fullBleed: boolean;
  /** A black logo on a transparent background — drawn light where it'd sit on a dark tile */
  darkMonochrome: boolean;
  lightMonochrome: boolean;
  /** How the icon fills a tile in the "by the logo" style; null if the pixels can't be read */
  layout: IconLayout | null;
}

const BROWSER_ICON_SIZE = 64;
const SAMPLE_SIZE = 32; // The icon is scaled down to 32×32 for colour analysis
const LAYOUT_SIZE = 64; // …and to 64×64 to see its shape and drawing for the "by the logo" style
// A cut-out copy is drawn at the image's own size, within these bounds (an SVG may report no size)
const CUTOUT_MIN_SIZE = 128;
const CUTOUT_MAX_SIZE = 512;
const MAX_RESOLUTION_CHECK = 256; // Upscaled images larger than this don't occur, and the check costs more
const DEFAULT_ICON_THRESHOLD = 4; // Average pixel difference at which an icon equals the "no icon" placeholder
const SOURCE_CHANGE_DELAY = 800;

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function readPixels(img: HTMLImageElement, size: number): Uint8ClampedArray {
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d', {willReadFrequently: true})!;
  context.imageSmoothingEnabled = false; // Otherwise the squares of an upscaled image blur and go unrecognised
  context.drawImage(img, 0, 0, size, size);
  return context.getImageData(0, 0, size, size).data;
}

const samplePixels = (img: HTMLImageElement) => readPixels(img, SAMPLE_SIZE);

/** The icon drawn whole and centred, smoothed — as SiteIcon shows it — for its layout */
function layoutOf(img: HTMLImageElement): IconLayout | null {
  const canvas = new OffscreenCanvas(LAYOUT_SIZE, LAYOUT_SIZE);
  const context = canvas.getContext('2d', {willReadFrequently: true})!;
  const scale = LAYOUT_SIZE / Math.max(img.naturalWidth, img.naturalHeight, 1);
  const width = img.naturalWidth * scale;
  const height = img.naturalHeight * scale;
  context.drawImage(img, (LAYOUT_SIZE - width) / 2, (LAYOUT_SIZE - height) / 2, width, height);
  return analyzeLayout(context.getImageData(0, 0, LAYOUT_SIZE, LAYOUT_SIZE).data, LAYOUT_SIZE);
}

/** Real resolution of a raster image: upscaled favicons are recognised by single-coloured squares */
function measureResolution(img: HTMLImageElement): number {
  const natural = Math.min(img.naturalWidth, img.naturalHeight);
  const checked = Math.min(natural, MAX_RESOLUTION_CHECK);
  if (checked < SAMPLE_SIZE) return natural;
  return Math.round(effectiveResolution(readPixels(img, checked), checked) * natural / checked);
}

interface AnalyzeOptions {
  vector?: boolean;
  blob?: Blob;
  /** The source's placeholder for unknown sites — such an icon isn't shown */
  placeholder?: () => Promise<Uint8ClampedArray | null | undefined>;
  service?: string;
}

const readBlob = (src: string) => fetch(src).then((response) => (response.ok ? response.blob() : null)).catch(() => null);

/** null — the image didn't load or it's the "no icon" placeholder */
async function analyze(src: string, source: IconSource, {vector = false, blob, placeholder, service = ''}: AnalyzeOptions = {}): Promise<IconInfo | null> {
  let copy: string | null = null;
  try {
    const image = blob ?? await readBlob(src);
    const key = image && await analysisKey(image, source + service, vector).catch(() => null);
    const known = key ? (await loadAnalyses()).get(key) : undefined;
    if (known !== undefined) return known && {src, source, vector, ...known};

    if (image && !blob) copy = URL.createObjectURL(image);
    const img = await loadImage(copy ?? src);
    const pixels = samplePixels(img);
    const missing = await placeholder?.();
    if (missing && meanDifference(pixels, missing) < DEFAULT_ICON_THRESHOLD) {
      if (key) void rememberAnalysis(key, null);
      return null;
    }
    const size = vector ? VECTOR_SIZE : measureResolution(img);
    const analysis: IconAnalysis = {size, ...analyzePixels(pixels, SAMPLE_SIZE, SAMPLE_SIZE), layout: layoutOf(img)};
    if (key && missing !== null) void rememberAnalysis(key, analysis);
    return {src, source, vector, ...analysis};
  } catch {
    return null;
  } finally {
    if (copy) URL.revokeObjectURL(copy);
  }
}

// ===== "No icon" placeholders: request the icon of a site that surely doesn't exist and compare with it =====

let browserPlaceholder: Promise<Uint8ClampedArray | null> | null = null;

function getBrowserPlaceholder(): Promise<Uint8ClampedArray | null> {
  browserPlaceholder ??= loadImage(getFaviconUrl(UNKNOWN_SITE_URL, BROWSER_ICON_SIZE))
    .then(samplePixels)
    .catch(() => null);
  return browserPlaceholder;
}

// A plain promise cache: the interface doesn't depend on it, no reactivity needed
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const externalPlaceholders = new Map<string, Promise<Uint8ClampedArray | null | undefined>>();

function getExternalPlaceholder(
  logoUrl: string,
  dark: boolean,
  themed: (blob: Blob) => Promise<Blob>,
): Promise<Uint8ClampedArray | null | undefined> {
  const key = `${dark ? 'dark' : 'light'} ${logoUrl}`;
  let placeholder = externalPlaceholders.get(key);
  if (!placeholder) {
    placeholder = fetchImageBlob(logoUrl, true)
      .then(async (blob) => {
        if (!blob) return undefined;
        const url = URL.createObjectURL(await themed(blob));
        try {
          return samplePixels(await loadImage(url));
        } finally {
          URL.revokeObjectURL(url);
        }
      })
      .catch(() => null);
    externalPlaceholders.set(key, placeholder);
  }
  return placeholder;
}

// ===== Third-party services =====

/**
 * The service's image as a Blob: this way its pixels can be read (to judge quality, take the colour),
 * and the largest version extracted from an .ico. The service must allow CORS, or site access is needed
 */
async function fetchImageBlob(url: string, failWhenBusy = false): Promise<Blob | null> {
  const response = await fetch(url, {credentials: 'omit'});
  if (failWhenBusy && (response.status === 408 || response.status === 429 || response.status >= 500)) throw new Error('The service is busy');
  if (!response.ok) return null;
  const buffer = await response.arrayBuffer();
  if (isIco(buffer)) {
    const image = extractLargestIcoImage(buffer);
    return image ? new Blob([image.data], {type: image.type}) : null;
  }
  const type = response.headers.get('content-type') ?? '';
  return type.startsWith('image/') ? new Blob([buffer], {type}) : null;
}

/** Icon from a third-party service; null — the service doesn't have it */
async function loadExternalIcon(
  logoUrl: string,
  placeholderUrl: string | null,
  dark: boolean,
  themed: (blob: Blob) => Promise<Blob>,
): Promise<IconInfo | null> {
  let blob: Blob | null;
  try {
    blob = await fetchImageBlob(logoUrl);
  } catch {
    // The service doesn't allow reading the image and there's no site access: show it as is, without a quality check.
    // Treat it as no larger than a regular favicon so it isn't stretched
    try {
      const img = await loadImage(logoUrl);
      const size = Math.min(img.naturalWidth, img.naturalHeight, BROWSER_ICON_SIZE);
      return {src: logoUrl, size, source: 'external', vector: false, color: null, tinted: false, edgeColor: null, fullBleed: false, darkMonochrome: false, lightMonochrome: false, layout: null};
    } catch {
      return null;
    }
  }
  if (!blob) return null;
  blob = await themed(blob);

  const url = URL.createObjectURL(blob);
  const placeholder = placeholderUrl ? () => getExternalPlaceholder(placeholderUrl, dark, themed) : undefined;
  const info = await analyze(url, 'external', {vector: blob.type.includes('svg'), blob, placeholder, service: `@${new URL(logoUrl).host}`});
  if (!info) URL.revokeObjectURL(url);
  return info;
}

/** Icon of one site; updates reactively as it loads */
export class IconEntry {
  /** null — no icon, show a letter */
  info = $state.raw<IconInfo | null>(null);
  /** The first attempt is done: a letter can be shown instead of an empty plate */
  loaded = $state(false);

  /**
   * The icon with its light background cut out — a light-edged icon in the dark theme, "by the logo". Made on
   * request (requestCutout), square like the layout's image, so the layout's boxes fit it too
   */
  cutout = $state<string | null>(null);
  #cutoutOf: string | null = null;

  /** The site's icon changes with the theme — it's drawn again when SpeedDial's theme changes */
  schemeDependent = false;

  #generation = 0; // Drops results of a load started before reload()

  constructor(readonly pageUrl: string, readonly key: string) {}

  /**
   * Sources in order: the site icon (from the cache), a third-party service, the browser cache.
   * Then, if the cache is stale, a fresh icon from the site; it replaces the current one unless it's worse
   */
  async load(): Promise<void> {
    const generation = this.#generation;
    const isCurrent = () => generation === this.#generation;

    await icons.ready;
    const isWeb = isWebUrl(this.pageUrl);

    // 1. Site icon from the cache
    const useSiteIcons = isWeb && icons.siteIconsEnabled;
    let cached: CachedSiteIcon | undefined;
    let storageSilent = false;
    if (useSiteIcons) {
      const answer = await Promise.race([
        idbGetTogether<CachedSiteIcon>('icons', this.key).catch(() => undefined),
        new Promise<'silent'>((resolve) => setTimeout(() => resolve('silent'), STORAGE_PATIENCE)),
      ]);
      if (answer === 'silent') storageSilent = true;
      else cached = answer;
      if (cached?.blob) await this.#offerSiteIcon(cached.blob, isCurrent);
    }

    // 2. Third-party service
    const template = isWeb ? icons.logoTemplate : null;
    if (!this.info && template) {
      const {logoDevToken} = settings.current;
      const logoUrl = buildLogoUrl(template, this.pageUrl, logoDevToken);
      const placeholderUrl = buildLogoUrl(template, UNKNOWN_SITE_URL, logoDevToken);
      const {dark} = icons;
      const themed = (blob: Blob) => this.#themed(blob, dark);
      const info = logoUrl ? await loadExternalIcon(logoUrl, placeholderUrl, dark, themed) : null;
      if (!isCurrent()) return this.#discard(info);
      if (info) this.#setInfo(info);
    }

    // 3. Browser cache
    if (!this.info) {
      const info = await analyze(getFaviconUrl(this.pageUrl, BROWSER_ICON_SIZE), 'browser', {
        placeholder: getBrowserPlaceholder,
      });
      if (!isCurrent()) return;
      this.#setInfo(info);
    }
    this.loaded = true;

    // 4. Fresh site icon if the cache is stale
    if (!useSiteIcons || storageSilent) return;
    if (cached && Date.now() - cached.fetchedAt < storedIconTtl(cached)) return;

    const answer = await queued(() => fetchSiteIcon(this.pageUrl));
    if (!isCurrent()) return;
    const {entry, kept} = updateStoredIcon(cached, answer, Date.now());
    await idbSet('icons', this.key, entry).catch((error) => console.error('Failed to cache icon', error));
    if (entry.blob && !kept) await this.#offerSiteIcon(entry.blob, isCurrent);
  }

  /** Loads the icon anew; resolves once every source has been tried, including the site itself */
  reload(): Promise<void> {
    this.#generation++;
    this.#setInfo(null);
    this.loaded = false;
    return this.load().catch((error) => console.error('Failed to load icon', error));
  }

  /**
   * Asks the site for its icon again, ignoring the stored one. The current icon stays until the answer comes,
   * so tiles don't drop to small browser icons meanwhile; a complete answer replaces it even if it's smaller
   */
  async refetch(): Promise<void> {
    if (!isWebUrl(this.pageUrl) || !icons.siteIconsEnabled) return this.reload();
    const generation = ++this.#generation;
    const isCurrent = () => generation === this.#generation;
    const answer = await queued(() => fetchSiteIcon(this.pageUrl));
    if (!isCurrent()) return;
    const stored = await idbGet<CachedSiteIcon>('icons', this.key).catch(() => undefined);
    if (!isCurrent()) return;
    const {entry} = updateStoredIcon(stored, answer, Date.now());
    await idbSet('icons', this.key, entry).catch((error) => console.error('Failed to cache icon', error));
    // No site icon (any more): the usual sources, from the service or the browser
    if (!entry.blob) return this.reload();
    await this.#offerSiteIcon(entry.blob, isCurrent, true);
  }

  /** The site icon replaces the current one if it's not worse in quality (or always, when asked for anew) */
  async #offerSiteIcon(original: Blob, isCurrent: () => boolean, replace = false): Promise<void> {
    const blob = await this.#themed(original);
    const url = URL.createObjectURL(blob);
    const info = await analyze(url, 'site', {vector: blob.type.includes('svg'), blob});
    if (!isCurrent() || !info || (!replace && this.info && info.size < this.info.size)) {
      URL.revokeObjectURL(url);
      return;
    }
    this.#setInfo(info);
    this.loaded = true;
  }

  /** An SVG that switches colours with the theme is drawn for SpeedDial's theme — the same in every browser */
  async #themed(blob: Blob, dark = icons.dark): Promise<Blob> {
    if (!blob.type.includes('svg')) return blob;
    const svg = await blob.text();
    if (!dependsOnColorScheme(svg)) return blob;
    this.schemeDependent = true;
    return new Blob([fixSvgColorScheme(svg, dark)], {type: 'image/svg+xml'});
  }

  async requestCutout(): Promise<void> {
    const info = this.info;
    if (!info?.layout || this.#cutoutOf === info.src) return;
    this.#cutoutOf = info.src;
    try {
      const img = await loadImage(info.src);
      const side = Math.min(Math.max(img.naturalWidth, img.naturalHeight, CUTOUT_MIN_SIZE), CUTOUT_MAX_SIZE);
      const canvas = new OffscreenCanvas(side, side);
      const context = canvas.getContext('2d', {willReadFrequently: true})!;
      const scale = side / Math.max(img.naturalWidth, img.naturalHeight, 1);
      const width = img.naturalWidth * scale;
      const height = img.naturalHeight * scale;
      context.drawImage(img, (side - width) / 2, (side - height) / 2, width, height);
      const pixels = context.getImageData(0, 0, side, side);
      cutOutBackground(pixels.data, side, side, info.layout.edgeColor, info.vector ? 1 : scale);
      context.putImageData(pixels, 0, 0);
      const url = URL.createObjectURL(await canvas.convertToBlob({type: 'image/png'}));
      if (this.info !== info) return URL.revokeObjectURL(url);
      this.cutout = url;
    } catch (error) {
      console.error('Failed to cut out the icon background', error);
    }
  }

  #setInfo(info: IconInfo | null): void {
    if (this.cutout && this.info?.src !== info?.src) {
      URL.revokeObjectURL(this.cutout);
      this.cutout = null;
      this.#cutoutOf = null;
    }
    // Free the memory of the previous image if it was loaded as a Blob
    if (this.info?.src.startsWith('blob:') && this.info.src !== info?.src) URL.revokeObjectURL(this.info.src);
    this.info = info;
  }

  #discard(info: IconInfo | null): void {
    if (info?.src.startsWith('blob:')) URL.revokeObjectURL(info.src);
  }
}

class IconsStore {
  /** Icon loading waits for the settings: icon sources depend on them */
  ready: Promise<void>;

  #entries = new Map<string, IconEntry>();
  #resolveReady!: () => void;
  #systemDark = new MediaQuery('(prefers-color-scheme: dark)');

  constructor() {
    this.ready = new Promise((resolve) => {
      this.#resolveReady = resolve;
    });
  }

  /** Site icons are enabled in the settings and site access is granted */
  get siteIconsEnabled(): boolean {
    return settings.current.siteIcons && permissions.siteAccess;
  }

  /** URL template of the chosen third-party service; null — none chosen */
  get logoTemplate(): string | null {
    const {logoService, externalLogoUrl, logoDevToken} = settings.current;
    return logoTemplate(logoService, externalLogoUrl, logoDevToken);
  }

  async start(settingsLoaded: Promise<unknown>): Promise<void> {
    void loadAnalyses();
    // Icon sources depend on both settings and permissions: without them the first load would be wasted
    await Promise.all([settingsLoaded.catch(() => undefined), permissions.ready]);
    this.#resolveReady();

    // Icon sources changed — reload. With a delay: the service URL and key are typed letter by letter
    let previous = this.#sourceKey();
    let timer: ReturnType<typeof setTimeout> | undefined;
    $effect.root(() => {
      $effect(() => {
        const key = this.#sourceKey();
        clearTimeout(timer);
        if (key === previous) return;
        timer = setTimeout(() => {
          previous = key;
          this.reloadAll();
        }, SOURCE_CHANGE_DELAY);
      });

      // Light and dark switched: only icons that depend on the theme are drawn again
      let wasDark = this.dark;
      $effect(() => {
        const dark = this.dark;
        if (dark === wasDark) return;
        wasDark = dark;
        for (const entry of this.#entries.values()) if (entry.schemeDependent) void entry.reload();
      });
    });
  }

  /** SpeedDial's theme is dark: chosen in the settings, or following a dark system */
  get dark(): boolean {
    const {theme} = settings.current;
    return theme === 'dark' || (theme === 'auto' && this.#systemDark.current);
  }

  /** Icons are shared by all pages of one site */
  get(pageUrl: string): IconEntry {
    const key = isWebUrl(pageUrl) ? new URL(pageUrl).origin : pageUrl;
    let entry = this.#entries.get(key);
    if (!entry) {
      entry = new IconEntry(pageUrl, key);
      this.#entries.set(key, entry);
      entry.load().catch((error) => console.error('Failed to load icon', error));
    }
    return entry;
  }

  /** Forget the stored site icon and load it again; resolves when the new icon is in place */
  async refresh(pageUrl: string): Promise<void> {
    const entry = this.get(pageUrl);
    await idbDelete('icons', entry.key);
    await entry.reload();
  }

  reloadAll(): void {
    for (const entry of this.#entries.values()) void entry.reload();
  }

  /** Removes all icons loaded from sites */
  async clearSiteIcons(): Promise<void> {
    await Promise.all([idbClear('icons'), forgetAnalyses()]);
    this.reloadAll();
  }

  /** "Load site icons again": everything stored is outdated, but stays until the site answers */
  async refetchSiteIcons(): Promise<void> {
    await idbUpdateAll<CachedSiteIcon>('icons', (stored) => ({...stored, fetchedAt: 0}));
    for (const entry of this.#entries.values()) void entry.refetch();
  }

  #sourceKey(): string {
    return JSON.stringify([this.siteIconsEnabled, this.logoTemplate, this.logoTemplate && settings.current.logoDevToken]);
  }
}

export const icons = new IconsStore();
