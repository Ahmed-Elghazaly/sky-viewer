/** The card that opens when you tap an object: live facts and upcoming passes. */
import type { Pass } from '../astro/passes';
import { byId, h, setText } from './dom';
import { formatDirection, formatWhen } from './format';
import { compassPoint } from '../astro/coordinates';

export interface DetailContent {
  readonly key: string;
  readonly kind: string;
  readonly title: string;
  readonly status: string;
  readonly facts: readonly (readonly [string, string])[];
}

export class DetailCard {
  readonly root = byId('detail');
  private readonly kind = byId('detail-kind');
  private readonly title = byId('detail-title');
  private readonly status = byId('detail-status');
  private readonly facts = byId('detail-facts');
  private readonly passesBox = byId('detail-passes');
  private readonly passList = byId('pass-list');
  private currentKey: string | null = null;
  private factEls: HTMLElement[] = [];

  constructor(onClose: () => void, onGoto: () => void) {
    byId('detail-close').addEventListener('click', onClose);
    byId('detail-goto').addEventListener('click', onGoto);
  }

  get key(): string | null {
    return this.currentKey;
  }

  show(content: DetailContent): void {
    const isNew = content.key !== this.currentKey;
    this.currentKey = content.key;
    this.root.hidden = false;
    setText(this.kind, content.kind);
    setText(this.title, content.title);
    setText(this.status, content.status);
    if (isNew || this.factEls.length !== content.facts.length) {
      this.facts.replaceChildren();
      this.factEls = content.facts.map(([label]) => {
        const dd = h('dd');
        this.facts.append(h('div', {}, h('dt', {}, label), dd));
        return dd;
      });
      this.passesBox.hidden = true;
    }
    content.facts.forEach(([, value], i) => {
      const el = this.factEls[i];
      if (el) setText(el, value);
    });
  }

  showPasses(passes: readonly Pass[] | null, now: Date, emptyText: string): void {
    this.passesBox.hidden = false;
    this.passList.replaceChildren();
    if (!passes || passes.length === 0) {
      this.passList.append(
        h('li', {}, h('span', { className: 'pass-meta' }, passes ? emptyText : 'Working out passes…')),
      );
      return;
    }
    for (const p of passes) {
      const minutes = Math.max(1, Math.round((p.set.time.getTime() - p.rise.time.getTime()) / 60_000));
      this.passList.append(
        h(
          'li',
          {},
          h('span', { className: 'pass-when' }, `${formatWhen(p.rise.time, now)}, for ${minutes} min`),
          h(
            'span',
            { className: `pass-tag${p.visible ? ' visible' : ''}` },
            p.visible ? 'Visible' : 'Not visible',
          ),
          h(
            'span',
            { className: 'pass-meta' },
            `Rises in the ${compassPoint(p.rise.az)}, peaks ${formatDirection(p.peak.az, p.peak.alt)} at ${formatWhen(p.peak.time, now)}, sets in the ${compassPoint(p.set.az)}`,
          ),
        ),
      );
    }
  }

  hide(): void {
    this.root.hidden = true;
    this.currentKey = null;
  }
}
