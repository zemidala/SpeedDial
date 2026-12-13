<script lang="ts">
  let {value, max, class: className = ''}: {value?: number; max: number; class?: string} = $props();

  const share = $derived(value === undefined || max <= 0 ? undefined : Math.min(1, Math.max(0, value / max)));
</script>

<div
  class="progress {className}"
  class:progress--busy={share === undefined}
  role="progressbar"
  aria-valuemin={0}
  aria-valuemax={max}
  aria-valuenow={value}
>
  <span class="progress__fill" style:width={share === undefined ? undefined : `${share * 100}%`}></span>
</div>

<style>
  .progress {
    position: relative;
    overflow: hidden;
    height: 4px;
    border-radius: 2px;
    background: color-mix(in oklab, var(--text) 20%, transparent);
  }

  .progress__fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: inherit;
    background: var(--accent-fill);
    transition: width 0.2s;
  }

  .progress--busy .progress__fill {
    width: 30%;
    animation: progress-busy 1.2s ease-in-out infinite;
  }

  @keyframes progress-busy {
    from {
      left: -30%;
    }

    to {
      left: 100%;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .progress--busy .progress__fill {
      left: 0;
      width: 100%;
      opacity: 0.5;
      animation: none;
    }
  }
</style>
