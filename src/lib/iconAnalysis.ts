import type {PixelAnalysis} from './color';
import type {IconLayout} from './iconLayout';
import {idbDelete, idbGet, idbUpdate} from './idb';

export interface IconAnalysis extends PixelAnalysis {
  size: number;
  layout: IconLayout | null;
}

interface StoredAnalyses {
  version: number;
  items: Record<string, IconAnalysis | null>;
}

const FILE_KEY = 'icon-analysis';
export const ANALYSIS_VERSION = 2;
export const MAX_ANALYSES = 2000;
const SAVE_DELAY = 300;

export const STORAGE_PATIENCE = 1000;

const known = new Map<string, IconAnalysis | null>();
let reading: Promise<unknown> | null = null;
let pending: Record<string, IconAnalysis | null> = {};
let saving = false;
let generation = 0;

export async function loadAnalyses(): Promise<Map<string, IconAnalysis | null>> {
  const started = generation;
  reading ??= Promise.race([
    idbGet<StoredAnalyses>('files', FILE_KEY)
      .then((stored) => {
        if (stored?.version !== ANALYSIS_VERSION || started !== generation) return;
        for (const [key, analysis] of Object.entries(stored.items)) if (!known.has(key)) known.set(key, analysis);
      })
      .catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, STORAGE_PATIENCE)),
  ]);
  await reading;
  return known;
}

export async function forgetAnalyses(): Promise<void> {
  generation++;
  known.clear();
  pending = {};
  await idbDelete('files', FILE_KEY);
}

export async function analysisKey(image: Blob, source: string, vector: boolean): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await image.arrayBuffer());
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${source}:${vector ? 'vector' : 'raster'}:${hash}`;
}

export function mergeAnalyses(stored: StoredAnalyses | undefined, added: StoredAnalyses['items']): StoredAnalyses {
  const items = {...(stored?.version === ANALYSIS_VERSION ? stored.items : {}), ...added};
  return {version: ANALYSIS_VERSION, items: Object.fromEntries(Object.entries(items).slice(-MAX_ANALYSES))};
}

async function save(): Promise<void> {
  const started = generation;
  const added = pending;
  pending = {};
  saving = false;
  try {
    await idbUpdate<StoredAnalyses>('files', FILE_KEY, (stored) => mergeAnalyses(stored, added), true);
  } catch (error) {
    if (started === generation) pending = {...added, ...pending};
    throw error;
  }
}

export async function rememberAnalysis(key: string, analysis: IconAnalysis | null): Promise<void> {
  (await loadAnalyses()).set(key, analysis);
  pending[key] = analysis;
  if (saving) return;
  saving = true;
  setTimeout(() => {
    save().catch((error) => console.error('Failed to save icon analyses', error));
  }, SAVE_DELAY);
}
