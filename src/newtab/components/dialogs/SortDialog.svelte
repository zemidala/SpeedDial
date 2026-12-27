<script lang="ts">
  import {sortFolder} from '../../../lib/bookmarkActions';
  import {t} from '../../../lib/i18n/index.svelte';
  import {SORT_ORDERS, type SortOrder, TYPE_ORDERS, type TypeOrder} from '../../../lib/settings/schema';
  import type {FolderRef} from '../../../lib/ui.svelte';
  import Dropdown from '../ui/Dropdown.svelte';
  import Modal from '../ui/Modal.svelte';

  // Permanently sorts the folder's contents in the browser
  let {folder, onclose}: {folder: FolderRef; onclose: () => void} = $props();

  const formId = $props.id();
  const orders = SORT_ORDERS.filter((order) => order !== 'none');

  let order = $state<SortOrder>('title');
  let typeOrder = $state<TypeOrder>('foldersFirst');
  let error = $state('');
  let sorting = $state(false);

  async function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    sorting = true;
    error = '';
    try {
      await sortFolder(folder.id, order, typeOrder);
      onclose();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      sorting = false;
    }
  }
</script>

<Modal title={t.sort.title(folder.title)} {onclose}>
  <form id={formId} class="sort-form" {onsubmit}>
    <label class="sort-form__label" for="{formId}-order">{t.sort.order}</label>
    <Dropdown
      id="{formId}-order"
      value={order}
      options={orders.map((value) => ({value, label: t.sort.orders[value]}))}
      onchange={(value) => (order = value as typeof order)}
    />

    <label class="sort-form__label" for="{formId}-type">{t.sort.types}</label>
    <Dropdown
      id="{formId}-type"
      value={typeOrder}
      options={TYPE_ORDERS.map((value) => ({value, label: t.sort.typeOrders[value]}))}
      onchange={(value) => (typeOrder = value as typeof typeOrder)}
    />

    <p class="sort-form__hint">{t.sort.hint}</p>
    {#if error}
      <p class="sort-form__error" role="alert">{error}</p>
    {/if}
  </form>

  {#snippet footer()}
    <button type="button" class="button" onclick={onclose}>{t.common.cancel}</button>
    <button type="submit" class="button button--primary" form={formId} disabled={sorting}>{t.sort.submit}</button>
  {/snippet}
</Modal>

<style>
  .sort-form {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sort-form__label {
    margin-top: 12px;
    color: var(--text-muted);
    font-size: 0.875rem;
  }

  .sort-form__hint {
    margin: 12px 0 0;
    color: var(--text-muted);
    font-size: 0.8125rem;
    line-height: 1.4;
    line-height: round(1.4em, 4px);
  }

  .sort-form__error {
    margin: 0;
    color: var(--danger-ink);
    font-size: 0.8125rem;
  }
</style>
