<script lang="ts" module>
  export interface ListOption {
    value: string;
    label: string;
    depth?: number;
    count?: number;
    font?: string;
    disabled?: boolean;
  }

  export const SEARCH_FROM = 12;
  const PAGE_STEP = 8;
  const TYPEAHEAD_RESET = 600;
</script>

<script lang="ts">
  import {onMount, tick} from 'svelte';
  import {t} from '../../../lib/i18n/index.svelte';
  import Icon from './Icon.svelte';

  let {options, value, label, search = options.length >= SEARCH_FROM, onselect, oncancel}: {
    options: ListOption[];
    value: string;
    label: string;
    search?: boolean;
    onselect: (value: string) => void;
    oncancel?: () => void;
  } = $props();

  const id = $props.id();
  let query = $state('');
  let active = $state(-1);
  let listElement: HTMLElement;
  let searchElement = $state<HTMLInputElement>();
  let typed = '';
  let typedTimer: ReturnType<typeof setTimeout> | undefined;

  const shown = $derived.by(() => {
    const needle = query.trim().toLocaleLowerCase();
    return needle ? options.filter((option) => option.label.toLocaleLowerCase().includes(needle)) : options;
  });
  const optionId = (option: ListOption) => `${id}-${options.indexOf(option)}`;
  const activeId = $derived(shown[active] ? optionId(shown[active]) : undefined);

  function firstEnabled(from: number, step: 1 | -1): number {
    for (let index = from; index >= 0 && index < shown.length; index += step) {
      if (!shown[index].disabled) return index;
    }
    return -1;
  }

  async function setActive(index: number) {
    if (index < 0) return;
    active = index;
    await tick();
    const item = listElement?.querySelector<HTMLElement>(`[id="${optionId(shown[index])}"]`);
    if (!listElement || !item) return;
    const top = item.offsetTop - listElement.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < listElement.scrollTop) listElement.scrollTop = top;
    else if (bottom > listElement.scrollTop + listElement.clientHeight) listElement.scrollTop = bottom - listElement.clientHeight;
  }

  function resetActive() {
    const selected = shown.findIndex((option) => option.value === value && !option.disabled);
    active = selected >= 0 ? selected : firstEnabled(0, 1);
    void setActive(active);
  }

  onMount(resetActive);

  export function focus() {
    (searchElement ?? listElement).focus();
  }

  function choose(option: ListOption | undefined) {
    if (option && !option.disabled) onselect(option.value);
  }

  function move(step: 1 | -1, distance = 1) {
    let index = active;
    for (let moved = 0; moved < distance; moved++) {
      const next = firstEnabled(index + step, step);
      if (next < 0) break;
      index = next;
    }
    void setActive(index < 0 ? firstEnabled(step === 1 ? 0 : shown.length - 1, step) : index);
  }

  function typeahead(key: string) {
    clearTimeout(typedTimer);
    typedTimer = setTimeout(() => (typed = ''), TYPEAHEAD_RESET);
    typed += key.toLocaleLowerCase();
    const start = typed.length === 1 ? active + 1 : active;
    const order = [...shown.keys()].map((offset) => (start + offset) % shown.length);
    const match = order.find((index) => !shown[index].disabled && shown[index].label.trim().toLocaleLowerCase().startsWith(typed));
    if (match !== undefined) void setActive(match);
  }

  function onkeydown(event: KeyboardEvent) {
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    switch (event.key) {
      case 'ArrowDown':
        handled();
        move(1);
        break;
      case 'ArrowUp':
        handled();
        move(-1);
        break;
      case 'PageDown':
        handled();
        move(1, PAGE_STEP);
        break;
      case 'PageUp':
        handled();
        move(-1, PAGE_STEP);
        break;
      case 'Home':
        if (event.target === searchElement) break;
        handled();
        void setActive(firstEnabled(0, 1));
        break;
      case 'End':
        if (event.target === searchElement) break;
        handled();
        void setActive(firstEnabled(shown.length - 1, -1));
        break;
      case 'Enter':
        handled();
        choose(shown[active]);
        break;
      case ' ':
        if (event.target === searchElement) break;
        handled();
        choose(shown[active]);
        break;
      case 'Escape':
        if (!oncancel) break;
        handled();
        oncancel();
        break;
      default:
        if (!search && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          handled();
          typeahead(event.key);
        }
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="option-list" {onkeydown}>
  {#if search}
    <input
      bind:this={searchElement}
      class="option-list__search"
      type="text"
      role="searchbox"
      placeholder={t.common.find}
      aria-label={t.common.find}
      aria-controls="{id}-list"
      aria-activedescendant={activeId}
      bind:value={query}
      oninput={resetActive}
    >
  {/if}
  <div
    bind:this={listElement}
    id="{id}-list"
    class="option-list__scroll"
    role="listbox"
    aria-label={label}
    tabindex={search ? -1 : 0}
    aria-activedescendant={search ? undefined : activeId}
  >
    {#each shown as option, index (option.value)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div
        id={optionId(option)}
        tabindex="-1"
        class="option-list__option"
        class:option-list__option--active={index === active}
        role="option"
        data-value={option.value}
        aria-selected={option.value === value}
        aria-disabled={option.disabled || undefined}
        style:padding-left={option.depth ? `${8 + option.depth * 20}px` : undefined}
        style:font-family={option.font}
        onpointermove={(event) => (event.movementX || event.movementY) && !option.disabled && index !== active && (active = index)}
        onmousedown={(event) => event.preventDefault()}
        onclick={() => choose(option)}
      >
        <span class="option-list__mark">
          {#if option.value === value}
            <Icon name="check" size={16}/>
          {/if}
        </span>
        <span class="option-list__label">{option.label}</span>
        {#if option.count !== undefined}
          <span class="option-list__count">{option.count}</span>
        {/if}
      </div>
    {:else}
      <p class="option-list__empty">{t.common.nothingFound}</p>
    {/each}
  </div>
</div>

<style>
  .option-list {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .option-list__search {
    flex-shrink: 0;
    height: 32px;
    margin-bottom: 4px;
    padding: 0 8px;
    border: 1px solid var(--field-border);
    border-radius: var(--radius-small);
    background: var(--field-bg);
  }

  .option-list__search:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }

  .option-list__scroll {
    min-height: 0;
    overflow: auto;
    scrollbar-width: thin;
    scrollbar-color: color-mix(in oklab, var(--text) 30%, transparent) transparent;
  }

  .option-list__scroll:focus-visible {
    outline: none;
  }

  .option-list__option {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 0 8px;
    border-radius: var(--radius-small);
    cursor: pointer;
  }

  .option-list__option--active {
    background: var(--surface-hover);
  }

  .option-list__scroll:focus-visible .option-list__option--active,
  .option-list__search:focus-visible ~ .option-list__scroll .option-list__option--active {
    box-shadow: inset 0 0 0 1px var(--field-border);
  }

  .option-list__option[aria-selected='true'] {
    font-weight: 600;
  }

  .option-list__option[aria-disabled='true'] {
    color: var(--text-muted);
    cursor: default;
  }

  .option-list__mark {
    display: flex;
    flex-shrink: 0;
    width: 16px;
    color: var(--accent-ink);
  }

  .option-list__label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .option-list__count {
    margin-left: auto;
    padding-left: 16px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .option-list__option--active .option-list__count {
    color: var(--text);
  }

  .option-list__empty {
    margin: 0;
    padding: 8px;
    color: var(--text-muted);
  }
</style>
