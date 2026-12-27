<script lang="ts">
  import {tick} from 'svelte';
  import {anchoredPopup} from './anchoredPopup';
  import Icon from './Icon.svelte';
  import OptionList, {type ListOption} from './OptionList.svelte';

  let {id, value, options, label, placeholder, invalid, title, disabled, class: className = '', onchange}: {
    id?: string;
    value: string;
    options: ListOption[];
    /** Accessible name when there's no <label for={id}> */
    label?: string;
    /** Shown when value isn't among the options */
    placeholder?: string;
    invalid?: boolean;
    title?: string;
    disabled?: boolean;
    class?: string;
    onchange: (value: string) => void;
  } = $props();

  const MAX_HEIGHT = 360;

  let open = $state(false);
  let field: HTMLButtonElement;
  let popup: HTMLDivElement;
  let list = $state<OptionList>();
  const popupId = $props.id();
  const anchored = anchoredPopup(() => field, () => popup, () => hide(false), MAX_HEIGHT);

  const selected = $derived(options.find((option) => option.value === value));
  const name = $derived(label ?? (id ? document.querySelector(`label[for="${id}"]`)?.textContent?.trim() : undefined) ?? '');

  async function show() {
    if (open || disabled) return;
    open = true;
    anchored.open();
    await tick();
    anchored.place();
    list?.focus();
  }

  function hide(returnFocus: boolean) {
    if (!open) return;
    open = false;
    anchored.close();
    if (returnFocus) field.focus();
  }

  function onfocusout(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (next && !popup.contains(next) && next !== field) hide(false);
  }

  function select(next: string) {
    hide(true);
    if (next !== value) onchange(next);
  }

  function onfieldkeydown(event: KeyboardEvent) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      void show();
    }
  }
</script>

<button
  bind:this={field}
  {id}
  type="button"
  class="input dropdown {className}"
  class:dropdown--open={open}
  role="combobox"
  aria-haspopup="listbox"
  aria-expanded={open}
  aria-controls={popupId}
  aria-label={label}
  aria-invalid={invalid || undefined}
  data-value={value}
  {title}
  {disabled}
  onclick={() => (open ? hide(true) : show())}
  onkeydown={onfieldkeydown}
>
  <span class="dropdown__value" style:font-family={selected?.font}>{selected?.label ?? placeholder ?? ''}</span>
  <Icon name="chevronDown" size={16} class="dropdown__arrow"/>
</button>

<div bind:this={popup} id={popupId} class="dropdown__popup" popover="manual" {onfocusout}>
  {#if open}
    <OptionList bind:this={list} {options} {value} label={name} onselect={select} oncancel={() => hide(true)}/>
  {/if}
</div>

<style>
  .dropdown {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-right: 8px;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }

  .dropdown:hover:not(:disabled) {
    background: var(--field-hover);
  }

  .dropdown:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .dropdown--open {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .dropdown__value {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dropdown :global(.dropdown__arrow) {
    flex-shrink: 0;
    color: var(--text-muted);
  }

  .dropdown__popup {
    position: fixed;
    inset: auto;
    width: calc-size(max-content, round(up, size, 4px));
    margin: 0;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-raised);
  }

  .dropdown__popup:popover-open {
    display: flex;
    flex-direction: column;
  }
</style>
