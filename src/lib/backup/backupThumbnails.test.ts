import {beforeEach, describe, expect, it, vi} from 'vitest';
import {DEFAULT_SETTINGS} from '../settings/schema';
import type {StoredThumbnail} from '../thumbnails/storage';
import {type BookmarksApi, createBackup, parseBackup, restoreBookmarks} from './backup';

const stored = vi.hoisted(() => new Map<string, unknown>());

vi.mock('../idb', () => ({
  idbGet: async (_store: string, key: string) => stored.get(key),
  idbSet: async (_store: string, key: string, value: unknown) => void stored.set(key, value),
  idbUpdate: async (_store: string, key: string, change: (value: unknown) => unknown) => {
    const next = change(stored.get(key));
    if (next === undefined) return false;
    stored.set(key, next);
    return true;
  },
  idbDelete: async () => undefined,
  idbClear: async () => undefined,
}));

function bookmarks(url: string | null): BookmarksApi {
  const children = url ? [{id: '10', parentId: '1', title: 'Page', url, syncing: false}] : [];
  return {
    getTree: async () => [{id: '0', title: '', syncing: false, children: [{id: '1', title: 'Bar', syncing: false, children}]}],
    getChildren: async () => [],
    create: async ({title = '', url}) => ({id: '20', title, url, syncing: false}),
    removeTree: async () => undefined,
  };
}

const thumbnail = (rest: Partial<StoredThumbnail>): StoredThumbnail =>
  ({blob: new Blob(['picture'], {type: 'image/jpeg'}), source: 'capture', ...rest});

async function throughBackup(): Promise<unknown> {
  const backup = await createBackup({includeImages: true}, bookmarks('https://page.example/'), {...DEFAULT_SETTINGS});
  stored.clear();
  await restoreBookmarks(parseBackup(JSON.stringify(backup)), 'replace', bookmarks(null));
  return stored.get('20');
}

describe('thumbnails in a backup', () => {
  beforeEach(() => stored.clear());

  it('keep where they are from and when they were made', async () => {
    stored.set('10', thumbnail({source: 'page', updatedAt: 1000}));
    expect(await throughBackup()).toMatchObject({source: 'page', updatedAt: 1000});
  });

  it('without a date (older backups) stay without one, not dated by the restore', async () => {
    stored.set('10', thumbnail({}));
    expect(await throughBackup()).toMatchObject({source: 'capture', updatedAt: undefined});
  });
});
