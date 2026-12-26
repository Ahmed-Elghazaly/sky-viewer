/** Tiny DOM helpers. All text goes through textContent, never innerHTML. */

export function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}

/** Like byId, but checks the element's type at runtime instead of casting. */
export function byIdOf<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = byId(id);
  if (!(el instanceof type)) throw new Error(`#${id} is not a ${type.name}`);
  return el;
}

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string>> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (k === 'className') el.className = v;
    else el.setAttribute(k, v);
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** Shows one panel at a time and restores focus when it closes. */
export class PanelManager {
  private open: { panel: HTMLElement; opener: HTMLElement | null } | null = null;

  constructor(private readonly onChange?: (id: string | null) => void) {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.open) this.close();
    });
  }

  toggle(panel: HTMLElement, opener: HTMLElement | null): void {
    if (this.open?.panel === panel) this.close();
    else this.show(panel, opener);
  }

  show(panel: HTMLElement, opener: HTMLElement | null): void {
    this.close();
    panel.hidden = false;
    opener?.setAttribute('aria-expanded', 'true');
    this.open = { panel, opener };
    panel.querySelector<HTMLElement>('[autofocus], input, button')?.focus({ preventScroll: true });
    this.onChange?.(panel.id);
  }

  close(): void {
    if (!this.open) return;
    const { panel, opener } = this.open;
    panel.hidden = true;
    opener?.setAttribute('aria-expanded', 'false');
    opener?.focus({ preventScroll: true });
    this.open = null;
    this.onChange?.(null);
  }

  get current(): string | null {
    return this.open?.panel.id ?? null;
  }
}

const toastQueue: { message: string; ms: number }[] = [];
let toastShowing = false;

function showNextToast(): void {
  const next = toastQueue.shift();
  const el = byId('toast');
  if (!next) {
    toastShowing = false;
    el.classList.remove('show');
    return;
  }
  toastShowing = true;
  setText(el, next.message);
  el.classList.add('show');
  setTimeout(showNextToast, next.ms);
}

/**
 * A short, polite status message (announced by screen readers). Messages
 * queue rather than overwrite each other, so none is lost when two arrive
 * together; a repeat of a queued message is dropped.
 */
export function toast(message: string, ms = 5200): void {
  if (toastQueue.some((t) => t.message === message)) return;
  toastQueue.push({ message, ms });
  if (!toastShowing) showNextToast();
}
