import {afterEach, describe, expect, it, vi} from 'vitest';
import {syncContextMenu} from './contextMenu';

function fakeChrome() {
  const menu = new Map<string, chrome.contextMenus.CreateProperties>();
  const errors: string[] = [];
  const bar = {id: '1', title: 'Bar', folderType: 'bookmarks-bar', children: [{id: '10', title: 'Games', children: []}]};
  vi.stubGlobal('chrome', {
    contextMenus: {
      removeAll: async () => {
        menu.clear();
      },
      create: (properties: chrome.contextMenus.CreateProperties) => {
        const id = String(properties.id);
        if (menu.has(id)) errors.push(`duplicate id ${id}`);
        else if (properties.parentId && !menu.has(String(properties.parentId))) errors.push(`no parent for ${id}`);
        menu.set(id, properties);
      },
    },
    bookmarks: {
      getTree: () => new Promise((resolve) => setTimeout(() => resolve([{id: '0', title: '', children: [bar]}]), 20)),
      getChildren: async (id: string) => (id === '0' ? [bar] : bar.children),
    },
    storage: {
      local: {get: async () => ({})},
      sync: {get: async () => ({})},
    },
  });
  return {menu, errors};
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('syncContextMenu', () => {
  it('rebuilds started at the same time do not mix their items', async () => {
    const {menu, errors} = fakeChrome();
    await Promise.all([syncContextMenu(), syncContextMenu(), syncContextMenu()]);
    expect(errors).toEqual([]);
    expect([...menu.values()].filter((item) => item.parentId === 'add-to-folder').map((item) => item.title))
      .toEqual(['Bar', 'Games', undefined, 'Other folder…']);
  });
});
