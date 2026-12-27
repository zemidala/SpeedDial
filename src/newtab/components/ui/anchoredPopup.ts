const GAP = 4;
const EDGE = 8;

export interface AnchoredPopup {
  open(): void;
  close(): void;
  place(): void;
}

export function anchoredPopup(
  field: () => HTMLElement,
  popup: () => HTMLElement,
  dismiss: () => void,
  maxHeight?: number,
): AnchoredPopup {
  function place() {
    const box = field().getBoundingClientRect();
    const element = popup();
    const viewport = document.documentElement;
    const below = viewport.clientHeight - box.bottom - GAP - EDGE;
    const above = box.top - GAP - EDGE;
    element.style.minWidth = `${Math.round(box.width)}px`;
    element.style.maxWidth = `${viewport.clientWidth - 2 * EDGE}px`;
    if (maxHeight) element.style.maxHeight = `${Math.min(maxHeight, Math.max(below, above))}px`;
    const height = element.offsetHeight;
    const upwards = height > below && above > below;
    element.style.top = `${Math.round(upwards ? box.top - GAP - height : box.bottom + GAP)}px`;
    element.style.left = `${Math.round(Math.max(EDGE, Math.min(box.left, viewport.clientWidth - EDGE - element.offsetWidth)))}px`;
  }

  function onOutside(event: PointerEvent) {
    const target = event.target as Node;
    if (!popup().contains(target) && !field().contains(target)) dismiss();
  }

  function onScroll(event: Event) {
    if (!popup().contains(event.target as Node)) place();
  }

  return {
    place,
    open() {
      popup().showPopover();
      place();
      addEventListener('pointerdown', onOutside, true);
      addEventListener('scroll', onScroll, true);
      addEventListener('resize', dismiss);
    },
    close() {
      popup().hidePopover();
      removeEventListener('pointerdown', onOutside, true);
      removeEventListener('scroll', onScroll, true);
      removeEventListener('resize', dismiss);
    },
  };
}
