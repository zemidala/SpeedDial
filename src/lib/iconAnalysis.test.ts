import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {IconAnalysis} from './iconAnalysis';

const files = vi.hoisted(() => new Map<string, unknown>());

vi.mock('./idb', () => ({
  idbGet: async (_store: string, key: string) => files.get(key),
  idbDelete: async (_store: string, key: string) => void files.delete(key),
  idbUpdate: async (_store: string, key: string, change: (value: unknown) => unknown) => {
    files.set(key, change(files.get(key)));
    return true;
  },
}));

const analysis = (size: number): IconAnalysis => ({
  size, color: null, tinted: false, edgeColor: null, fullBleed: false, darkMonochrome: false, lightMonochrome: false, layout: null,
});

async function newTab() {
  vi.resetModules();
  return import('./iconAnalysis');
}

describe('icon analyses kept between tabs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    files.clear();
  });

  it('the next tab knows what this one found out, "no icon" included', async () => {
    const first = await newTab();
    await first.rememberAnalysis('a', analysis(64));
    await first.rememberAnalysis('b', null);
    await vi.runAllTimersAsync();

    const known = await (await newTab()).loadAnalyses();
    expect(known.get('a')).toEqual(analysis(64));
    expect(known.get('b')).toBeNull();
    expect(known.get('c')).toBeUndefined();
  });

  it('forgetting leaves nothing behind', async () => {
    const tab = await newTab();
    await tab.rememberAnalysis('a', analysis(1));
    await vi.runAllTimersAsync();
    await tab.rememberAnalysis('b', analysis(2));
    await tab.forgetAnalyses();
    await vi.runAllTimersAsync();
    expect((await tab.loadAnalyses()).size).toBe(0);
    expect((await (await newTab()).loadAnalyses()).size).toBe(0);
  });

  it('two tabs saving at once keep each other\'s results', async () => {
    const [first, second] = [await newTab(), await newTab()];
    await first.rememberAnalysis('a', analysis(1));
    await second.rememberAnalysis('b', analysis(2));
    await vi.runAllTimersAsync();
    expect([...(await (await newTab()).loadAnalyses()).keys()].sort()).toEqual(['a', 'b']);
  });

  it('results of another version of the analysis are dropped', async () => {
    const {ANALYSIS_VERSION, loadAnalyses, mergeAnalyses} = await newTab();
    const old = {version: ANALYSIS_VERSION - 1, items: {a: analysis(1)}};
    files.set('icon-analysis', old);
    expect((await loadAnalyses()).size).toBe(0);
    expect(mergeAnalyses(old, {b: analysis(2)}).items).toEqual({b: analysis(2)});
  });

  it('the oldest go when there are too many', async () => {
    const {ANALYSIS_VERSION, MAX_ANALYSES, mergeAnalyses} = await newTab();
    const items = Object.fromEntries(Array.from({length: MAX_ANALYSES}, (_, i) => [`k${i}`, null]));
    const merged = mergeAnalyses({version: ANALYSIS_VERSION, items}, {fresh: null}).items;
    expect(Object.keys(merged)).toHaveLength(MAX_ANALYSES);
    expect('k0' in merged).toBe(false);
    expect('fresh' in merged).toBe(true);
  });

  it('the same picture has one key; its source and kind are part of it', async () => {
    const {analysisKey} = await newTab();
    const key = (text: string, source = 'site', vector = false) => analysisKey(new Blob([text]), source, vector);
    expect(await key('one')).toBe(await key('one'));
    expect(new Set([await key('one'), await key('two'), await key('one', 'browser'), await key('one', 'site', true)]).size).toBe(4);
  });
});
