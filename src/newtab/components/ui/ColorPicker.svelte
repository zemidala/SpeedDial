<script lang="ts" module>
  export const SWATCHES = ['#d13438', '#ff6a14', '#c19c00', '#107c10', '#008575', '#0066cc', '#1d4dff', '#8a3fd1'];
  const FINE = 0.01;
  const COARSE = 0.1;
</script>

<script lang="ts">
  import {tick, untrack} from 'svelte';
  import {type Hsv, hexToHsv, hsvToHex, normalizeHex} from '../../../lib/color';
  import {t} from '../../../lib/i18n/index.svelte';
  import {anchoredPopup} from './anchoredPopup';
  import Icon from './Icon.svelte';

  let {id, value, shown, emptyLabel, label, resetDisabled, onchange, onreset}: {
    id?: string;
    value: string;
    shown: string;
    emptyLabel: string;
    label: string;
    resetDisabled: boolean;
    onchange: (hex: string) => void;
    onreset: () => void;
  } = $props();

  let open = $state(false);
  let field: HTMLButtonElement;
  let popup: HTMLDivElement;
  let area = $state<HTMLDivElement>();
  let hsv = $state<Hsv>({h: 0, s: 0, v: 0});
  const popupId = $props.id();
  const anchored = anchoredPopup(() => field, () => popup, () => hide(false));
  const hex = $derived(hsvToHex(hsv));
  let code = $derived(hex);

  $effect(() => {
    const next = normalizeHex(shown);
    untrack(() => {
      if (next && next !== hsvToHex(hsv)) hsv = hexToHsv(next);
    });
  });

  async function show() {
    if (open) return;
    hsv = hexToHsv(shown);
    open = true;
    anchored.open();
    await tick();
    anchored.place();
    area?.focus();
  }

  function hide(returnFocus: boolean) {
    if (!open) return;
    open = false;
    anchored.close();
    if (returnFocus) field.focus();
  }

  function apply(next: Hsv) {
    hsv = next;
    const nextHex = hsvToHex(next);
    if (nextHex !== normalizeHex(shown) || !value) onchange(nextHex);
  }

  const clamp = (number: number) => Math.min(1, Math.max(0, number));

  function fromPointer(event: PointerEvent, element: HTMLElement, set: (x: number, y: number) => void) {
    const box = element.getBoundingClientRect();
    set(clamp((event.clientX - box.left) / box.width), clamp((event.clientY - box.top) / box.height));
  }

  function drag(event: PointerEvent, set: (x: number, y: number) => void) {
    const element = event.currentTarget as HTMLElement;
    element.setPointerCapture(event.pointerId);
    element.focus();
    fromPointer(event, element, set);
    const move = (moved: PointerEvent) => fromPointer(moved, element, set);
    const stop = () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', stop);
      element.removeEventListener('pointercancel', stop);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', stop);
    element.addEventListener('pointercancel', stop);
  }

  const setArea = (x: number, y: number) => apply({...hsv, s: x, v: 1 - y});
  const setHue = (x: number) => apply({...hsv, h: Math.min(359, x * 360)});

  function onareakeydown(event: KeyboardEvent) {
    const step = event.shiftKey ? COARSE : FINE;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    apply({...hsv, s: clamp(hsv.s + move[0]), v: clamp(hsv.v + move[1])});
  }

  function onhuekeydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 10 : 1;
    const targets: Record<string, number> = {
      ArrowLeft: hsv.h - step,
      ArrowDown: hsv.h - step,
      ArrowRight: hsv.h + step,
      ArrowUp: hsv.h + step,
      Home: 0,
      End: 359,
    };
    if (!(event.key in targets)) return;
    event.preventDefault();
    apply({...hsv, h: Math.min(359, Math.max(0, targets[event.key]))});
  }

  function oncodeinput() {
    const parsed = normalizeHex(code);
    if (parsed && parsed !== hex) apply(hexToHsv(parsed));
  }

  function oncodekeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    oncodeinput();
    hide(true);
  }

  function onpopupkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    hide(true);
  }

  function onfocusout(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (next && !popup.contains(next) && next !== field) hide(false);
  }

  function onfieldkeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      void show();
    }
  }
</script>

<button
  bind:this={field}
  {id}
  type="button"
  class="input color-field"
  class:color-field--open={open}
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-controls={popupId}
  onclick={() => (open ? hide(true) : show())}
  onkeydown={onfieldkeydown}
>
  <span class="color-field__chip" style:background={shown}></span>
  <span class="color-field__code" class:color-field__code--empty={!value}>{value || emptyLabel}</span>
  <Icon name="chevronDown" size={16} class="color-field__arrow"/>
</button>

<div
  bind:this={popup}
  id={popupId}
  class="color-picker"
  popover="manual"
  role="dialog"
  tabindex="-1"
  aria-label={label}
  onkeydown={onpopupkeydown}
  {onfocusout}
>
  {#if open}
    <div
      bind:this={area}
      class="color-picker__area"
      role="slider"
      tabindex="0"
      aria-label={t.colorPicker.area}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(hsv.s * 100)}
      aria-valuetext={hex}
      style:--hue={hsv.h}
      onpointerdown={(event) => drag(event, setArea)}
      onkeydown={onareakeydown}
    >
      <span class="color-picker__handle" style:--x="{hsv.s * 100}%" style:--y="{(1 - hsv.v) * 100}%" style:background={hex}></span>
    </div>
    <div
      class="color-picker__hue"
      role="slider"
      tabindex="0"
      aria-label={t.colorPicker.hue}
      aria-valuemin={0}
      aria-valuemax={359}
      aria-valuenow={Math.round(hsv.h)}
      onpointerdown={(event) => drag(event, setHue)}
      onkeydown={onhuekeydown}
    >
      <span class="color-picker__handle color-picker__handle--hue" style:--x="{(hsv.h / 359) * 100}%" style:--hue={hsv.h}></span>
    </div>
    <div class="color-picker__swatches">
      {#each SWATCHES as swatch (swatch)}
        <button
          type="button"
          class="color-picker__swatch"
          style:background={swatch}
          aria-label={swatch}
          aria-pressed={swatch === hex}
          onclick={() => apply(hexToHsv(swatch))}
        ></button>
      {/each}
    </div>
    <div class="color-picker__foot">
      <input
        class="input color-picker__code"
        type="text"
        spellcheck="false"
        autocomplete="off"
        aria-label={t.colorPicker.code}
        bind:value={code}
        oninput={oncodeinput}
        onkeydown={oncodekeydown}
        onblur={() => (code = hex)}
      >
      <button type="button" class="button" disabled={resetDisabled} onclick={onreset}>{t.common.reset}</button>
    </div>
  {/if}
</div>

<style>
  .color-field {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 8px;
    width: auto;
    width: calc-size(auto, round(up, size, 4px));
    min-width: 152px;
    padding: 0 8px;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }

  .color-field:hover {
    background: var(--field-hover);
  }

  .color-field--open {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .color-field__chip {
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1px var(--border);
  }

  .color-field__code {
    flex: 1;
    font-variant-numeric: tabular-nums;
  }

  .color-field__code--empty {
    color: var(--text);
  }

  .color-field :global(.color-field__arrow) {
    flex-shrink: 0;
    color: var(--text-muted);
  }

  .color-picker {
    position: fixed;
    inset: auto;
    width: 272px;
    margin: 0;
    padding: 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-raised);
  }

  .color-picker:popover-open {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .color-picker__area {
    position: relative;
    height: 140px;
    border-radius: var(--radius-small);
    background:
      linear-gradient(to top, #000, transparent),
      linear-gradient(to right, #fff, hsl(var(--hue) 100% 50%));
    cursor: crosshair;
    touch-action: none;
  }

  .color-picker__hue {
    position: relative;
    height: 12px;
    border-radius: 8px;
    background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
    cursor: pointer;
    touch-action: none;
  }

  .color-picker__area:focus-visible,
  .color-picker__hue:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .color-picker__handle {
    position: absolute;
    top: var(--y);
    left: var(--x);
    width: 16px;
    height: 16px;
    margin: -8px 0 0 -8px;
    border: 2px solid #fff;
    border-radius: 50%;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.4);
    pointer-events: none;
  }

  .color-picker__handle--hue {
    top: 50%;
    background: hsl(var(--hue) 100% 50%);
  }

  @supports (width: round(down, 1px, 1px)) {
    .color-picker__handle {
      left: round(var(--x), 1px);
    }

    .color-picker__handle:not(.color-picker__handle--hue) {
      top: round(var(--y), 1px);
    }
  }

  .color-picker__swatches {
    display: grid;
    grid-template-columns: repeat(8, 24px);
    gap: 8px;
  }

  .color-picker__swatch {
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1px var(--border);
    cursor: pointer;
  }

  .color-picker__swatch[aria-pressed='true'],
  .color-picker__swatch:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .color-picker__foot {
    display: flex;
    gap: 8px;
  }

  .color-picker__code {
    flex: 1;
    min-width: 0;
    font-variant-numeric: tabular-nums;
  }
</style>
