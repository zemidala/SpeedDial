<script lang="ts" module>
  import {MediaQuery} from 'svelte/reactivity';
  import {devicePixelRatio} from 'svelte/reactivity/window';

  const systemHighContrast = new MediaQuery('(prefers-contrast: more)');
  const VECTOR_LIMIT = 8192;
</script>

<script lang="ts">
  import {betterInverted, hashColor, hasLightText, mixColors} from '../../../lib/color';
  import {type IconEntry, icons} from '../../../lib/icons.svelte';
  import {settings} from '../../../lib/settings/store.svelte';
  import {siteName} from '../../../lib/url';

  // plate — icon on a plate; fill — no plate, large (the tile fills the area around it); smart — "by the logo":
  // the whole picture area takes after the icon (see iconLayout.ts); cell — fills a folder preview cell;
  // mini — small, next to the name
  let {entry, appearance = 'plate', surface = 'panel'}: {
    entry: IconEntry;
    appearance?: 'plate' | 'fill' | 'smart' | 'cell' | 'mini';
    surface?: 'panel' | 'page' | 'tile' | 'folder';
  } = $props();

  const info = $derived(entry.info);
  // Letter and colour come from the site name: for ru.wikipedia.org it's W, not R
  const host = $derived(siteName(entry.pageUrl));
  const letter = $derived((host.charAt(0) || '?').toUpperCase());
  const showLetter = $derived(!info && entry.loaded);

  // An icon with its own background (like apple-touch-icon) fills the whole plate; on a large tile — only a large one
  // Without a plate ("fill") such an icon is shown whole as a rounded square, like an app icon — its own colours,
  // the same in every browser
  const cover = $derived(Boolean(info?.fullBleed && (
    ((appearance === 'plate' || appearance === 'fill') && info.source !== 'browser' && info.size >= 96)
    || appearance === 'cell'
  )));

  // A black logo on a transparent background (GitHub's) vanishes on a dark tile: without a light plate under it
  // (large icons without a plate, small ones next to names) it's drawn light in the dark theme
  const onPlate = $derived(appearance === 'plate' || appearance === 'cell');
  const surfaceColor = $derived.by(() => {
    const {tileColor, folderColor, background, backgroundColor, contrast} = settings.current;
    if (appearance !== 'mini' || surface === 'tile') return tileColor;
    if (surface === 'folder') {
      const paleCell = !icons.dark && contrast !== 'high'
        && !(contrast === 'auto' && systemHighContrast.current);
      return folderColor && paleCell ? mixColors(folderColor, '#ffffff', 0.43) : folderColor;
    }
    return surface === 'page' && background === 'color' ? backgroundColor : null;
  });
  const onDark = $derived(!onPlate && (surfaceColor ? hasLightText(surfaceColor) : icons.dark));
  const darkPlate = $derived.by(() => (onPlate || (appearance === 'smart' && smartMode === 'plate'))
    && icons.dark && Boolean(info?.darkMonochrome || info?.lightMonochrome));
  const lighten = $derived(Boolean(info?.darkMonochrome)
    && (onPlate ? darkPlate : surfaceColor ? betterInverted('dark', info!.color, surfaceColor) : onDark));
  const darken = $derived(Boolean(info?.lightMonochrome)
    && (onPlate ? !darkPlate : surfaceColor ? betterInverted('light', info!.color, surfaceColor) : !onDark));

  // Never stretched beyond its real pixels — otherwise it gets blurry
  const maxSize = $derived(info ? `${Math.max(16, Math.floor((info.vector ? VECTOR_LIMIT : info.size) / (devicePixelRatio.current ?? 1)))}px` : undefined);

  // ===== "By the logo" =====
  /** How far a seamless icon's fade reaches into it, at most — a share of its side */
  const MAX_FADE = 0.12;
  const layout = $derived(appearance === 'smart' ? info?.layout ?? null : null);
  /**
   * seamless — the area takes the icon's edge colour; logo — a plate of the logo's colour; app — the icon whole,
   * its own outline kept; photo — covers the area; a light-edged icon in the dark theme (a light area would glare): cutout —
   * its background cut out, the drawing on the tile itself; shape — its own shape, stretched to the size of a plate,
   * is the plate (if asked for, or if the drawing is dark and needs the light background); pale — a logo seen only on
   * a pale plate, in the dark theme: a pale plate-sized square, not a whole pale tile; plate — an icon whose pixels
   * couldn't be read
   */
  const smartMode = $derived.by(() => {
    // The browser's cached favicon is small (16–32 px, often already upscaled): it can't be blown up to the tile,
    // so it's on a plate, as in the default style. Small site icons aren't taken at all (MIN_USEFUL_SIZE)
    if (!layout || info?.source === 'browser') return 'plate';
    // A light icon would glare among dark tiles: its background is cut out, or it stands on its own shape
    if ((layout.kind === 'seamless' || layout.kind === 'app') && layout.lightEdge && onDark) {
      if (!layout.uniformEdge) return 'shape';
      return settings.current.iconShapePlate || layout.darkDrawing ? 'shape' : 'cutout';
    }
    if (layout.kind === 'logo' && onDark && layout.plateFor.dark === 'light' && !lighten) return 'pale';
    return layout.kind;
  });
  $effect(() => {
    if (smartMode === 'cutout') void entry.requestCutout();
  });
  const smartBackground = $derived.by(() => {
    if (!layout) return undefined;
    if (smartMode === 'seamless') {
      const gradient = layout.edgeGradient;
      return gradient ? `linear-gradient(${gradient[0]}, ${gradient[1]})` : layout.edgeColor;
    }
    if (smartMode !== 'logo') return undefined;
    const theme = onDark ? 'dark' : 'light';
    const plate = smartLighten ? 'dark' : layout.plateFor[theme];
    // A colourless logo that's seen on its own theme's plate needs no plate: a grey one is just a square a shade
    // off the tile. The other theme's plate stays — without it the logo isn't seen (white YouTube on a light tile)
    return plate === theme && !layout.tinted ? undefined : layout.plates[plate];
  });
  // A black logo in the dark theme: a pale plate would glare, so it's drawn light on the dark plate, as in "fill"
  const smartLighten = $derived(smartMode === 'plate' ? darkPlate && Boolean(info?.darkMonochrome) : smartMode === 'logo' && lighten);
  const smartDarken = $derived(smartMode === 'plate' && !darkPlate && Boolean(info?.lightMonochrome));
  /** What's sized and centred: the drawing inside a seamless icon, the visible part of a logo */
  const smartBox = $derived(layout ? (smartMode === 'cutout' ? layout.contentBox : layout.box) : null);
  /**
   * A seamless icon fades out over its margins (between its edge and the drawing, at most MAX_FADE of it): an edge
   * a shade off the tile — a gradient, a vignette — doesn't show as a square
   */
  const fadeMask = $derived.by(() => {
    if (smartMode !== 'seamless' || !layout) return undefined;
    const {box, contentBox: drawing} = layout;
    const width = (margin: number) => Math.max(0, Math.min(margin * 0.8, MAX_FADE));
    const percent = (value: number) => `${(value * 100).toFixed(2)}%`;
    const ramp = (direction: string, from: number, to: number, start: number, end: number) =>
      `linear-gradient(${direction}, transparent ${percent(from)}, #000 ${percent(from + width(start))}, ` +
      `#000 ${percent(to - width(end))}, transparent ${percent(to)})`;
    const right = box.x + box.w;
    const bottom = box.y + box.h;
    return `${ramp('to right', box.x, right, drawing.x - box.x, right - drawing.x - drawing.w)}, ` +
      ramp('to bottom', box.y, bottom, drawing.y - box.y, bottom - drawing.y - drawing.h);
  });
</script>

{#if appearance === 'smart'}
  <!-- The image is a square: the layout's boxes are fractions of it. Sizes are worked out in CSS from the boxes -->
  <span
    aria-hidden="true"
    class="site-icon-smart site-icon-smart--{showLetter ? 'letter' : smartMode}"
    class:site-icon-smart--loading={!info && !entry.loaded}
    class:site-icon-smart--lighten={smartLighten}
    class:site-icon-smart--darken={smartDarken}
    style:background={showLetter ? hashColor(host) : smartBackground}
    style:--icon-max={maxSize}
    style:--box-x={smartBox?.x}
    style:--box-y={smartBox?.y}
    style:--box-w={smartBox?.w}
    style:--box-h={smartBox?.h}
    style:--box-area={smartBox ? Math.sqrt(smartBox.w * smartBox.h) : undefined}
  >
    {#if info}
      {#if smartMode === 'app'}
        <span class="site-icon-smart__app"><img class="site-icon-smart__image" src={info.src} alt=""></span>
      {:else if smartMode === 'shape'}
        <span class="site-icon-smart__shape"><img class="site-icon-smart__image" src={info.src} alt=""></span>
      {:else if smartMode === 'cutout'}
        {#if entry.cutout}<img class="site-icon-smart__image" src={entry.cutout} alt="">{/if}
      {:else if smartMode === 'pale'}
        <span class="site-icon-smart__plate" style:background={layout?.plates.light}>
          <img class="site-icon-smart__image" src={info.src} alt="">
        </span>
      {:else if smartMode === 'plate'}
        <span class="site-icon-smart__plate" class:site-icon-smart__plate--cover={info.fullBleed} class:site-icon-smart__plate--dark={darkPlate}>
          <img class="site-icon-smart__image" src={info.src} alt="">
        </span>
      {:else}
        <img class="site-icon-smart__image" src={info.src} alt="" style:mask-image={fadeMask}>
      {/if}
    {:else if showLetter}
      <span class="site-icon-smart__letter">{letter}</span>
    {/if}
  </span>
{:else}

<!-- The icon is decorative: the site name is always next to it -->
<span
  aria-hidden="true"
  class="site-icon site-icon--{appearance}"
  class:site-icon--cover={cover}
  class:site-icon--letter={showLetter}
  class:site-icon--loading={!info && !entry.loaded}
  class:site-icon--lighten={lighten}
  class:site-icon--dark-plate={darkPlate}
  class:site-icon--darken={darken}
  class:site-icon--pale={info?.lightMonochrome}
  class:site-icon--ink={info?.darkMonochrome}
  class:site-icon--own-background={info?.fullBleed}
  style:--letter-color={showLetter ? hashColor(host) : undefined}
  style:--icon-max={maxSize}
>
  {#if info}
    <img class="site-icon__image" src={info.src} alt="">
  {:else if showLetter}
    <span class="site-icon__letter">{letter}</span>
  {/if}
</span>
{/if}

<style>
  .site-icon {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    aspect-ratio: 1;
  }

  .site-icon__image {
    display: block;
    aspect-ratio: 1;
    object-fit: contain;
  }

  /* The logo turns an even light grey: first all black, then inverted — no tint from its original dark shade */
  .site-icon--lighten .site-icon__image {
    filter: brightness(0) invert(0.9);
  }

  .site-icon--darken .site-icon__image,
  .site-icon-smart--darken .site-icon-smart__image {
    filter: brightness(0) invert(0.12);
  }

  :global(.page--background-image :is(.tile--title-bottom-outside, .tile--title-top-outside) .tile__title) .site-icon--pale .site-icon__image {
    filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.8));
  }

  :global(.page--background-image :is(.tile--title-bottom-outside, .tile--title-top-outside) .tile__title) .site-icon--ink .site-icon__image {
    filter: brightness(0) invert(0.9) drop-shadow(0 1px 2px rgb(0 0 0 / 0.8));
  }

  .site-icon__letter {
    color: #fff;
    font-weight: 600;
    line-height: 1;
    text-box: trim-both cap alphabetic;
    user-select: none;
  }

  /* ===== On a plate ===== */
  .site-icon--plate {
    /* Size comes from --site-icon-size (e.g. in the services menu), otherwise a share of the tile area height */
    height: var(--site-icon-size, calc(var(--icon-scale) * 1%));
    max-width: 90%;
    overflow: hidden;
    border-radius: 22%;
    background: var(--plate-bg);
    box-shadow: 0 1px 3px var(--shadow-color);
  }

  .site-icon--plate .site-icon__image {
    width: min(62%, var(--icon-max));
  }

  .site-icon--plate.site-icon--cover .site-icon__image {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .site-icon--plate.site-icon--letter {
    background: var(--letter-color);
  }

  .site-icon--plate .site-icon__letter {
    font-size: clamp(14px, calc(var(--icon-scale) * 0.3cqi), 52px);
  }

  /* ===== Fill ===== */
  .site-icon--fill {
    height: calc(var(--icon-scale) * 1%);
    max-width: 100%;
  }

  .site-icon--fill .site-icon__image {
    width: min(100%, var(--icon-max));
  }

  /* A logo without its own background (often an SVG with no margins, like GitHub's) gets breathing room —
     otherwise it runs into the tile's edges, while icons with their own background have margins drawn in */
  .site-icon--fill:not(.site-icon--own-background) .site-icon__image {
    width: min(78%, var(--icon-max));
  }

  /* An icon with its own background, whole, as an app icon: a rounded square on the tile's own background.
     Its colours come straight from the image — nothing is guessed around it, nothing is cut off */
  .site-icon--fill.site-icon--cover {
    overflow: hidden;
    border-radius: 18%;
  }

  .site-icon--fill.site-icon--cover .site-icon__image {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .site-icon--fill .site-icon__letter {
    font-size: clamp(16px, calc(var(--icon-scale) * 0.5cqi), 120px);
  }

  /* ===== By the logo: the whole picture area of the tile =====
     The drawing (or the visible part of a logo) is sized by its area — sqrt(w·h) is 0.88 × icon size % of the height
     (44% by default), so a small icon with wide margins and one without them weigh the same; within 80% of the width
     and 64% of the height, and not blown up past the image's real pixels */
  .site-icon-smart {
    position: absolute;
    inset: 0;
    overflow: hidden;
    container-type: size;
    --side: min(
      calc(var(--icon-scale) * 0.88cqh / var(--box-area, 1)),
      calc(80cqw / var(--box-w, 1)),
      calc(64cqh / var(--box-h, 1)),
      var(--icon-max, 100cqh)
    );
  }

  /* A seamless icon is drawn whole, the size of a plate — its drawing keeps its proportion in it (YouTube's play
     button isn't blown up to the whole tile); the tile only carries its background on */
  .site-icon-smart--seamless {
    --side: min(
      calc(var(--icon-scale) * 1.16cqh / var(--box-area, 1)),
      calc(90cqw / var(--box-w, 1)),
      calc(70cqh / var(--box-h, 1)),
      var(--icon-max, 100cqh)
    );
  }

  .site-icon-smart--seamless .site-icon-smart__image,
  .site-icon-smart--cutout .site-icon-smart__image,
  .site-icon-smart--logo .site-icon-smart__image {
    position: absolute;
    left: calc(50cqw - (var(--box-x) + var(--box-w) / 2) * var(--side));
    top: calc(50cqh - (var(--box-y) + var(--box-h) / 2) * var(--side));
    width: var(--side);
    height: var(--side);
    object-fit: contain;
  }

  .site-icon-smart--seamless .site-icon-smart__image {
    mask-composite: intersect;
  }

  .site-icon-smart--lighten .site-icon-smart__image {
    filter: brightness(0) invert(0.9);
  }

  .site-icon-smart--photo .site-icon-smart__image {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* Any other shape — a circle, a rounded square, a busy background: the icon whole, as an app icon, on the tile */
  .site-icon-smart__app,
  .site-icon-smart__plate {
    position: absolute;
    left: 50%;
    top: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    height: min(calc(var(--icon-scale) * 1.2cqh), 72cqh);
    aspect-ratio: 1;
    overflow: hidden;
    transform: translate(-50%, -50%);
  }

  /* Whole, it's not blown up past the image's real pixels either — a small favicon would turn into squares */
  .site-icon-smart__app,
  .site-icon-smart__plate--cover {
    max-height: var(--icon-max, none);
  }

  .site-icon-smart__app {
    border-radius: 20%;
  }

  .site-icon-smart__app .site-icon-smart__image,
  .site-icon-smart__plate--cover .site-icon-smart__image {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* The icon's own shape as the plate: its visible part fills a plate-sized square. Sharp corners get rounded
     like a plate; a rounded square or a circle keeps its own outline */
  .site-icon-smart__shape {
    position: absolute;
    left: 50%;
    top: 50%;
    height: min(calc(var(--icon-scale) * 1.16cqh), 70cqh, calc(var(--icon-max, 100cqh) * var(--box-area, 1)));
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: 22%;
    transform: translate(-50%, -50%);
    container-type: size;
  }

  .site-icon-smart__shape .site-icon-smart__image {
    position: absolute;
    left: calc(-100cqw * var(--box-x) / var(--box-w));
    top: calc(-100cqh * var(--box-y) / var(--box-h));
    width: calc(100cqw / var(--box-w));
    height: calc(100cqh / var(--box-h));
    max-width: none;
  }

  .site-icon-smart__plate {
    height: min(calc(var(--icon-scale) * 1.16cqh), 70cqh);
    border-radius: 22%;
    background: var(--plate-bg);
    box-shadow: 0 1px 3px var(--shadow-color);
  }

  .site-icon-smart__plate:not(.site-icon-smart__plate--cover) .site-icon-smart__image {
    width: min(62%, var(--icon-max));
    object-fit: contain;
  }

  .site-icon-smart--letter {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .site-icon-smart__letter {
    color: #fff;
    font-size: clamp(16px, calc(var(--icon-scale) * 0.9cqh), 120px);
    font-weight: 600;
    line-height: 1;
    text-box: trim-both cap alphabetic;
    user-select: none;
  }

  .site-icon-smart--loading::after {
    position: absolute;
    inset: 0;
    background: color-mix(in oklab, var(--text) 8%, transparent);
    content: '';
    opacity: 0;
    animation: skeleton-pulse 1.4s ease-in-out 0.15s infinite;
  }

  /* ===== Fills a folder preview cell: the same size as the subfolder icon =====
     A square by the cell's shorter side (the cell is a size container) — not stretched in tall or wide cells */
  .site-icon--cell {
    width: min(72cqw, 72cqh);
    height: min(72cqw, 72cqh);
    overflow: hidden;
    /* A light plate, as on large tiles; one-colour logos (GitHub, X) get a dark one in the dark theme */
    border-radius: 22%;
    background: var(--plate-bg);
    /* Letter size follows the icon size */
    container-type: size;
  }

  .site-icon--cell .site-icon__image {
    width: min(78%, var(--icon-max));
  }

  .site-icon--cell.site-icon--cover .site-icon__image {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .site-icon--cell.site-icon--letter {
    background: var(--letter-color);
  }

  .site-icon--cell .site-icon__letter {
    font-size: 60cqh;
  }

  /* ===== Small ===== */
  .site-icon--mini {
    width: 16px;
    height: 16px;
  }

  .site-icon--mini .site-icon__image {
    width: 100%;
  }

  .site-icon--mini.site-icon--letter {
    border-radius: 4px;
    background: var(--letter-color);
  }

  /* ===== Still loading: a softly pulsing plate =====
     It fades in after a short delay (skeleton-pulse in tile.css): an icon from the cache appears without a flash */
  .site-icon--loading {
    position: relative;
  }

  /* Plates and cells are rounded already; without a plate the placeholder is an app-icon square */
  .site-icon--fill.site-icon--loading {
    border-radius: 18%;
  }

  .site-icon--mini.site-icon--loading {
    border-radius: 4px;
  }

  .site-icon--loading::after {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: color-mix(in oklab, var(--text) 12%, transparent);
    content: '';
    opacity: 0;
    animation: skeleton-pulse 1.4s ease-in-out 0.15s infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .site-icon--loading::after,
    .site-icon-smart--loading::after {
      opacity: 0.6;
      animation: none;
    }
  }

  .site-icon--mini .site-icon__letter {
    font-size: 0.625rem;
  }

  .site-icon--dark-plate,
  .site-icon-smart__plate--dark {
    background: var(--plate-dark-bg);
    box-shadow: 0 1px 3px var(--shadow-color), inset 0 0 0 1px rgb(255 255 255 / 0.1);
  }

  @supports (width: round(down, 1px, 1px)) {
    .site-icon--plate .site-icon__letter {
      font-size: round(down, clamp(14px, var(--icon-scale) * 0.3cqi, 52px), 2px);
    }

    .site-icon--fill .site-icon__letter {
      font-size: round(down, clamp(16px, var(--icon-scale) * 0.5cqi, 120px), 2px);
    }

    .site-icon-smart__letter {
      font-size: round(down, clamp(16px, var(--icon-scale) * 0.9cqh, 120px), 2px);
    }

    .site-icon--plate {
      height: var(--site-icon-size, round(down, var(--icon-scale) * 1%, 4px));
    }

    .site-icon--fill {
      height: round(down, var(--icon-scale) * 1%, 4px);
    }

    .site-icon--plate:not(.site-icon--letter, .site-icon--loading) {
      max-height: max(48px, round(down, var(--icon-max) * 1.625, 4px));
    }

    .site-icon--plate.site-icon--cover:not(.site-icon--letter, .site-icon--loading),
    .site-icon--fill.site-icon--cover {
      max-height: round(down, var(--icon-max), 4px);
    }

    .site-icon--cell.site-icon--cover .site-icon__image {
      width: round(down, min(100%, var(--icon-max)), 2px);
      height: auto;
    }

    .site-icon-smart__plate:not(.site-icon-smart__plate--cover) {
      max-height: max(48px, round(down, var(--icon-max) * 1.625, 4px));
    }

    .site-icon--plate:not(.site-icon--cover) .site-icon__image {
      width: round(down, min(62%, var(--icon-max)), 4px);
    }

    .site-icon--fill:not(.site-icon--cover) .site-icon__image {
      width: round(down, min(100%, var(--icon-max)), 4px);
    }

    .site-icon-smart__shape .site-icon-smart__image {
      left: round(-100cqw * var(--box-x) / var(--box-w), 1px);
      top: round(-100cqh * var(--box-y) / var(--box-h), 1px);
      width: round(100cqw / var(--box-w), 1px);
      height: round(100cqh / var(--box-h), 1px);
    }

    .site-icon--fill:not(.site-icon--own-background) .site-icon__image {
      width: round(down, min(78%, var(--icon-max)), 4px);
    }

    .site-icon--cell {
      width: round(down, min(72cqw, 72cqh), 4px);
      height: round(down, min(72cqw, 72cqh), 4px);
    }

    .site-icon--cell:not(.site-icon--cover) .site-icon__image {
      width: round(down, min(78%, var(--icon-max)), 2px);
    }

    .site-icon-smart {
      --side: round(down, min(
        calc(var(--icon-scale) * 0.88cqh / var(--box-area, 1)),
        calc(80cqw / var(--box-w, 1)),
        calc(64cqh / var(--box-h, 1)),
        var(--icon-max, 100cqh)
      ), 4px);
    }

    .site-icon-smart--seamless {
      --side: round(down, min(
        calc(var(--icon-scale) * 1.16cqh / var(--box-area, 1)),
        calc(90cqw / var(--box-w, 1)),
        calc(70cqh / var(--box-h, 1)),
        var(--icon-max, 100cqh)
      ), 4px);
    }

    .site-icon-smart--seamless .site-icon-smart__image,
    .site-icon-smart--cutout .site-icon-smart__image,
    .site-icon-smart--logo .site-icon-smart__image {
      left: round(50cqw - (var(--box-x) + var(--box-w) / 2) * var(--side), 1px);
      top: round(50cqh - (var(--box-y) + var(--box-h) / 2) * var(--side), 1px);
    }

    .site-icon-smart__app {
      height: round(down, min(var(--icon-scale) * 1.2cqh, 72cqh, var(--icon-max, 100cqh)), 4px);
    }

    .site-icon-smart__plate {
      height: round(down, min(var(--icon-scale) * 1.16cqh, 70cqh), 4px);
    }

    .site-icon-smart__plate:not(.site-icon-smart__plate--cover) .site-icon-smart__image {
      width: round(down, min(62%, var(--icon-max)), 4px);
    }

    .site-icon-smart__shape {
      height: round(down, min(var(--icon-scale) * 1.16cqh, 70cqh, var(--icon-max, 100cqh) * var(--box-area, 1)), 4px);
    }
  }
</style>
