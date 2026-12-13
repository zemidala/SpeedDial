<script lang="ts">
  import {bookmarks, enabledVirtualFolders} from '../../../lib/bookmarks.svelte';
  import {ROOT_FOLDER_ID} from '../../../lib/constants';
  import {type FolderOption, getFolderOptions} from '../../../lib/folders';
  import {t} from '../../../lib/i18n/index.svelte';
  import Dropdown from '../ui/Dropdown.svelte';

  let options = $state.raw<FolderOption[] | null>(null);

  // The folder list updates together with the bookmarks
  $effect(() => {
    void bookmarks.items;
    let cancelled = false;
    getFolderOptions()
      .then((result) => {
        if (!cancelled) options = result;
      })
      .catch((error) => console.error('Failed to load folders', error));
    return () => {
      cancelled = true;
    };
  });

  // The open place isn't in the list (it's gone, or the browser has no folders) — the list asks for a choice
  const known = $derived(
    bookmarks.folderId === ROOT_FOLDER_ID
      || options?.some((option) => option.id === bookmarks.folderId)
      || enabledVirtualFolders().some((folder) => folder.id === bookmarks.folderId),
  );
  const emptyHome = $derived(bookmarks.folderId === ROOT_FOLDER_ID && !bookmarks.items.some((item) => !item.url));
  const missing = $derived(options !== null && bookmarks.loaded && (!known || emptyHome));
</script>

<Dropdown
  class="folder-select"
  label={t.header.folder}
  invalid={missing}
  title={missing ? t.common.chooseFolder : undefined}
  value={missing ? '' : bookmarks.folderId}
  placeholder={t.common.chooseFolder}
  options={[
    {value: ROOT_FOLDER_ID, label: t.common.home},
    ...(options ?? []).map((option) => ({
      value: option.id,
      label: option.title,
      depth: option.depth,
      count: option.bookmarkCount,
    })),
    ...enabledVirtualFolders().map((folder) => ({value: folder.id, label: folder.title})),
  ]}
  onchange={(value) => bookmarks.navigate(value)}
/>

<style>
  /* As wide as the round buttons above, as tall as the search field. A list is as wide as its longest folder name
     by itself; width 0 keeps the names from widening the column, min-width stretches it to the column's width */
  :global(.folder-select) {
    width: 0;
    min-width: 100%;
    height: 44px;
    padding-block: 0;
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }
</style>
