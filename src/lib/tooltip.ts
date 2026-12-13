const SHOW_DELAY = 400;
const TOUCH_DELAY = 500;
const GAP = 8;
const EDGE = 8;
const TIP_ID = 'ui-tip';

let tip: HTMLDivElement | null = null;
let target: HTMLElement | null = null;
let pending: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function tipText(element: HTMLElement): string {
  if (element.hasAttribute('title')) {
    const text = element.getAttribute('title') ?? '';
    element.removeAttribute('title');
    if (text) {
      element.dataset.tip = text;
      if (!element.getAttribute('aria-label') && !element.textContent?.trim()) element.setAttribute('aria-label', text);
    } else {
      delete element.dataset.tip;
    }
  }
  return element.dataset.tip ?? '';
}

function render(element: HTMLDivElement, text: string) {
  const [first, ...rest] = text.split('\n');
  element.replaceChildren();
  if (rest.length === 0) {
    element.textContent = first;
    return;
  }
  const heading = document.createElement('b');
  heading.textContent = first;
  element.append(heading, ...rest.map((line) => {
    const row = document.createElement('span');
    row.textContent = line;
    return row;
  }));
}

function show(element: HTMLElement) {
  pending = null;
  const text = tipText(element);
  if (!text || !element.isConnected) return;
  if (!tip) {
    tip = document.createElement('div');
    tip.id = TIP_ID;
    tip.className = 'ui-tip';
    tip.setAttribute('role', 'tooltip');
    tip.popover = 'manual';
  }
  const host = [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.body;
  if (tip.parentElement !== host) host.append(tip);
  render(tip, text);
  if (tip.matches(':popover-open')) tip.hidePopover();
  tip.showPopover();
  const box = element.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  const viewport = document.documentElement;
  const left = Math.max(EDGE, Math.min(viewport.clientWidth - width - EDGE, box.left + box.width / 2 - width / 2));
  let top = box.bottom + GAP;
  if (top + height > viewport.clientHeight - EDGE && box.top - height - GAP > EDGE) top = box.top - height - GAP;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
  target = element;
  element.setAttribute('aria-describedby', TIP_ID);
}

function hide() {
  clearTimeout(timer);
  timer = undefined;
  pending = null;
  if (tip?.matches(':popover-open')) tip.hidePopover();
  target?.removeAttribute('aria-describedby');
  target = null;
}

const tipFor = (event: Event) => (event.target as Element | null)?.closest?.<HTMLElement>('[title], [data-tip]') ?? null;

export function installTooltips(): void {
  new MutationObserver((records) => {
    for (const record of records) {
      const element = record.target as HTMLElement;
      if (!element.hasAttribute('title') || (element !== target && element !== pending)) continue;
      tipText(element);
      if (element === target && tip) {
        if (element.dataset.tip) render(tip, element.dataset.tip);
        else hide();
      }
    }
  }).observe(document.documentElement, {attributes: true, attributeFilter: ['title'], subtree: true});

  document.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch') return;
    const element = tipFor(event);
    if (element === target || element === pending) return;
    hide();
    if (!element) return;
    tipText(element);
    pending = element;
    timer = setTimeout(() => show(element), SHOW_DELAY);
  });
  document.addEventListener('pointerout', (event) => {
    if (!target && !pending) return;
    const next = event.relatedTarget as Node | null;
    const current = target ?? pending;
    if (!next || !current?.contains(next)) hide();
  });
  document.addEventListener('focusin', (event) => {
    const element = tipFor(event);
    if (element?.matches(':focus-visible')) show(element);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', (event) => {
    hide();
    if (event.pointerType !== 'touch') return;
    const element = tipFor(event);
    if (element) timer = setTimeout(() => show(element), TOUCH_DELAY);
  });
  document.addEventListener('pointerup', (event) => {
    if (event.pointerType === 'touch' && !target) clearTimeout(timer);
  });
  addEventListener('scroll', () => {
    if (target) hide();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });
}
