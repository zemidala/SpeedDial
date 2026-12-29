<script lang="ts">
  import {t} from '../../../lib/i18n/index.svelte';
  import {hideNotice, notice, runNoticeAction} from '../../../lib/notice.svelte';
  import Icon from './Icon.svelte';

  // Error notification in the corner of the screen. Shown in the topmost open modal dialog
  // (or on the page if there are none): everything outside a modal dialog can't be clicked
</script>

{#if notice.message}
  <div class="notice notice--{notice.kind}" role={notice.kind === 'error' ? 'alert' : 'status'}>
    <p class="notice__message">{notice.message}</p>
    {#if notice.action}
      <button type="button" class="notice__action" onclick={runNoticeAction}>{notice.action.label}</button>
    {/if}
    <button type="button" class="notice__close" aria-label={t.notice.close} onclick={hideNotice}>
      <Icon name="close" size={16}/>
    </button>
  </div>
{/if}

<style>
  .notice {
    position: fixed;
    right: 16px;
    bottom: calc(16px + var(--shelves-height, 0px));
    z-index: 2000;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: max-content;
    width: calc-size(max-content, round(up, size, 4px));
    max-width: min(440px, calc(100vw - 32px));
    max-width: min(440px, calc(round(down, 100vw, 4px) - 32px));
    padding: 8px 8px 8px 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow-raised);
    font-size: 0.875rem;
    font-weight: normal;
    line-height: 1.45;
    line-height: round(1.45em, 4px);
    text-align: left;
  }

  .notice--error {
    border-color: var(--danger);
  }

  .notice--info {
    border-color: var(--accent);
  }

  .notice__message {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 4px 0;
    overflow-wrap: anywhere;
  }

  .notice__action {
    flex-shrink: 0;
    width: calc-size(auto, round(up, size, 4px));
    padding: 4px 12px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .notice__action:hover {
    background: var(--surface-hover);
  }

  .notice__close {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    height: calc(1lh + 8px);
    padding: 0;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--text-muted);
    font: inherit;
    cursor: pointer;
  }

  .notice__close:hover {
    background: var(--surface-hover);
    color: var(--text);
  }
</style>
